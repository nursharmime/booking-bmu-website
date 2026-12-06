// Client-side input normalization and validation aligned with Firestore rules
import {
    OPERATING_START_MINS,
    OPERATING_END_MINS,
    SLOT_STEP_MINS,
    MAX_ADVANCE_DAYS,
    formatDurationMY,
    getMaxBookingDateISO,
    getMinimumStartMinsForDate,
    getRoomDayWindow,
    getTodayISO,
    isRoomOpenOnDate,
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

export function validateBookingInput(raw, room) {
    const errors = {};

    const tarikh = String(raw.tarikhTempahan ?? '').trim();
    const isValidDate = DATE_REGEX.test(tarikh);
    const dayWindow = getRoomDayWindow(room, isValidDate ? tarikh : null);
    const roomStart = dayWindow.startMins;
    const roomEnd = dayWindow.endMins;
    const maxDurationMins = dayWindow.maxDurationMins;

    const namaCheck = validateSingleField('namaPemohon', raw.namaPemohon);
    const emailCheck = validateEmail(raw.emelPemohon);
    const jabatanCheck = validateSingleField('jabatan', raw.jabatan);
    const tujuanCheck = validateSingleField('tujuan', raw.tujuan);
    const masaMula = String(raw.masaMula ?? '').trim();
    const masaTamat = String(raw.masaTamat ?? '').trim();

    if (room && (!room.active || room.archived)) {
        errors.tarikhTempahan = 'Bilik ini ditutup sementara untuk tempahan.';
    }

    if (!namaCheck.valid) errors.namaPemohon = namaCheck.message;
    if (!emailCheck.valid) errors.emelPemohon = emailCheck.message;
    if (!jabatanCheck.valid) errors.jabatan = jabatanCheck.message;
    if (!tujuanCheck.valid) errors.tujuan = tujuanCheck.message;

    const maxDate = getMaxBookingDateISO();
    if (!isValidDate) {
        errors.tarikhTempahan = 'Pilih tarikh yang sah.';
    } else if (tarikh < getTodayISO()) {
        errors.tarikhTempahan = 'Tarikh lampau tidak dibenarkan.';
    } else if (tarikh > maxDate) {
        errors.tarikhTempahan = `Tempahan dibuka sehingga ${MAX_ADVANCE_DAYS} hari ke hadapan.`;
    } else if (!isRoomOpenOnDate(tarikh, room)) {
        errors.tarikhTempahan = 'Bilik tidak beroperasi pada hari tersebut.';
    }

    const startMins = timeToMinutes(masaMula);
    const endMins = timeToMinutes(masaTamat);
    const minStartForDate = isValidDate
        ? getMinimumStartMinsForDate(tarikh, room)
        : roomStart;

    if (Number.isNaN(startMins) || startMins < roomStart || startMins >= roomEnd) {
        errors.masaMula = 'Pilih masa mula dalam waktu operasi bilik.';
    } else if (startMins % SLOT_STEP_MINS !== 0) {
        errors.masaMula = 'Gunakan gandaan 30 minit.';
    } else if (isValidDate && isRoomOpenOnDate(tarikh, room) && minStartForDate >= roomEnd) {
        errors.tarikhTempahan = 'Waktu tempahan hari ini telah tamat. Pilih tarikh lain.';
    } else if (startMins < minStartForDate) {
        errors.masaMula = 'Masa mula telah berlalu. Pilih slot lebih lewat.';
    }

    if (Number.isNaN(endMins) || endMins <= roomStart || endMins > roomEnd) {
        errors.masaTamat = 'Pilih masa tamat dalam waktu operasi bilik.';
    } else if (endMins % SLOT_STEP_MINS !== 0) {
        errors.masaTamat = 'Gunakan gandaan 30 minit.';
    } else if (!Number.isNaN(startMins) && endMins <= startMins) {
        errors.masaTamat = 'Masa tamat mesti selepas masa mula.';
    } else if (
        maxDurationMins > 0 &&
        !Number.isNaN(startMins) &&
        endMins - startMins > maxDurationMins
    ) {
        errors.masaTamat = `Had maksimum bagi bilik ini ialah ${formatDurationMY(maxDurationMins)}.`;
    }

    return {
        valid: Object.keys(errors).length === 0,
        errors,
        data: {
            roomId: room?.id || 'bmu',
            roomName: room?.name || 'Bilik Mesyuarat Utama',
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

export function slugifyRoomId(source) {
    const cleaned = String(source ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 28);
    if (cleaned.length >= 2) return cleaned;
    return `bilik-${Math.floor(100 + Math.random() * 900)}`;
}

// Validates Admin Add / Edit Room form inputs aligned with Firestore security rules
export function validateRoomInput(raw, existingRooms = [], editingRoomId = '') {
    const errors = {};

    const name = normalizePlainText(raw.name, 80);
    const code = normalizeUpperText(raw.code).replace(/[^A-Z0-9 -]/g, '').slice(0, 16);
    const location = normalizePlainText(raw.location, 80);
    const capacity = Number.parseInt(String(raw.capacity ?? ''), 10);
    const startMins = timeToMinutes(raw.startTime);
    const endMins = timeToMinutes(raw.endTime);
    const maxDurationMins = Number.parseInt(String(raw.maxDurationMins ?? '0'), 10);
    const allowedDays = Array.isArray(raw.allowedDays)
        ? [...new Set(raw.allowedDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
        : [];
    const active = Boolean(raw.active);

    if (!name) errors.roomNameInput = 'Nama bilik diperlukan.';
    if (!code || code.length < 2) errors.roomCodeInput = 'Masukkan kod ringkas (minimum 2 aksara).';

    const duplicateCode = existingRooms.some(
        (r) => !r.archived && r.id !== editingRoomId && r.code.toUpperCase() === code
    );
    if (code && duplicateCode) {
        errors.roomCodeInput = 'Kod ringkas ini telah digunakan oleh bilik lain.';
    }

    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) {
        errors.roomCapacityInput = 'Masukkan kapasiti antara 1 hingga 500.';
    }

    if (Number.isNaN(startMins) || startMins < 0 || startMins > 1380 || startMins % 30 !== 0) {
        errors.roomStartSelect = 'Pilih waktu buka yang sah.';
    }

    if (Number.isNaN(endMins) || endMins < 60 || endMins > 1440 || endMins % 30 !== 0) {
        errors.roomEndSelect = 'Pilih waktu tutup yang sah.';
    } else if (!Number.isNaN(startMins) && endMins - startMins < 60) {
        errors.roomEndSelect = 'Tempoh operasi minimum ialah 1 jam.';
    }

    if (
        !Number.isInteger(maxDurationMins) ||
        maxDurationMins < 0 ||
        maxDurationMins > 720 ||
        maxDurationMins % 30 !== 0
    ) {
        errors.roomMaxDurationSelect = 'Had tempoh tidak sah.';
    }

    if (allowedDays.length === 0) {
        errors.roomDaysPicker = 'Pilih sekurang-kurangnya satu hari operasi.';
    }

    const daySchedules = {};
    const rawSchedules = raw.daySchedules && typeof raw.daySchedules === 'object' ? raw.daySchedules : {};
    const allowedSet = new Set(allowedDays);

    for (const [dayKey, entry] of Object.entries(rawSchedules)) {
        const dayNum = Number(dayKey);
        if (!allowedSet.has(dayNum) || !entry) continue;

        const ovStart = timeToMinutes(entry.startTime);
        const ovEnd = timeToMinutes(entry.endTime);

        if (
            Number.isNaN(ovStart) ||
            Number.isNaN(ovEnd) ||
            ovStart < 0 ||
            ovStart > 1380 ||
            ovEnd < 60 ||
            ovEnd > 1440 ||
            ovStart % 30 !== 0 ||
            ovEnd % 30 !== 0 ||
            ovEnd - ovStart < 60
        ) {
            errors.roomDayOverridesList = 'Pastikan setiap waktu khas mempunyai tempoh sekurang-kurangnya 1 jam.';
            break;
        }

        // Only persist overrides that actually differ from the default room window
        if (ovStart !== startMins || ovEnd !== endMins) {
            daySchedules[String(dayNum)] = {
                startMins: ovStart,
                endMins: ovEnd,
            };
        }
    }

    let roomId = editingRoomId;
    if (!roomId) {
        const baseSlug = slugifyRoomId(code || name);
        roomId = baseSlug;
        let suffix = 2;
        const existingIds = new Set(existingRooms.map((r) => r.id));
        while (existingIds.has(roomId)) {
            roomId = `${baseSlug.slice(0, 26)}-${suffix}`;
            suffix += 1;
        }
    }

    return {
        valid: Object.keys(errors).length === 0,
        errors,
        data: {
            id: roomId,
            name,
            code,
            location,
            capacity,
            startMins,
            endMins,
            maxDurationMins,
            allowedDays,
            daySchedules,
            active,
            archived: false,
        },
    };
}