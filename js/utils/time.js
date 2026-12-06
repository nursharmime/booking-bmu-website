// Local date/time helpers, Malay human-readable formatters, and operating-hour rules
export const OPERATING_START_MINS = 480; // 08:00
export const OPERATING_END_MINS = 1140;  // 19:00
export const SLOT_STEP_MINS = 30;
export const MAX_ADVANCE_DAYS = 180;

const MALAY_DAYS = ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu'];
const MALAY_MONTHS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];
const MALAY_DAYS_SHORT = ['Ahd', 'Isn', 'Sel', 'Rab', 'Kha', 'Jum', 'Sab'];

function formatLocalISO(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function parseLocalDate(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return null;
    const parts = isoDate.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
}

export function getTodayISO() {
    return formatLocalISO(new Date());
}

export function getTomorrowISO() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return formatLocalISO(d);
}

export function getMaxBookingDateISO(daysAhead = MAX_ADVANCE_DAYS) {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return formatLocalISO(d);
}

export function getCurrentMinutesOfDay() {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
}

export const MALAY_DAY_LABELS = [
    { day: 0, short: 'Ahd', long: 'Ahad' },
    { day: 1, short: 'Isn', long: 'Isnin' },
    { day: 2, short: 'Sel', long: 'Selasa' },
    { day: 3, short: 'Rab', long: 'Rabu' },
    { day: 4, short: 'Kha', long: 'Khamis' },
    { day: 5, short: 'Jum', long: 'Jumaat' },
    { day: 6, short: 'Sab', long: 'Sabtu' },
];

function getRoomBounds(room) {
    const startMins = Number.isInteger(room?.startMins) ? room.startMins : OPERATING_START_MINS;
    const endMins = Number.isInteger(room?.endMins) ? room.endMins : OPERATING_END_MINS;
    const allowedDays = Array.isArray(room?.allowedDays) && room.allowedDays.length > 0
        ? room.allowedDays
        : [0, 1, 2, 3, 4, 5, 6];
    const daySchedules = room?.daySchedules && typeof room.daySchedules === 'object'
        ? room.daySchedules
        : {};
    return { startMins, endMins, allowedDays, daySchedules };
}

export function getDayOfWeek(isoDate) {
    const dateObj = parseLocalDate(isoDate);
    return dateObj ? dateObj.getDay() : -1;
}

export function isRoomOpenOnDate(isoDate, room) {
    const day = getDayOfWeek(isoDate);
    if (day < 0) return false;
    const { allowedDays } = getRoomBounds(room);
    return allowedDays.includes(day);
}

// Resolves effective operating hours for a specific date (applies per-day override if configured)
export function getRoomDayWindow(room, isoDate = null) {
    const { startMins, endMins, daySchedules } = getRoomBounds(room);
    const maxDurationMins = Number.isInteger(room?.maxDurationMins) ? room.maxDurationMins : 0;

    if (isoDate) {
        const day = getDayOfWeek(isoDate);
        const override = day >= 0 ? daySchedules[String(day)] : null;
        if (
            override &&
            Number.isInteger(override.startMins) &&
            Number.isInteger(override.endMins) &&
            override.startMins < override.endMins
        ) {
            return {
                startMins: override.startMins,
                endMins: override.endMins,
                maxDurationMins,
                isCustomDay: true,
                dayOfWeek: day,
            };
        }
    }

    return {
        startMins,
        endMins,
        maxDurationMins,
        isCustomDay: false,
        dayOfWeek: isoDate ? getDayOfWeek(isoDate) : -1,
    };
}

// Returns the earliest bookable start minute for a given date & room
export function getMinimumStartMinsForDate(isoDate, room) {
    const { startMins, endMins } = getRoomDayWindow(room, isoDate);
    const today = getTodayISO();

    if (!isoDate || isoDate < today || !isRoomOpenOnDate(isoDate, room)) {
        return endMins;
    }
    if (isoDate > today) {
        return startMins;
    }

    const currentMins = getCurrentMinutesOfDay();
    const nextSlot = Math.ceil(currentMins / SLOT_STEP_MINS) * SLOT_STEP_MINS;
    return Math.max(startMins, nextSlot);
}

// Automatically picks the earliest open date with at least one bookable 30-min slot
export function getDefaultBookingDateISO(room) {
    const probe = new Date();
    for (let offset = 0; offset < 14; offset += 1) {
        const candidate = formatLocalISO(probe);
        const { endMins } = getRoomDayWindow(room, candidate);
        if (getMinimumStartMinsForDate(candidate, room) < endMins) {
            return candidate;
        }
        probe.setDate(probe.getDate() + 1);
    }
    return getTodayISO();
}

export function formatRoomHours(room, isoDate = null) {
    const { startMins, endMins } = getRoomDayWindow(room, isoDate);
    return `${minutesToTime(startMins)} – ${minutesToTime(endMins)}`;
}

