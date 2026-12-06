// Client-side input normalization and validation aligned with Firestore rules
import {
  OPERATING_START_MINS,
  OPERATING_END_MINS,
  SLOT_STEP_MINS,
  MAX_ADVANCE_DAYS,
  getMaxBookingDateISO,
  getMinimumStartMinsForDate,
  getTodayISO,
  timeToMinutes,
} from './time.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeUpperText(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function normalizePlainText(value, maxLen = 160) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function validateEmail(rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email) return { valid: false, message: 'Emel diperlukan.' };
  if (email.length > 120 || !EMAIL_REGEX.test(email)) {
    return { valid: false, message: 'Format emel tidak sah.' };
  }
  return { valid: true, value: email };
}

// Single-field live validator for progressive field feedback
export function validateSingleField(fieldId, rawValue) {
  if (fieldId === 'emelPemohon') {
    return validateEmail(rawValue);
  }

  const text = normalizeUpperText(rawValue);
  if (fieldId === 'namaPemohon') {
    if (!text) return { valid: false, message: 'Nama pemohon diperlukan.' };
    if (text.length > 100) return { valid: false, message: 'Maksimum 100 aksara.' };
    return { valid: true, value: text };
  }
  if (fieldId === 'jabatan') {
    if (!text) return { valid: false, message: 'Jabatan / unit diperlukan.' };
    if (text.length > 100) return { valid: false, message: 'Maksimum 100 aksara.' };
    return { valid: true, value: text };
  }
  if (fieldId === 'tujuan') {
    if (!text) return { valid: false, message: 'Tujuan mesyuarat diperlukan.' };
    if (text.length > 160) return { valid: false, message: 'Maksimum 160 aksara.' };
    return { valid: true, value: text };
  }

  return { valid: true, value: rawValue };
}

export function validateBookingInput(raw) {
  const errors = {};

  const namaCheck = validateSingleField('namaPemohon', raw.namaPemohon);
  const emailCheck = validateEmail(raw.emelPemohon);
  const jabatanCheck = validateSingleField('jabatan', raw.jabatan);
  const tujuanCheck = validateSingleField('tujuan', raw.tujuan);
  const tarikh = String(raw.tarikhTempahan ?? '').trim();
  const masaMula = String(raw.masaMula ?? '').trim();
  const masaTamat = String(raw.masaTamat ?? '').trim();

  if (!namaCheck.valid) errors.namaPemohon = namaCheck.message;
  if (!emailCheck.valid) errors.emelPemohon = emailCheck.message;
  if (!jabatanCheck.valid) errors.jabatan = jabatanCheck.message;
  if (!tujuanCheck.valid) errors.tujuan = tujuanCheck.message;

  const maxDate = getMaxBookingDateISO();
  if (!DATE_REGEX.test(tarikh)) {
    errors.tarikhTempahan = 'Pilih tarikh yang sah.';
  } else if (tarikh < getTodayISO()) {
    errors.tarikhTempahan = 'Tarikh lampau tidak dibenarkan.';
  } else if (tarikh > maxDate) {
    errors.tarikhTempahan = `Tempahan dibuka sehingga ${MAX_ADVANCE_DAYS} hari ke hadapan.`;
  }

  const startMins = timeToMinutes(masaMula);
  const endMins = timeToMinutes(masaTamat);
  const minStartForDate = DATE_REGEX.test(tarikh)
    ? getMinimumStartMinsForDate(tarikh)
    : OPERATING_START_MINS;

  if (Number.isNaN(startMins) || startMins < OPERATING_START_MINS || startMins >= OPERATING_END_MINS) {
    errors.masaMula = 'Pilih masa mula yang sah.';
  } else if (startMins % SLOT_STEP_MINS !== 0) {
    errors.masaMula = 'Gunakan gandaan 30 minit.';
  } else if (minStartForDate >= OPERATING_END_MINS) {
    errors.tarikhTempahan = 'Waktu tempahan hari ini telah tamat. Pilih tarikh lain.';
  } else if (startMins < minStartForDate) {
    errors.masaMula = 'Masa mula telah berlalu. Pilih slot lebih lewat.';
  }

  if (Number.isNaN(endMins) || endMins <= OPERATING_START_MINS || endMins > OPERATING_END_MINS) {
    errors.masaTamat = 'Pilih masa tamat yang sah.';
  } else if (endMins % SLOT_STEP_MINS !== 0) {
    errors.masaTamat = 'Gunakan gandaan 30 minit.';
  } else if (!Number.isNaN(startMins) && endMins <= startMins) {
    errors.masaTamat = 'Masa tamat mesti selepas masa mula.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: {
      nama: namaCheck.value || '',
      emel: emailCheck.value || '',
      jabatan: jabatanCheck.value || '',
      tujuan: tujuanCheck.value || '',
      tarikh,
      masaMula,
      masaTamat,
      startMins,
      endMins,
    },
  };
}