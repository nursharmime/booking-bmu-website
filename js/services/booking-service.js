// Cloud Firestore service with atomic slot locking and write-only proof verification
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getFirestore,
  collection,
  doc,
  query,
  where,
  onSnapshot,
  runTransaction,
  setDoc,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

import { FIREBASE_CONFIG, isFirebaseConfigured } from '../config/firebase-config.js';
import { getSlotKeys } from '../utils/time.js';
import { normalizeEmail, normalizePlainText } from '../utils/validator.js';

const COLLECTIONS = {
  BOOKINGS: 'bookings',
  SECRETS: 'booking_secrets',
  CANCEL_PROOFS: 'cancellation_proofs',
  ADMIN_ACTIONS: 'admin_actions',
  ADMIN_VERIFICATIONS: 'admin_verifications',
  DAY_SLOTS: 'day_slots',
};

const ADMIN_SALT_PREFIX = 'BMU_ADMIN_V1';

let db = null;

export class BookingError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BookingError';
    this.code = code;
  }
}

export function initDatabase() {
  if (!isFirebaseConfigured()) {
    throw new BookingError(
      'CONFIG_MISSING',
      'Konfigurasi Firebase belum tersedia.'
    );
  }

  if (!db) {
    const app = initializeApp(FIREBASE_CONFIG);
    db = getFirestore(app);
  }

  return db;
}

async function sha256Hex(rawInput) {
  const encoded = new TextEncoder().encode(rawInput);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function computeEmailHash(bookingId, rawEmail) {
  const normalized = normalizeEmail(rawEmail);
  return sha256Hex(`${bookingId}:${normalized}`);
}

export async function computeAdminPinHash(rawPin) {
  return sha256Hex(`${ADMIN_SALT_PREFIX}:${String(rawPin ?? '').trim()}`);
}

export function subscribeActiveBookings(onData, onError) {
  const firestore = initDatabase();
  const activeQuery = query(
    collection(firestore, COLLECTIONS.BOOKINGS),
    where('status', '==', 'active')
  );

  return onSnapshot(
    activeQuery,
    (snapshot) => {
      const records = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));

      // Deterministic client-side sorting avoids requiring manual composite indexes
      records.sort((a, b) => {
        if (a.tarikh !== b.tarikh) return a.tarikh.localeCompare(b.tarikh);
        return (a.startMins ?? 0) - (b.startMins ?? 0);
      });

      onData(records);
    },
    (err) => {
      onError(err);
    }
  );
}

// Verifies the Admin PIN directly against Firestore server rules without exposing the stored hash
export async function verifyAdminPin(rawPin) {
  const firestore = initDatabase();
  const pinHash = await computeAdminPinHash(rawPin);
  const verifyRef = doc(collection(firestore, COLLECTIONS.ADMIN_VERIFICATIONS));

  try {
    await setDoc(verifyRef, {
      pinHash,
      createdAt: serverTimestamp(),
    });
    return pinHash;
  } catch (err) {
    if (err?.code === 'permission-denied') {
      throw new BookingError('INVALID_PIN', 'PIN pentadbir tidak sah.');
    }
    throw new BookingError('NETWORK_ERROR', 'Gagal mengesahkan PIN. Semak sambungan internet.');
  }
}

export async function createBooking(payload) {
  const firestore = initDatabase();
  const bookingRef = doc(collection(firestore, COLLECTIONS.BOOKINGS));
  const bookingId = bookingRef.id;
  const secretRef = doc(firestore, COLLECTIONS.SECRETS, bookingId);
  const daySlotRef = doc(firestore, COLLECTIONS.DAY_SLOTS, payload.tarikh);

  const emailHash = await computeEmailHash(bookingId, payload.emel);
  const slotKeys = getSlotKeys(payload.startMins, payload.endMins);

  try {
    await runTransaction(firestore, async (tx) => {
      const daySlotSnap = await tx.get(daySlotRef);
      const currentSlots = daySlotSnap.exists()
        ? { ...(daySlotSnap.data().slots || {}) }
        : {};

      const hasClash = slotKeys.some((slotKey) => Boolean(currentSlots[slotKey]));
      if (hasClash) {
        throw new BookingError(
          'SLOT_CLASH',
          'Slot masa baru sahaja ditempah oleh pengguna lain. Sila pilih waktu berbeza.'
        );
      }

      for (const slotKey of slotKeys) {
        currentSlots[slotKey] = bookingId;
      }

      tx.set(bookingRef, {
        nama: payload.nama,
        jabatan: payload.jabatan,
        tujuan: payload.tujuan,
        tarikh: payload.tarikh,
        masaMula: payload.masaMula,
        masaTamat: payload.masaTamat,
        startMins: payload.startMins,
        endMins: payload.endMins,
        slotKeys,
        status: 'active',
        createdAt: serverTimestamp(),
      });

      tx.set(secretRef, {
        emailHash,
        createdAt: serverTimestamp(),
      });

      tx.set(daySlotRef, {
        slots: currentSlots,
        lastBookingId: bookingId,
        updatedAt: serverTimestamp(),
      });
    });

    return bookingId;
  } catch (err) {
    if (err instanceof BookingError) throw err;
    if (err?.code === 'permission-denied') {
      throw new BookingError('PERMISSION_DENIED', 'Tempahan ditolak oleh polisi keselamatan pelayan.');
    }
    throw new BookingError('NETWORK_ERROR', 'Gagal menyimpan tempahan. Semak sambungan internet anda.');
  }
}

