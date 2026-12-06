// Safe DOM rendering components (zero innerHTML usage)
import { createSvgIcon } from '../utils/icons.js';
import {
  OPERATING_START_MINS,
  OPERATING_END_MINS,
  SLOT_STEP_MINS,
  formatDateLongMY,
  formatDateMY,
  formatDurationMY,
  formatGroupDateHeader,
  generateTimeOptions,
  getCurrentMinutesOfDay,
  getMinimumStartMinsForDate,
  getTodayISO,
  hasTimeOverlap,
  isOngoingBooking,
  isPastBooking,
  minutesToTime,
  timeToMinutes,
} from '../utils/time.js';

export function populateTimeSelects(startSelect, endSelect) {
  const startOptions = generateTimeOptions(OPERATING_START_MINS, OPERATING_END_MINS - SLOT_STEP_MINS);
  const endOptions = generateTimeOptions(OPERATING_START_MINS + SLOT_STEP_MINS, OPERATING_END_MINS);

  startSelect.replaceChildren();
  for (const opt of startOptions) {
    const el = document.createElement('option');
    el.value = opt.value;
    el.textContent = opt.value;
    startSelect.appendChild(el);
  }

  endSelect.replaceChildren();
  for (const opt of endOptions) {
    const el = document.createElement('option');
    el.value = opt.value;
    el.textContent = opt.value;
    endSelect.appendChild(el);
  }
}

// Disables elapsed start times for today and returns false if no bookable slot remains
export function syncTimeSelectsForDate(startSelect, endSelect, selectedDate) {
  const minStartMins = getMinimumStartMinsForDate(selectedDate);
  const dayClosed = minStartMins >= OPERATING_END_MINS;

  startSelect.disabled = dayClosed;
  endSelect.disabled = dayClosed;

  if (dayClosed) {
    return false;
  }

  const currentStart = startSelect.value;
  let hasValidCurrentStart = false;
  let firstValidStart = null;

  for (const option of startSelect.options) {
    const optionMins = timeToMinutes(option.value);
    const isPast = optionMins < minStartMins;
    option.disabled = isPast;
    option.hidden = isPast;

    if (!isPast) {
      if (!firstValidStart) firstValidStart = option.value;
      if (option.value === currentStart) hasValidCurrentStart = true;
    }
  }

  if (!hasValidCurrentStart && firstValidStart) {
    const preferredFuture = selectedDate > getTodayISO() ? '09:00' : firstValidStart;
    startSelect.value =
      timeToMinutes(preferredFuture) >= minStartMins ? preferredFuture : firstValidStart;
  }

  syncEndTimeOptions(startSelect, endSelect);
  return true;
}

export function syncEndTimeOptions(startSelect, endSelect, preferredEnd = null) {
  const startMins = timeToMinutes(startSelect.value);
  const currentEnd = preferredEnd || endSelect.value;
  let validCurrent = false;

  for (const option of endSelect.options) {
    const optionMins = timeToMinutes(option.value);
    const isInvalid = !Number.isNaN(startMins) && optionMins <= startMins;
    option.disabled = isInvalid;
    option.hidden = isInvalid;
    if (!isInvalid && option.value === currentEnd) {
      validCurrent = true;
    }
  }

  if (validCurrent) {
    endSelect.value = currentEnd;
  } else if (!Number.isNaN(startMins)) {
    const nextMins = Math.min(startMins + 60, OPERATING_END_MINS);
    const fallback = minutesToTime(nextMins > startMins ? nextMins : startMins + SLOT_STEP_MINS);
    endSelect.value = fallback;
  }
}

// Shimmer skeleton for the 11-hour slot grid during initial Firestore load
export function renderSlotTimelineSkeleton(gridEl, dateLabelEl, summaryEl, selectedDate) {
  dateLabelEl.textContent = formatDateLongMY(selectedDate);
  summaryEl.textContent = 'Memuatkan ketersediaan slot...';
  gridEl.replaceChildren();

  for (let hourMins = OPERATING_START_MINS; hourMins < OPERATING_END_MINS; hourMins += 60) {
    const group = document.createElement('div');
    group.className = 'hour-group';

    const label = document.createElement('span');
    label.className = 'hour-label';
    label.textContent = minutesToTime(hourMins).slice(0, 2);

    const block = document.createElement('div');
    block.className = 'skeleton skeleton-slot';

    group.append(label, block);
    gridEl.appendChild(group);
  }
}

