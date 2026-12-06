// Cloud Firestore service with multi-room management, atomic slot locking, and write-only proofs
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
import { OPERATING_END_MINS, OPERATING_START_MINS, getSlotKeys } from '../utils/time.js';
import { normalizeEmail, normalizePlainText } from '../utils/validator.js';

const COLLECTIONS = {
    ROOMS: 'rooms',
    ROOM_PROOFS: 'room_admin_proofs',
    BOOKINGS: 'bookings',
    SECRETS: 'booking_secrets',
    CANCEL_PROOFS: 'cancellation_proofs',
    ADMIN_ACTIONS: 'admin_actions',
    ADMIN_VERIFICATIONS: 'admin_verifications',
    DAY_SLOTS: 'day_slots',
};

const ADMIN_SALT_PREFIX = 'BMU_ADMIN_V1';

// Built-in default room ensures zero-migration compatibility with existing BMU records
export const DEFAULT_BMU_ROOM = Object.freeze({
    id: 'bmu',
    name: 'Bilik Mesyuarat Utama',
    code: 'BMU',
    location: '',
    capacity: 15,
    startMins: OPERATING_START_MINS,
    endMins: OPERATING_END_MINS,
    maxDurationMins: 0,
    allowedDays: [0, 1, 2, 3, 4, 5, 6],
    daySchedules: {},
    active: true,
    archived: false,
    isDefaultFallback: true,
});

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
        throw new BookingError('CONFIG_MISSING', 'Konfigurasi Firebase belum tersedia.');
    }

    if (!db) {
        const app = initializeApp(FIREBASE_CONFIG);
        db = getFirestore(app);
    }

    return db;
}

