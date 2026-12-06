// Safe DOM rendering components for multi-room booking UI (zero innerHTML usage)
import { createSvgIcon } from '../utils/icons.js';
import {
    OPERATING_START_MINS,
    OPERATING_END_MINS,
    SLOT_STEP_MINS,
    MALAY_DAY_LABELS,
    formatRoomScheduleSummary,
    getRoomDayWindow,
    formatAllowedDaysMY,
    formatDateLongMY,
    formatDateMY,
    formatDurationMY,
    formatGroupDateHeader,
    formatRoomHours,
    generateTimeOptions,
    getCurrentMinutesOfDay,
    getMinimumStartMinsForDate,
    getTodayISO,
    hasTimeOverlap,
    isOngoingBooking,
    isPastBooking,
    isRoomOpenOnDate,
    minutesToTime,
    timeToMinutes,
} from '../utils/time.js';

function getRoomWindow(room, isoDate = null) {
    return getRoomDayWindow(room, isoDate);
}

// Populates booking start/end selects bounded by the active room & chosen date's hours
export function populateTimeSelects(startSelect, endSelect, room, isoDate = null) {
    const prevStart = startSelect.value;
    const prevEnd = endSelect.value;
    const { startMins, endMins } = getRoomWindow(room, isoDate);
    const startOptions = generateTimeOptions(startMins, endMins - SLOT_STEP_MINS);
    const endOptions = generateTimeOptions(startMins + SLOT_STEP_MINS, endMins);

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

    if (prevStart && startOptions.some((o) => o.value === prevStart)) {
        startSelect.value = prevStart;
    }
    if (prevEnd && endOptions.some((o) => o.value === prevEnd)) {
        endSelect.value = prevEnd;
    }
}

// Populates 24-hour selectors inside the Admin Room Editor modal
export function populateRoomEditorTimeSelects(startSelect, endSelect) {
    const openOptions = generateTimeOptions(0, 1380);
    const closeOptions = generateTimeOptions(60, 1440);

    startSelect.replaceChildren();
    for (const opt of openOptions) {
        const el = document.createElement('option');
        el.value = opt.value;
        el.textContent = opt.value;
        startSelect.appendChild(el);
    }

    endSelect.replaceChildren();
    for (const opt of closeOptions) {
        const el = document.createElement('option');
        el.value = opt.value;
        el.textContent = opt.value;
        endSelect.appendChild(el);
    }
}

// Re-bounds and disables elapsed slots for the chosen date (handles per-day custom hours)
export function syncTimeSelectsForDate(startSelect, endSelect, selectedDate, room) {
    if (room && (!room.active || room.archived)) {
        startSelect.disabled = true;
        endSelect.disabled = true;
        return { bookable: false, reason: 'inactive' };
    }

    if (!isRoomOpenOnDate(selectedDate, room)) {
        startSelect.disabled = true;
        endSelect.disabled = true;
        return { bookable: false, reason: 'closed_day' };
    }

    populateTimeSelects(startSelect, endSelect, room, selectedDate);

    const { startMins: roomStart, endMins: roomEnd } = getRoomWindow(room, selectedDate);
    const minStartMins = getMinimumStartMinsForDate(selectedDate, room);
    if (minStartMins >= roomEnd) {
        startSelect.disabled = true;
        endSelect.disabled = true;
        return { bookable: false, reason: 'day_ended' };
    }

    startSelect.disabled = false;
    endSelect.disabled = false;

    const currentStart = startSelect.value;
    let hasValidCurrentStart = false;
    let firstValidStart = null;

    for (const option of startSelect.options) {
        const optionMins = timeToMinutes(option.value);
        const isOutOfBounds = optionMins < minStartMins || optionMins >= roomEnd;
        option.disabled = isOutOfBounds;
        option.hidden = isOutOfBounds;

        if (!isOutOfBounds) {
            if (!firstValidStart) firstValidStart = option.value;
            if (option.value === currentStart) hasValidCurrentStart = true;
        }
    }

    if (!hasValidCurrentStart && firstValidStart) {
        const preferredFuture = selectedDate > getTodayISO() ? '09:00' : firstValidStart;
        const prefMins = timeToMinutes(preferredFuture);
        startSelect.value =
            prefMins >= Math.max(roomStart, minStartMins) && prefMins < roomEnd
                ? preferredFuture
                : firstValidStart;
    }

    syncEndTimeOptions(startSelect, endSelect, room, null, selectedDate);
    return { bookable: true, reason: null };
}