// Shimmer skeleton for the schedule panel during initial Firestore load
export function renderBookingListSkeleton(containerEl) {
  containerEl.replaceChildren();

  for (let g = 0; g < 2; g += 1) {
    const group = document.createElement('div');
    group.className = 'skeleton-group';

    const header = document.createElement('div');
    header.className = 'skeleton skeleton-header';
    group.appendChild(header);

    const cardsPerGroup = g === 0 ? 2 : 1;
    for (let c = 0; c < cardsPerGroup; c += 1) {
      const card = document.createElement('div');
      card.className = 'skeleton-card';

      const line1 = document.createElement('div');
      line1.className = 'skeleton skeleton-line-lg';
      const line2 = document.createElement('div');
      line2.className = 'skeleton skeleton-line-md';
      const line3 = document.createElement('div');
      line3.className = 'skeleton skeleton-line-sm';

      card.append(line1, line2, line3);
      group.appendChild(card);
    }

    containerEl.appendChild(group);
  }
}

// Live room occupancy indicator (free, occupied, or outside operating hours)
export function renderRoomStatus({ indicatorEl, primaryEl, secondaryEl, bookings, isLoading }) {
  if (isLoading) {
    indicatorEl.dataset.state = 'loading';
    primaryEl.textContent = 'Menyemak status bilik...';
    secondaryEl.textContent = '';
    return;
  }

  const nowMins = getCurrentMinutesOfDay();
  const todayISO = getTodayISO();

  if (nowMins < OPERATING_START_MINS || nowMins >= OPERATING_END_MINS) {
    indicatorEl.dataset.state = 'closed';
    primaryEl.textContent = 'Di Luar Waktu Operasi';
    secondaryEl.textContent = 'Tempahan untuk hari berikutnya dibuka 24 jam';
    return;
  }

  const todayBookings = bookings.filter((b) => b.tarikh === todayISO);
  const current = todayBookings.find((b) => b.startMins <= nowMins && nowMins < b.endMins);

  if (current) {
    indicatorEl.dataset.state = 'occupied';
    primaryEl.textContent = 'Sedang Digunakan';
    secondaryEl.textContent = `· ${current.jabatan} hingga ${current.masaTamat}`;
    return;
  }

  const next = todayBookings.find((b) => b.startMins > nowMins);
  indicatorEl.dataset.state = 'free';
  primaryEl.textContent = 'Tersedia Sekarang';
  secondaryEl.textContent = next
    ? `· Mesyuarat seterusnya pada ${next.masaMula}`
    : '· Tiada mesyuarat dijadualkan hari ini';
}