// Formats a concise room schedule summary including per-day overrides (e.g., "08:00 – 17:00 (Kha: 08:00 – 15:30)")
export function formatRoomScheduleSummary(room) {
    const { startMins, endMins, allowedDays, daySchedules } = getRoomBounds(room);
    const baseHours = `${minutesToTime(startMins)} – ${minutesToTime(endMins)}`;
    const daysText = formatAllowedDaysMY(allowedDays);

    const overrides = allowedDays
        .map((day) => {
            const ov = daySchedules[String(day)];
            if (!ov || !Number.isInteger(ov.startMins) || !Number.isInteger(ov.endMins)) return null;
            if (ov.startMins === startMins && ov.endMins === endMins) return null;
            return `${MALAY_DAYS_SHORT[day]}: ${minutesToTime(ov.startMins)}–${minutesToTime(ov.endMins)}`;
        })
        .filter(Boolean);

    if (overrides.length === 0) {
        return `${baseHours} · ${daysText}`;
    }
    if (overrides.length <= 2) {
        return `${baseHours} (${overrides.join(', ')}) · ${daysText}`;
    }
    return `${baseHours} (${overrides.length} hari waktu khas) · ${daysText}`;
}

export function formatAllowedDaysMY(allowedDays) {
    const days = Array.isArray(allowedDays) && allowedDays.length > 0
        ? [...new Set(allowedDays)].sort((a, b) => a - b)
        : [0, 1, 2, 3, 4, 5, 6];

    const key = days.join(',');
    if (key === '0,1,2,3,4,5,6') return 'Setiap Hari';
    if (key === '0,1,2,3,4') return 'Ahad – Khamis';
    if (key === '1,2,3,4,5') return 'Isnin – Jumaat';
    if (key === '1,2,3,4,5,6') return 'Isnin – Sabtu';
    return days.map((d) => MALAY_DAYS_SHORT[d] || '').filter(Boolean).join(', ');
}

export function formatDateMY(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return '-';
    const parts = isoDate.split('-');
    if (parts.length !== 3) return isoDate;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

// Formats YYYY-MM-DD as "Isnin, 7 Dis 2026"
export function formatDateLongMY(isoDate) {
    const dateObj = parseLocalDate(isoDate);
    if (!dateObj) return formatDateMY(isoDate);
    const dayName = MALAY_DAYS[dateObj.getDay()];
    const dayNum = dateObj.getDate();
    const monthName = MALAY_MONTHS[dateObj.getMonth()];
    const year = dateObj.getFullYear();
    return `${dayName}, ${dayNum} ${monthName} ${year}`;
}

// Formats grouped schedule header with relative prefix ("Hari Ini · ...", "Esok · ...")
export function formatGroupDateHeader(isoDate) {
    const longDate = formatDateLongMY(isoDate);
    if (isoDate === getTodayISO()) return `Hari Ini · ${longDate}`;
    if (isoDate === getTomorrowISO()) return `Esok · ${longDate}`;
    return longDate;
}

export function formatDurationMY(totalMins) {
    if (!Number.isFinite(totalMins) || totalMins <= 0) return '';
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hours > 0 && mins > 0) return `${hours} jam ${mins} min`;
    if (hours > 0) return `${hours} jam`;
    return `${mins} min`;
}

export function timeToMinutes(timeStr) {
    if (!timeStr || typeof timeStr !== 'string') return NaN;
    const trimmed = timeStr.trim();
    if (trimmed === '24:00') return 1440;
    const match = trimmed.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!match) return NaN;
    return Number(match[1]) * 60 + Number(match[2]);
}

export function minutesToTime(totalMins) {
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function generateTimeOptions(minMins = OPERATING_START_MINS, maxMins = OPERATING_END_MINS) {
    const options = [];
    for (let mins = minMins; mins <= maxMins; mins += SLOT_STEP_MINS) {
        options.push({
            value: minutesToTime(mins),
            mins,
        });
    }
    return options;
}

export function getSlotKeys(startMins, endMins) {
    const keys = [];
    for (let mins = startMins; mins < endMins; mins += SLOT_STEP_MINS) {
        keys.push(String(mins));
    }
    return keys;
}

export function hasTimeOverlap(startA, endA, startB, endB) {
    return startA < endB && endA > startB;
}

export function isPastBooking(isoDate, endMins) {
    const today = getTodayISO();
    if (isoDate < today) return true;
    if (isoDate > today) return false;
    return endMins <= getCurrentMinutesOfDay();
}

export function isOngoingBooking(isoDate, startMins, endMins) {
    if (isoDate !== getTodayISO()) return false;
    const now = getCurrentMinutesOfDay();
    return startMins <= now && now < endMins;
}