// Enforces end > start and caps end options to the room's date-specific window & max duration
export function syncEndTimeOptions(startSelect, endSelect, room, preferredEnd = null, isoDate = null) {
    const { endMins: roomEnd, maxDurationMins } = getRoomWindow(room, isoDate);
    const startMins = timeToMinutes(startSelect.value);
    const maxAllowedEnd =
        !Number.isNaN(startMins) && maxDurationMins > 0
            ? Math.min(roomEnd, startMins + maxDurationMins)
            : roomEnd;

    const currentEnd = preferredEnd || endSelect.value;
    let validCurrent = false;

    for (const option of endSelect.options) {
        const optionMins = timeToMinutes(option.value);
        const isInvalid =
            Number.isNaN(startMins) || optionMins <= startMins || optionMins > maxAllowedEnd;
        option.disabled = isInvalid;
        option.hidden = isInvalid;
        if (!isInvalid && option.value === currentEnd) {
            validCurrent = true;
        }
    }

    if (validCurrent) {
        endSelect.value = currentEnd;
    } else if (!Number.isNaN(startMins)) {
        const defaultSpan = maxDurationMins > 0 ? Math.min(60, maxDurationMins) : 60;
        const nextMins = Math.min(startMins + defaultSpan, maxAllowedEnd);
        const fallback = minutesToTime(nextMins > startMins ? nextMins : startMins + SLOT_STEP_MINS);
        endSelect.value = fallback;
    }
}

// Computes real-time room occupancy state for tabs and status strip
export function getRoomLiveStatus(room, allBookings) {
    if (!room || !room.active || room.archived) {
        return { state: 'closed', reason: 'inactive', current: null, next: null };
    }

    const todayISO = getTodayISO();
    if (!isRoomOpenOnDate(todayISO, room)) {
        return { state: 'closed', reason: 'closed_day', current: null, next: null };
    }

    const { startMins, endMins } = getRoomWindow(room, todayISO);
    const nowMins = getCurrentMinutesOfDay();
    if (nowMins < startMins || nowMins >= endMins) {
        return { state: 'closed', reason: 'after_hours', current: null, next: null };
    }

    const todayBookings = allBookings.filter((b) => b.roomId === room.id && b.tarikh === todayISO);
    const current = todayBookings.find((b) => b.startMins <= nowMins && nowMins < b.endMins) || null;
    if (current) {
        return { state: 'occupied', reason: 'in_meeting', current, next: null };
    }

    const next = todayBookings.find((b) => b.startMins > nowMins) || null;
    return { state: 'free', reason: 'available', current: null, next };
}

// Renders interactive multi-room switcher tabs with live occupancy dots
export function renderRoomSwitcher({
    wrapEl,
    barEl,
    rooms,
    selectedRoomId,
    allBookings,
    isAdminMode,
    onSelectRoom,
}) {
    const visibleRooms = rooms.filter((r) => !r.archived);
    const shouldShow = visibleRooms.length > 1 || isAdminMode;
    wrapEl.hidden = !shouldShow;
    barEl.replaceChildren();

    if (!shouldShow) return;

    const fragment = document.createDocumentFragment();

    for (const room of visibleRooms) {
        const live = getRoomLiveStatus(room, allBookings);
        const isActive = room.id === selectedRoomId;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'room-tab';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(isActive));
        btn.dataset.status = live.state;

        if (isActive) btn.classList.add('is-active');
        if (!room.active) btn.classList.add('is-closed-room');

        const dot = document.createElement('span');
        dot.className = 'room-tab-dot';
        dot.setAttribute('aria-hidden', 'true');

        const nameSpan = document.createElement('span');
        nameSpan.textContent = room.name;

        const codeSpan = document.createElement('span');
        codeSpan.className = 'room-tab-code';
        codeSpan.textContent = !room.active ? 'DITUTUP' : room.code;

        btn.append(dot, nameSpan, codeSpan);
        btn.addEventListener('click', () => onSelectRoom(room.id));
        fragment.appendChild(btn);
    }

    barEl.appendChild(fragment);
}

