// Local date/time helpers, Malay human-readable formatters, and operating-hour rules
export const OPERATING_START_MINS = 480; // 08:00
export const OPERATING_END_MINS = 1140;  // 19:00
export const SLOT_STEP_MINS = 30;
export const MAX_ADVANCE_DAYS = 180;

const MALAY_DAYS = ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu'];
const MALAY_MONTHS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];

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

// Returns the earliest bookable start minute for a given date (blocks elapsed same-day slots)
export function getMinimumStartMinsForDate(isoDate) {
  const today = getTodayISO();
  if (!isoDate || isoDate > today) return OPERATING_START_MINS;
  if (isoDate < today) return OPERATING_END_MINS;

  const currentMins = getCurrentMinutesOfDay();
  const nextSlot = Math.ceil(currentMins / SLOT_STEP_MINS) * SLOT_STEP_MINS;
  return Math.max(OPERATING_START_MINS, nextSlot);
}

// Defaults to tomorrow when no bookable 30-minute slot remains today
export function getDefaultBookingDateISO() {
  const today = getTodayISO();
  const minStart = getMinimumStartMinsForDate(today);
  return minStart < OPERATING_END_MINS ? today : getTomorrowISO();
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
  const match = timeStr.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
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