function getDaySlotDocId(roomId, isoDate) {
    const safeRoomId = roomId || DEFAULT_BMU_ROOM.id;
    return safeRoomId === DEFAULT_BMU_ROOM.id ? isoDate : `${safeRoomId}__${isoDate}`;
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

function normalizeRoomDoc(id, data) {
    return {
        id,
        name: data.name || id.toUpperCase(),
        code: data.code || id.toUpperCase().slice(0, 16),
        location: data.location || '',
        capacity: Number.isInteger(data.capacity) ? data.capacity : 10,
        startMins: Number.isInteger(data.startMins) ? data.startMins : OPERATING_START_MINS,
        endMins: Number.isInteger(data.endMins) ? data.endMins : OPERATING_END_MINS,
        maxDurationMins: Number.isInteger(data.maxDurationMins) ? data.maxDurationMins : 0,
        allowedDays:
            Array.isArray(data.allowedDays) && data.allowedDays.length > 0
                ? data.allowedDays
                : [0, 1, 2, 3, 4, 5, 6],
        daySchedules:
            data.daySchedules && typeof data.daySchedules === 'object' ? data.daySchedules : {},
        active: data.active !== false,
        archived: data.archived === true,
        isDefaultFallback: false,
    };
}

// Subscribes to live room configurations and guarantees BMU fallback if unseeded
export function subscribeRooms(onData, onError) {
    const firestore = initDatabase();
    const roomsRef = collection(firestore, COLLECTIONS.ROOMS);

    return onSnapshot(
        roomsRef,
        (snapshot) => {
            const rooms = snapshot.docs.map((docSnap) => normalizeRoomDoc(docSnap.id, docSnap.data()));

            if (!rooms.some((r) => r.id === DEFAULT_BMU_ROOM.id)) {
                rooms.unshift({ ...DEFAULT_BMU_ROOM });
            }

            // Keep BMU first, followed alphabetically by room name
            rooms.sort((a, b) => {
                if (a.id === DEFAULT_BMU_ROOM.id) return -1;
                if (b.id === DEFAULT_BMU_ROOM.id) return 1;
                return a.name.localeCompare(b.name, 'ms');
            });

            onData(rooms);
        },
        (err) => {
            onError(err);
        }
    );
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
            const records = snapshot.docs.map((docSnap) => {
                const data = docSnap.data();
                return {
                    id: docSnap.id,
                    ...data,
                    roomId: data.roomId || DEFAULT_BMU_ROOM.id,
                    roomName: data.roomName || DEFAULT_BMU_ROOM.name,
                };
            });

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

// Verifies Admin PIN directly against Firestore rules without exposing the stored hash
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

// Creates or updates a room atomically with a write-only Admin PIN proof
export async function saveRoomAsAdmin(roomPayload, adminPinHash) {
    const firestore = initDatabase();
    const roomRef = doc(firestore, COLLECTIONS.ROOMS, roomPayload.id);
    const proofRef = doc(collection(firestore, COLLECTIONS.ROOM_PROOFS));

    try {
        await runTransaction(firestore, async (tx) => {
            const existingSnap = await tx.get(roomRef);
            const action = existingSnap.exists() ? 'update' : 'create';
            const createdAt = existingSnap.exists()
                ? existingSnap.data().createdAt || serverTimestamp()
                : serverTimestamp();

            tx.set(proofRef, {
                pinHash: adminPinHash,
                roomId: roomPayload.id,
                action,
                createdAt: serverTimestamp(),
            });

            tx.set(roomRef, {
                name: roomPayload.name,
                code: roomPayload.code,
                location: roomPayload.location,
                capacity: roomPayload.capacity,
                startMins: roomPayload.startMins,
                endMins: roomPayload.endMins,
                maxDurationMins: roomPayload.maxDurationMins,
                allowedDays: roomPayload.allowedDays,
                daySchedules: roomPayload.daySchedules || {},
                active: roomPayload.active,
                archived: false,
                lastProofId: proofRef.id,
                createdAt,
                updatedAt: serverTimestamp(),
            });
        });

        return roomPayload.id;
    } catch (err) {
        if (err instanceof BookingError) throw err;
        if (err?.code === 'permission-denied') {
            throw new BookingError(
                'ADMIN_UNAUTHORIZED',
                'Sesi pentadbir tidak sah atau data bilik melanggar polisi pelayan.'
            );
        }
        throw new BookingError('NETWORK_ERROR', 'Gagal menyimpan maklumat bilik. Sila cuba semula.');
    }
}

// Soft-archives a room so historical bookings remain intact while hiding it from new bookings
export async function archiveRoomAsAdmin(room, adminPinHash) {
    const firestore = initDatabase();
    const roomRef = doc(firestore, COLLECTIONS.ROOMS, room.id);
    const proofRef = doc(collection(firestore, COLLECTIONS.ROOM_PROOFS));

    try {
        await runTransaction(firestore, async (tx) => {
            const existingSnap = await tx.get(roomRef);
            const baseData = existingSnap.exists() ? existingSnap.data() : room;
            const createdAt = existingSnap.exists()
                ? existingSnap.data().createdAt || serverTimestamp()
                : serverTimestamp();

            tx.set(proofRef, {
                pinHash: adminPinHash,
                roomId: room.id,
                action: 'archive',
                createdAt: serverTimestamp(),
            });

            tx.set(roomRef, {
                name: baseData.name,
                code: baseData.code,
                location: baseData.location || '',
                capacity: Number.isInteger(baseData.capacity) ? baseData.capacity : 10,
                startMins: Number.isInteger(baseData.startMins) ? baseData.startMins : OPERATING_START_MINS,
                endMins: Number.isInteger(baseData.endMins) ? baseData.endMins : OPERATING_END_MINS,
                maxDurationMins: Number.isInteger(baseData.maxDurationMins) ? baseData.maxDurationMins : 0,
                allowedDays:
                    Array.isArray(baseData.allowedDays) && baseData.allowedDays.length > 0
                        ? baseData.allowedDays
                        : [0, 1, 2, 3, 4, 5, 6],
                daySchedules:
                    baseData.daySchedules && typeof baseData.daySchedules === 'object'
                        ? baseData.daySchedules
                        : {},
                active: false,
                archived: true,
                lastProofId: proofRef.id,
                createdAt,
                updatedAt: serverTimestamp(),
            });
        });
    } catch (err) {
        if (err instanceof BookingError) throw err;
        if (err?.code === 'permission-denied') {
            throw new BookingError(
                'ADMIN_UNAUTHORIZED',
                'Sesi pentadbir tidak sah atau PIN telah ditukar. Sila log masuk semula.'
            );
        }
        throw new BookingError('NETWORK_ERROR', 'Gagal mengarkibkan bilik. Sila cuba semula.');
    }
}

export async function createBooking(payload) {
    const firestore = initDatabase();
    const bookingRef = doc(collection(firestore, COLLECTIONS.BOOKINGS));
    const bookingId = bookingRef.id;
    const secretRef = doc(firestore, COLLECTIONS.SECRETS, bookingId);
    const roomId = payload.roomId || DEFAULT_BMU_ROOM.id;
    const daySlotRef = doc(firestore, COLLECTIONS.DAY_SLOTS, getDaySlotDocId(roomId, payload.tarikh));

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
                roomId,
                roomName: payload.roomName || DEFAULT_BMU_ROOM.name,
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
            throw new BookingError(
                'PERMISSION_DENIED',
                'Tempahan ditolak. Semak waktu operasi atau status bilik.'
            );
        }
        throw new BookingError('NETWORK_ERROR', 'Gagal menyimpan tempahan. Semak sambungan internet anda.');
    }
}

// Cancels a booking using original requester's email proof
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

            const roomId = bookingData.roomId || DEFAULT_BMU_ROOM.id;
            const daySlotRef = doc(firestore, COLLECTIONS.DAY_SLOTS, getDaySlotDocId(roomId, bookingData.tarikh));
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

            const roomId = bookingData.roomId || DEFAULT_BMU_ROOM.id;
            const daySlotRef = doc(firestore, COLLECTIONS.DAY_SLOTS, getDaySlotDocId(roomId, bookingData.tarikh));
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