// Shimmer skeleton for the dynamic-hours slot grid during initial Firestore load
export function renderSlotTimelineSkeleton(gridEl, dateLabelEl, summaryEl, selectedDate, room) {
    const { startMins, endMins } = getRoomWindow(room, selectedDate);
    const firstHour = Math.floor(startMins / 60) * 60;
    const lastHour = Math.ceil(endMins / 60) * 60;
    const totalHours = Math.max(1, (lastHour - firstHour) / 60);
    gridEl.style.setProperty('--timeline-cols', String(Math.min(Math.max(totalHours, 4), 12)));

    dateLabelEl.textContent = formatDateLongMY(selectedDate);
    summaryEl.textContent = 'Memuatkan ketersediaan slot...';
    gridEl.replaceChildren();

    for (let hourMins = firstHour; hourMins < lastHour; hourMins += 60) {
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

// Live room occupancy indicator for the currently selected room
export function renderRoomStatus({ indicatorEl, primaryEl, secondaryEl, hoursTagEl, room, bookings, isLoading }) {
    if (hoursTagEl && room) {
        const limitText = room.maxDurationMins > 0 ? ` · Had ${formatDurationMY(room.maxDurationMins)}` : '';
        hoursTagEl.textContent = `${formatRoomScheduleSummary(room)}${limitText}`;
    }

    if (isLoading) {
        indicatorEl.dataset.state = 'loading';
        primaryEl.textContent = 'Menyemak status bilik...';
        secondaryEl.textContent = '';
        return;
    }

    const live = getRoomLiveStatus(room, bookings);
    indicatorEl.dataset.state = live.state;

    if (live.reason === 'inactive') {
        primaryEl.textContent = 'Ditutup Sementara';
        secondaryEl.textContent = '· Bilik tidak dibuka untuk tempahan buat masa ini';
        return;
    }

    if (live.reason === 'closed_day') {
        primaryEl.textContent = 'Tidak Beroperasi Hari Ini';
        secondaryEl.textContent = `· Hari operasi: ${formatAllowedDaysMY(room.allowedDays)}`;
        return;
    }

    if (live.reason === 'after_hours') {
        primaryEl.textContent = 'Di Luar Waktu Operasi';
        secondaryEl.textContent = '· Tempahan untuk hari berikutnya dibuka 24 jam';
        return;
    }

    if (live.state === 'occupied' && live.current) {
        primaryEl.textContent = 'Sedang Digunakan';
        secondaryEl.textContent = `· ${live.current.jabatan} hingga ${live.current.masaTamat}`;
        return;
    }

    primaryEl.textContent = 'Tersedia Sekarang';
    secondaryEl.textContent = live.next
        ? `· Mesyuarat seterusnya pada ${live.next.masaMula}`
        : '· Tiada mesyuarat dijadualkan hari ini';
}

// Renders auto-scaling hourly columns with clickable 30-minute slot buttons
export function renderSlotTimeline({
    gridEl,
    dateLabelEl,
    summaryEl,
    selectedDate,
    room,
    bookingsOnDate,
    selectedStartMins,
    selectedEndMins,
    closedReason,
    onSlotPick,
}) {
    const { startMins: roomStart, endMins: roomEnd } = getRoomWindow(room, selectedDate);
    const firstHour = Math.floor(roomStart / 60) * 60;
    const lastHour = Math.ceil(roomEnd / 60) * 60;
    const totalHours = Math.max(1, (lastHour - firstHour) / 60);
    gridEl.style.setProperty('--timeline-cols', String(Math.min(Math.max(totalHours, 4), 12)));

    dateLabelEl.textContent = formatDateLongMY(selectedDate);
    gridEl.replaceChildren();

    const isUnavailable = Boolean(closedReason);
    const minStartMins = getMinimumStartMinsForDate(selectedDate, room);
    const totalSubSlots = Math.max(1, (roomEnd - roomStart) / SLOT_STEP_MINS);
    let availableSubSlots = 0;

    const hasValidRange =
        !isUnavailable &&
        !Number.isNaN(selectedStartMins) &&
        !Number.isNaN(selectedEndMins) &&
        selectedEndMins > selectedStartMins;

    for (let hourMins = firstHour; hourMins < lastHour; hourMins += 60) {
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
            const outOfWindow = slotStart < roomStart || slotEnd > roomEnd;
            const isPast = outOfWindow || isUnavailable || slotStart < minStartMins;
            const bookedBy = !outOfWindow
                ? bookingsOnDate.find((b) => hasTimeOverlap(slotStart, slotEnd, b.startMins, b.endMins))
                : null;
            const isBusy = Boolean(bookedBy);
            const isPicked =
                hasValidRange && hasTimeOverlap(slotStart, slotEnd, selectedStartMins, selectedEndMins);

            if (!isPast && !isBusy) {
                availableSubSlots += 1;
            }

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'slot-btn';
            btn.textContent = offset === 0 ? '00' : '30';

            const slotRangeText = `${minutesToTime(slotStart)} – ${minutesToTime(slotEnd)}`;
            let statusLabel = 'Kosong (klik untuk pilih)';

            if (outOfWindow) {
                btn.classList.add('is-past');
                btn.disabled = true;
                statusLabel = 'Di luar waktu operasi bilik';
            } else if (isBusy && isPicked) {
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
                statusLabel = closedReason === 'inactive'
                    ? 'Bilik ditutup sementara'
                    : closedReason === 'closed_day'
                        ? 'Bilik tidak beroperasi pada hari ini'
                        : 'Waktu telah berlalu';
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

    if (closedReason === 'inactive') {
        summaryEl.textContent = 'Bilik ini ditutup sementara untuk penyelenggaraan.';
    } else if (closedReason === 'closed_day') {
        summaryEl.textContent = `Bilik tidak beroperasi pada hari ini (${formatAllowedDaysMY(room.allowedDays)}).`;
    } else if (closedReason === 'day_ended') {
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
    room,
    selectedDate,
    startStr,
    endStr,
    durationMins,
    conflictBooking,
}) {
    stripEl.dataset.state = stateType === 'ready' ? 'ready' : 'closed';
    if (stateType === 'clash') stripEl.dataset.state = 'clash';
    iconEl.replaceChildren();

    if (stateType === 'inactive') {
        iconEl.appendChild(createSvgIcon('alertCircle', 16));
        textEl.textContent = `${room?.name || 'Bilik ini'} ditutup sementara untuk tempahan.`;
        return;
    }

    if (stateType === 'closed_day') {
        iconEl.appendChild(createSvgIcon('alertCircle', 16));
        textEl.textContent = `Bilik tidak beroperasi pada tarikh ini (${formatAllowedDaysMY(room?.allowedDays)}).`;
        return;
    }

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
    const roomPrefix = room?.code ? `${room.code} · ` : '';
    textEl.textContent = `${roomPrefix}${formatDateLongMY(selectedDate)}, ${startStr} – ${endStr} (${durationLabel})`;
}

// Renders bookings grouped by Malay relative date headers with optional room tag
export function renderBookingList(
    containerEl,
    bookings,
    {
        onCancelRequest,
        isAdminMode = false,
        showRoomBadge = false,
        roomMap = new Map(),
        recentlyCreatedId = null,
        hasActiveFilterOrSearch = false,
        activeFilter = 'upcoming',
        hasSearch = false,
        onResetView = null,
    }
) {
    containerEl.replaceChildren();

    if (bookings.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.appendChild(createSvgIcon('inbox', 28));

        const msg = document.createElement('p');
        if (hasSearch) {
            msg.textContent = 'Tiada rekod tempahan sepadan dengan carian anda.';
        } else if (activeFilter === 'today') {
            msg.textContent = 'Tiada tempahan hari ini — bilik kosong sepanjang hari.';
        } else {
            msg.textContent = 'Tiada rekod tempahan buat masa ini.';
        }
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

            // Primary scan anchor: Time slot + room/live badges
            const timeRow = document.createElement('div');
            timeRow.className = 'booking-time-row';

            const timePill = document.createElement('span');
            timePill.className = 'booking-time-pill';
            timePill.appendChild(createSvgIcon('clock', 12));
            const durationStr = formatDurationMY((item.endMins ?? 0) - (item.startMins ?? 0));
            const timeText = document.createElement('span');
            timeText.textContent = durationStr
                ? `${item.masaMula} – ${item.masaTamat} · ${durationStr}`
                : `${item.masaMula} – ${item.masaTamat}`;
            timePill.appendChild(timeText);
            timeRow.appendChild(timePill);

            if (showRoomBadge) {
                const matchedRoom = roomMap.get(item.roomId);
                const roomTag = document.createElement('span');
                roomTag.className = 'booking-room-tag';
                roomTag.textContent = matchedRoom?.code || item.roomId?.toUpperCase() || 'BMU';
                timeRow.appendChild(roomTag);
            }

            if (ongoing) {
                const liveTag = document.createElement('span');
                liveTag.className = 'live-tag';
                liveTag.textContent = 'Sedang Berlangsung';
                timeRow.appendChild(liveTag);
            }

            // Secondary scan row: Requester & Department
            const personRow = document.createElement('div');
            personRow.className = 'booking-top';

            const nameEl = document.createElement('span');
            nameEl.className = 'booking-name';
            nameEl.textContent = item.nama;

            const deptEl = document.createElement('span');
            deptEl.className = 'booking-dept';
            deptEl.textContent = item.jabatan;

            personRow.append(nameEl, deptEl);

            const purposeEl = document.createElement('p');
            purposeEl.className = 'booking-purpose';
            purposeEl.textContent = item.tujuan;

            body.append(timeRow, personRow, purposeEl);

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

export function renderCancelSummary(containerEl, booking, roomMap = new Map()) {
    containerEl.replaceChildren();

    const roomObj = roomMap.get(booking.roomId);
    const roomLabel = roomObj?.name || booking.roomName || 'Bilik Mesyuarat Utama';

    const title = document.createElement('strong');
    title.textContent = `${booking.nama} (${booking.jabatan})`;

    const detail = document.createElement('div');
    detail.textContent = `${roomLabel} · ${formatDateMY(booking.tarikh)} · ${booking.masaMula} – ${booking.masaTamat}`;

    const purpose = document.createElement('div');
    purpose.textContent = booking.tujuan;

    containerEl.append(title, detail, purpose);
}

// Renders the Admin Room Management directory with Edit and QR quick actions
export function renderAdminRoomList({ containerEl, countEl, rooms, onEditRoom, onOpenQr }) {
    const visibleRooms = rooms.filter((r) => !r.archived);
    const openCount = visibleRooms.filter((r) => r.active).length;

    countEl.textContent = `${visibleRooms.length} bilik (${openCount} dibuka)`;
    containerEl.replaceChildren();

    const fragment = document.createDocumentFragment();

    for (const room of visibleRooms) {
        const row = document.createElement('div');
        row.className = 'admin-room-row';
        if (!room.active) row.classList.add('is-inactive');

        const main = document.createElement('div');
        main.className = 'admin-room-main';

        const head = document.createElement('div');
        head.className = 'admin-room-head';

        const name = document.createElement('span');
        name.className = 'admin-room-name';
        name.textContent = room.name;

        const code = document.createElement('span');
        code.className = 'admin-room-badge';
        code.textContent = room.code;

        const status = document.createElement('span');
        status.className = 'admin-room-status';
        if (!room.active) {
            status.classList.add('is-paused');
            status.textContent = 'Ditutup';
        } else {
            status.textContent = 'Aktif';
        }

        head.append(name, code, status);

        const metaParts = [
            formatRoomScheduleSummary(room),
            `Kapasiti ${room.capacity}`,
        ];
        if (room.maxDurationMins > 0) {
            metaParts.push(`Had ${formatDurationMY(room.maxDurationMins)}`);
        }
        if (room.location) {
            metaParts.push(room.location);
        }

        const meta = document.createElement('div');
        meta.className = 'admin-room-meta';
        meta.textContent = metaParts.join(' · ');

        main.append(head, meta);

        const actions = document.createElement('div');
        actions.className = 'admin-room-actions';

        const qrBtn = document.createElement('button');
        qrBtn.type = 'button';
        qrBtn.className = 'btn btn-secondary btn-sm';
        qrBtn.appendChild(createSvgIcon('qr', 14));
        const qrLabel = document.createElement('span');
        qrLabel.textContent = 'QR';
        qrBtn.appendChild(qrLabel);
        qrBtn.addEventListener('click', () => onOpenQr(room.id));

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn btn-secondary btn-sm';
        editBtn.appendChild(createSvgIcon('edit', 14));
        const editLabel = document.createElement('span');
        editLabel.textContent = 'Ubah';
        editBtn.appendChild(editLabel);
        editBtn.addEventListener('click', () => onEditRoom(room));

        actions.append(qrBtn, editBtn);
        row.append(main, actions);
        fragment.appendChild(row);
    }

    containerEl.appendChild(fragment);
}

// Renders per-day custom operating hour rows inside the Admin Room Editor modal
export function renderRoomDayOverridesEditor({
    containerEl,
    countBadgeEl,
    allowedDays,
    defaultStartStr,
    defaultEndStr,
    draftOverrides,
    onToggleDay,
    onChangeTime,
}) {
    containerEl.replaceChildren();
    const sortedDays = [...allowedDays].sort((a, b) => a - b);

    if (sortedDays.length === 0) {
        countBadgeEl.textContent = 'Tiada hari dipilih';
        countBadgeEl.classList.remove('has-custom');
        const note = document.createElement('p');
        note.className = 'override-default-note';
        note.textContent = 'Pilih sekurang-kurangnya satu hari operasi di atas.';
        containerEl.appendChild(note);
        return;
    }

    const activeCustomCount = sortedDays.filter((d) => Boolean(draftOverrides[String(d)])).length;
    countBadgeEl.textContent = activeCustomCount > 0 ? `${activeCustomCount} hari khas` : 'Sama setiap hari';
    countBadgeEl.classList.toggle('has-custom', activeCustomCount > 0);

    const openOptions = generateTimeOptions(0, 1380);
    const closeOptions = generateTimeOptions(60, 1440);
    const fragment = document.createDocumentFragment();

    for (const dayNum of sortedDays) {
        const dayKey = String(dayNum);
        const dayMeta = MALAY_DAY_LABELS.find((d) => d.day === dayNum);
        const customEntry = draftOverrides[dayKey] || null;
        const isCustom = Boolean(customEntry);

        const row = document.createElement('div');
        row.className = 'override-row';
        if (isCustom) row.classList.add('is-custom');

        const toggleLabel = document.createElement('label');
        toggleLabel.className = 'override-day-toggle';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = isCustom;
        checkbox.setAttribute('aria-label', `Tetapkan waktu khas untuk ${dayMeta?.long || dayKey}`);
        checkbox.addEventListener('change', () => onToggleDay(dayKey, checkbox.checked));

        const dayText = document.createElement('span');
        dayText.textContent = dayMeta?.long || dayKey;

        toggleLabel.append(checkbox, dayText);
        row.appendChild(toggleLabel);

        if (!isCustom) {
            const note = document.createElement('span');
            note.className = 'override-default-note';
            note.textContent = `Ikut asal (${defaultStartStr} – ${defaultEndStr})`;
            row.appendChild(note);
        } else {
            const timesWrap = document.createElement('div');
            timesWrap.className = 'override-times';

            const startSel = document.createElement('select');
            startSel.className = 'input select override-select';
            startSel.setAttribute('aria-label', `Waktu buka ${dayMeta?.long || dayKey}`);
            for (const opt of openOptions) {
                const el = document.createElement('option');
                el.value = opt.value;
                el.textContent = opt.value;
                startSel.appendChild(el);
            }
            startSel.value = customEntry.startTime;

            const sep = document.createElement('span');
            sep.className = 'override-sep';
            sep.textContent = '–';

            const endSel = document.createElement('select');
            endSel.className = 'input select override-select';
            endSel.setAttribute('aria-label', `Waktu tutup ${dayMeta?.long || dayKey}`);
            const chosenStartMins = timeToMinutes(customEntry.startTime);
            for (const opt of closeOptions) {
                const el = document.createElement('option');
                el.value = opt.value;
                el.textContent = opt.value;
                const invalid = !Number.isNaN(chosenStartMins) && opt.mins < chosenStartMins + 60;
                el.disabled = invalid;
                el.hidden = invalid;
                endSel.appendChild(el);
            }
            endSel.value = customEntry.endTime;

            startSel.addEventListener('change', () => {
                const nextStartMins = timeToMinutes(startSel.value);
                const currEndMins = timeToMinutes(endSel.value);
                const safeEnd =
                    !Number.isNaN(nextStartMins) && (Number.isNaN(currEndMins) || currEndMins < nextStartMins + 60)
                        ? minutesToTime(Math.min(nextStartMins + 60, 1440))
                        : endSel.value;
                onChangeTime(dayKey, startSel.value, safeEnd);
            });

            endSel.addEventListener('change', () => {
                onChangeTime(dayKey, startSel.value, endSel.value);
            });

            timesWrap.append(startSel, sep, endSel);
            row.appendChild(timesWrap);
        }

        fragment.appendChild(row);
    }

    containerEl.appendChild(fragment);
}