// Renders 11 hour columns with 22 genuinely clickable 30-minute slot buttons
export function renderSlotTimeline({
  gridEl,
  dateLabelEl,
  summaryEl,
  selectedDate,
  bookingsOnDate,
  selectedStartMins,
  selectedEndMins,
  dayClosed,
  onSlotPick,
}) {
  dateLabelEl.textContent = formatDateLongMY(selectedDate);
  gridEl.replaceChildren();

  const minStartMins = getMinimumStartMinsForDate(selectedDate);
  let availableSubSlots = 0;
  const totalSubSlots = (OPERATING_END_MINS - OPERATING_START_MINS) / SLOT_STEP_MINS;

  const hasValidRange =
    !dayClosed &&
    !Number.isNaN(selectedStartMins) &&
    !Number.isNaN(selectedEndMins) &&
    selectedEndMins > selectedStartMins;

  for (let hourMins = OPERATING_START_MINS; hourMins < OPERATING_END_MINS; hourMins += 60) {
    const group = document.createElement('div');
    group.className = 'hour-group';

    const label = document.createElement('span');
    label.className = 'hour-label';
    label.textContent = minutesToTime(hourMins).slice(0, 2);

    const halfWrap = document.createElement('div');
    halfWrap.className = 'half-slots';

    for (const offset of [0, 30]) {
      const slotStart = hourMins + offset;
      const slotEnd = slotStart + SLOT_STEP_MINS;
      const isPast = slotStart < minStartMins;
      const bookedBy = bookingsOnDate.find((b) =>
        hasTimeOverlap(slotStart, slotEnd, b.startMins, b.endMins)
      );
      const isBusy = Boolean(bookedBy);
      const isPicked =
        hasValidRange && hasTimeOverlap(slotStart, slotEnd, selectedStartMins, selectedEndMins);

      if (!isPast && !isBusy) {
        availableSubSlots += 1;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot-btn';

      const slotRangeText = `${minutesToTime(slotStart)} – ${minutesToTime(slotEnd)}`;
      let statusLabel = 'Kosong (klik untuk pilih)';

      if (isBusy && isPicked) {
        btn.classList.add('is-clash');
        btn.disabled = true;
        statusLabel = `Bertindih dengan ${bookedBy.nama}`;
      } else if (isPicked) {
        btn.classList.add('is-selected');
        statusLabel = 'Pilihan anda (klik untuk mula di sini)';
      } else if (isBusy) {
        btn.classList.add('is-busy');
        btn.disabled = true;
        statusLabel = `Ditempah oleh ${bookedBy.nama} (${bookedBy.masaMula} – ${bookedBy.masaTamat})`;
      } else if (isPast) {
        btn.classList.add('is-past');
        btn.disabled = true;
        statusLabel = 'Waktu telah berlalu';
      } else {
        btn.classList.add('is-free');
      }

      btn.title = `${slotRangeText}: ${statusLabel}`;
      btn.setAttribute('aria-label', `${slotRangeText}, ${statusLabel}`);

      if (!btn.disabled && typeof onSlotPick === 'function') {
        btn.addEventListener('click', () => onSlotPick(slotStart));
      }

      halfWrap.appendChild(btn);
    }

    group.append(label, halfWrap);
    gridEl.appendChild(group);
  }

  if (dayClosed) {
    summaryEl.textContent = 'Waktu tempahan hari ini telah tamat. Pilih tarikh lain.';
  } else if (availableSubSlots === 0) {
    summaryEl.textContent = 'Penuh. Tiada slot kosong berbaki pada tarikh ini.';
  } else if (bookingsOnDate.length === 0) {
    summaryEl.textContent = `Semua ${availableSubSlots} slot (30 min) masih kosong pada tarikh ini.`;
  } else {
    summaryEl.textContent = `${bookingsOnDate.length} tempahan aktif · ${availableSubSlots}/${totalSubSlots} slot (30 min) masih kosong.`;
  }
}

// Updates the live summary / conflict strip directly above the submit button
export function renderBookingPreview({
  stripEl,
  iconEl,
  textEl,
  stateType,
  selectedDate,
  startStr,
  endStr,
  durationMins,
  conflictBooking,
}) {
  stripEl.dataset.state = stateType;
  iconEl.replaceChildren();

  if (stateType === 'closed') {
    iconEl.appendChild(createSvgIcon('alertCircle', 16));
    textEl.textContent = 'Waktu tempahan hari ini telah tamat. Sila pilih tarikh lain.';
    return;
  }

  if (stateType === 'clash' && conflictBooking) {
    iconEl.appendChild(createSvgIcon('alertCircle', 16));
    textEl.textContent = `Bertindih dengan ${conflictBooking.nama} (${conflictBooking.masaMula} – ${conflictBooking.masaTamat}).`;
    return;
  }

  iconEl.appendChild(createSvgIcon('checkCircle', 16));
  const durationLabel = formatDurationMY(durationMins);
  textEl.textContent = `Slot tersedia · ${formatDateLongMY(selectedDate)}, ${startStr} – ${endStr} (${durationLabel})`;
}

// Renders bookings grouped by Malay relative date headers with explicit cancel button affordance
export function renderBookingList(
  containerEl,
  bookings,
  {
    onCancelRequest,
    isAdminMode = false,
    recentlyCreatedId = null,
    hasActiveFilterOrSearch = false,
    onResetView = null,
  }
) {
  containerEl.replaceChildren();

  if (bookings.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.appendChild(createSvgIcon('inbox', 28));

    const msg = document.createElement('p');
    msg.textContent = hasActiveFilterOrSearch
      ? 'Tiada rekod tempahan sepadan dengan tapisan semasa.'
      : 'Tiada rekod tempahan buat masa ini.';
    empty.appendChild(msg);

    if (hasActiveFilterOrSearch && typeof onResetView === 'function') {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn-secondary empty-action-btn';
      resetBtn.textContent = 'Papar Semua Rekod';
      resetBtn.addEventListener('click', onResetView);
      empty.appendChild(resetBtn);
    }

    containerEl.appendChild(empty);
    return null;
  }

  // Group bookings by ISO date while preserving chronological sort order
  const groups = new Map();
  for (const item of bookings) {
    if (!groups.has(item.tarikh)) {
      groups.set(item.tarikh, []);
    }
    groups.get(item.tarikh).push(item);
  }

  const todayISO = getTodayISO();
  const fragment = document.createDocumentFragment();
  let highlightedCardEl = null;

  for (const [isoDate, items] of groups.entries()) {
    const section = document.createElement('div');
    section.className = 'date-group';

    const header = document.createElement('div');
    header.className = 'date-group-header';

    const dateTitle = document.createElement('span');
    dateTitle.textContent = formatGroupDateHeader(isoDate);

    const dateCount = document.createElement('span');
    dateCount.className = 'date-group-count';
    dateCount.textContent = `${items.length} tempahan`;

    header.append(dateTitle, dateCount);
    section.appendChild(header);

    for (const item of items) {
      const card = document.createElement('article');
      card.className = 'booking-item';
      card.dataset.bookingId = item.id;

      const ongoing = isOngoingBooking(item.tarikh, item.startMins, item.endMins);
      if (ongoing) {
        card.classList.add('is-ongoing');
      } else if (item.tarikh === todayISO) {
        card.classList.add('is-today');
      }

      if (isPastBooking(item.tarikh, item.endMins)) {
        card.classList.add('is-past');
      }

      if (recentlyCreatedId && item.id === recentlyCreatedId) {
        card.classList.add('is-new-highlight');
        highlightedCardEl = card;
      }

      const body = document.createElement('div');
      body.className = 'booking-body';

      const topRow = document.createElement('div');
      topRow.className = 'booking-top';

      const nameEl = document.createElement('span');
      nameEl.className = 'booking-name';
      nameEl.textContent = item.nama;

      const deptEl = document.createElement('span');
      deptEl.className = 'booking-dept';
      deptEl.textContent = item.jabatan;

      topRow.append(nameEl, deptEl);

      if (ongoing) {
        const liveTag = document.createElement('span');
        liveTag.className = 'live-tag';
        liveTag.textContent = 'Sedang Berlangsung';
        topRow.appendChild(liveTag);
      }

      const metaRow = document.createElement('div');
      metaRow.className = 'booking-meta';

      const timeChip = document.createElement('span');
      timeChip.className = 'meta-chip';
      timeChip.appendChild(createSvgIcon('clock', 13));
      const durationStr = formatDurationMY((item.endMins ?? 0) - (item.startMins ?? 0));
      const timeText = document.createElement('span');
      timeText.textContent = durationStr
        ? `${item.masaMula} – ${item.masaTamat} (${durationStr})`
        : `${item.masaMula} – ${item.masaTamat}`;
      timeChip.appendChild(timeText);

      metaRow.appendChild(timeChip);

      const purposeEl = document.createElement('p');
      purposeEl.className = 'booking-purpose';
      purposeEl.textContent = item.tujuan;

      body.append(topRow, metaRow, purposeEl);

      // Explicit bordered button clarifies that this—not the card—is the interactive control
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'cancel-action-btn';
      cancelBtn.title = isAdminMode ? 'Batalkan tempahan (Pentadbir)' : 'Batalkan tempahan';
      cancelBtn.setAttribute('aria-label', `Batalkan tempahan ${item.nama}`);
      cancelBtn.appendChild(createSvgIcon('trash', 13));
      const btnLabel = document.createElement('span');
      btnLabel.textContent = 'Batal';
      cancelBtn.appendChild(btnLabel);
      cancelBtn.addEventListener('click', () => onCancelRequest(item));

      card.append(body, cancelBtn);
      section.appendChild(card);
    }

    fragment.appendChild(section);
  }

  containerEl.appendChild(fragment);
  return highlightedCardEl;
}

export function renderCancelSummary(containerEl, booking) {
  containerEl.replaceChildren();

  const title = document.createElement('strong');
  title.textContent = `${booking.nama} (${booking.jabatan})`;

  const detail = document.createElement('div');
  detail.textContent = `${formatDateMY(booking.tarikh)} · ${booking.masaMula} – ${booking.masaTamat}`;

  const purpose = document.createElement('div');
  purpose.textContent = booking.tujuan;

  containerEl.append(title, detail, purpose);
}