// Cancels a booking using original requester's email proof (write-only collection)
export async function cancelBookingAsUser(bookingId, rawEmail) {
  const firestore = initDatabase();
  const bookingRef = doc(firestore, COLLECTIONS.BOOKINGS, bookingId);
  const proofRef = doc(firestore, COLLECTIONS.CANCEL_PROOFS, bookingId);
  const emailHash = await computeEmailHash(bookingId, rawEmail);

  try {
    await runTransaction(firestore, async (tx) => {
      const bookingSnap = await tx.get(bookingRef);
      if (!bookingSnap.exists()) {
        throw new BookingError('NOT_FOUND', 'Rekod tempahan tidak lagi wujud.');
      }

      const bookingData = bookingSnap.data();
      if (bookingData.status !== 'active') {
        throw new BookingError('ALREADY_CANCELLED', 'Tempahan ini telah dibatalkan sebelumnya.');
      }

      const daySlotRef = doc(firestore, COLLECTIONS.DAY_SLOTS, bookingData.tarikh);
      const daySlotSnap = await tx.get(daySlotRef);

      tx.set(proofRef, {
        emailHash,
        createdAt: serverTimestamp(),
      });

      tx.update(bookingRef, {
        status: 'cancelled',
        cancelledAt: serverTimestamp(),
        cancelledBy: 'user',
        cancelReason: '',
      });

      if (daySlotSnap.exists()) {
        const updatedSlots = { ...(daySlotSnap.data().slots || {}) };
        const ownedKeys = Array.isArray(bookingData.slotKeys) ? bookingData.slotKeys : [];
        for (const slotKey of ownedKeys) {
          if (updatedSlots[slotKey] === bookingId) {
            delete updatedSlots[slotKey];
          }
        }

        tx.update(daySlotRef, {
          slots: updatedSlots,
          lastBookingId: bookingId,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    if (err instanceof BookingError) throw err;
    if (err?.code === 'permission-denied') {
      throw new BookingError(
        'EMAIL_MISMATCH',
        'Akses ditolak. Emel tidak sepadan dengan emel pendaftar asal.'
      );
    }
    throw new BookingError('NETWORK_ERROR', 'Gagal membatalkan tempahan. Sila cuba semula.');
  }
}

// Cancels any booking under Admin Mode using the verified in-memory PIN hash
export async function cancelBookingAsAdmin(bookingId, adminPinHash, rawReason = '') {
  const firestore = initDatabase();
  const bookingRef = doc(firestore, COLLECTIONS.BOOKINGS, bookingId);
  const adminActionRef = doc(firestore, COLLECTIONS.ADMIN_ACTIONS, bookingId);
  const reason = normalizePlainText(rawReason, 160);

  try {
    await runTransaction(firestore, async (tx) => {
      const bookingSnap = await tx.get(bookingRef);
      if (!bookingSnap.exists()) {
        throw new BookingError('NOT_FOUND', 'Rekod tempahan tidak lagi wujud.');
      }

      const bookingData = bookingSnap.data();
      if (bookingData.status !== 'active') {
        throw new BookingError('ALREADY_CANCELLED', 'Tempahan ini telah dibatalkan sebelumnya.');
      }

      const daySlotRef = doc(firestore, COLLECTIONS.DAY_SLOTS, bookingData.tarikh);
      const daySlotSnap = await tx.get(daySlotRef);

      tx.set(adminActionRef, {
        pinHash: adminPinHash,
        reason,
        createdAt: serverTimestamp(),
      });

      tx.update(bookingRef, {
        status: 'cancelled',
        cancelledAt: serverTimestamp(),
        cancelledBy: 'admin',
        cancelReason: reason,
      });

      if (daySlotSnap.exists()) {
        const updatedSlots = { ...(daySlotSnap.data().slots || {}) };
        const ownedKeys = Array.isArray(bookingData.slotKeys) ? bookingData.slotKeys : [];
        for (const slotKey of ownedKeys) {
          if (updatedSlots[slotKey] === bookingId) {
            delete updatedSlots[slotKey];
          }
        }

        tx.update(daySlotRef, {
          slots: updatedSlots,
          lastBookingId: bookingId,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    if (err instanceof BookingError) throw err;
    if (err?.code === 'permission-denied') {
      throw new BookingError(
        'ADMIN_UNAUTHORIZED',
        'Sesi pentadbir tidak sah atau PIN telah ditukar. Sila log masuk semula.'
      );
    }
    throw new BookingError('NETWORK_ERROR', 'Gagal membatalkan tempahan. Sila cuba semula.');
  }
}