// Main application controller for Multi-Room Booking Portal & QR Studio
import {
    BookingError,
    DEFAULT_BMU_ROOM,
    archiveRoomAsAdmin,
    cancelBookingAsAdmin,
    cancelBookingAsUser,
    createBooking,
    saveRoomAsAdmin,
    subscribeActiveBookings,
    subscribeRooms,
    verifyAdminPin,
} from './services/booking-service.js';
import { exportBookingsToCsv } from './utils/export.js';
import { createSvgIcon } from './utils/icons.js';
import {
    buildRoomBookingUrl,
    createQrSvgElement,
    downloadQrPosterPng,
    downloadQrSvg,
    isLocalhostUrl,
} from './utils/qr.js';
import {
    SLOT_STEP_MINS,
    formatDateMY,
    formatRoomHours,
    formatRoomScheduleSummary,
    getDefaultBookingDateISO,
    getMaxBookingDateISO,
    getMinimumStartMinsForDate,
    getRoomDayWindow,
    getTodayISO,
    getTomorrowISO,
    hasTimeOverlap,
    minutesToTime,
    timeToMinutes,
} from './utils/time.js';
import {
    normalizeUpperText,
    validateBookingInput,
    validateEmail,
    validateRoomInput,
    validateSingleField,
} from './utils/validator.js';
import {
    populateRoomEditorTimeSelects,
    populateTimeSelects,
    renderAdminRoomList,
    renderBookingList,
    renderBookingListSkeleton,
    renderBookingPreview,
    renderCancelSummary,
    renderHeroStats,
    renderRoomDayOverridesEditor,
    renderRoomDirectoryCards,
    renderRoomStatus,
    renderSlotTimeline,
    renderSlotTimelineSkeleton,
    syncEndTimeOptions,
    syncTimeSelectsForDate,
} from './ui/components.js';
import {
    clearAllFieldErrors,
    clearAllFieldValidStates,
    setButtonLoading,
    setConnectionStatus,
    setFieldError,
    setFieldValid,
    showToast,
    triggerShake,
} from './ui/feedback.js';

const FORM_FIELD_IDS = [
    'tarikhTempahan',
    'masaMula',
    'masaTamat',
    'namaPemohon',
    'emelPemohon',
    'jabatan',
    'tujuan',
];

const ROOM_FORM_FIELD_IDS = [
    'roomNameInput',
    'roomCodeInput',
    'roomLocationInput',
    'roomCapacityInput',
    'roomStartSelect',
    'roomEndSelect',
    'roomMaxDurationSelect',
    'roomDaysPicker',
    'roomDayOverridesList',
];

const TEXT_FIELD_IDS = ['namaPemohon', 'emelPemohon', 'jabatan', 'tujuan'];
const ADMIN_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
const MAX_PIN_ATTEMPTS = 3;
const PIN_LOCKOUT_MS = 30 * 1000; // 30 seconds
const CLOCK_REFRESH_MS = 60 * 1000; // 1 minute

const DAY_PRESETS = {
    all: [0, 1, 2, 3, 4, 5, 6],
    kedah: [0, 1, 2, 3, 4],
    monfri: [1, 2, 3, 4, 5],
};

function readRoomParamFromUrl() {
    try {
        const raw = new URLSearchParams(window.location.search).get('room');
        if (!raw) return null;
        const clean = raw.trim().toLowerCase();
        return /^[a-z0-9][a-z0-9-]{1,31}$/.test(clean) ? clean : null;
    } catch {
        return null;
    }
}

function updateUrlRoomParam(roomId) {
    try {
        const url = new URL(window.location.href);
        if (!roomId || roomId === DEFAULT_BMU_ROOM.id) {
            url.searchParams.delete('room');
        } else {
            url.searchParams.set('room', roomId);
        }
        window.history.replaceState({}, '', url.toString());
    } catch {
        // Ignore history API restrictions in sandboxed environments
    }
}

// Removes stray non-room query parameters left by interrupted form submissions
function sanitizeUrlParams() {
    try {
        const url = new URL(window.location.href);
        let changed = false;
        for (const key of [...url.searchParams.keys()]) {
            if (key !== 'room') {
                url.searchParams.delete(key);
                changed = true;
            }
        }
        if (changed) {
            window.history.replaceState({}, '', url.toString());
        }
    } catch {
        // Ignore history API restrictions in sandboxed environments
    }
}

const state = {
    rooms: [{ ...DEFAULT_BMU_ROOM }],
    roomMap: new Map([[DEFAULT_BMU_ROOM.id, { ...DEFAULT_BMU_ROOM }]]),
    selectedRoomId: DEFAULT_BMU_ROOM.id,
    pendingUrlRoomId: readRoomParamFromUrl(),
    shouldAutoScrollFromQr: Boolean(readRoomParamFromUrl()),
    qrScrollFallbackTimerId: null,
    activeModalEl: null,
    modalReturnFocusEl: null,
    lockedScrollY: 0,
    lastTouchY: 0,
    modalViewportTimers: [],
    baseViewportHeight: 0,
    modalResizeObserver: null,
    modalRafId: null,
    hasRoomsLoaded: false,
    bookings: [],
    hasInitialLoad: false,
    hasListenerError: false,
    lastKnownToday: getTodayISO(),
    mobileView: 'form',
    filter: 'upcoming',
    roomScope: 'current',
    searchQuery: '',
    pendingCancel: null,
    recentlyCreatedId: null,
    hasClash: false,
    closedReason: null,
    isConnected: false,
    isSubmitting: false,
    isCancelling: false,
    isVerifyingAdmin: false,
    isSavingRoom: false,
    editingRoomId: '',
    draftDaySchedules: {},
    // Admin PIN hash lives strictly in JS memory (never persisted to storage)
    adminPinHash: null,
    adminIdleTimerId: null,
    failedPinAttempts: 0,
    pinLockoutUntil: 0,
    qrRenderSeq: 0,
};

const dom = {
    topbar: document.querySelector('.topbar'),
    brandRoomSub: document.getElementById('brandRoomSub'),
    heroStats: document.getElementById('heroStats'),
    heroRoomStatBox: document.getElementById('heroRoomStatBox'),
    heroFreeRoomsCount: document.getElementById('heroFreeRoomsCount'),
    heroTodayBookingsCount: document.getElementById('heroTodayBookingsCount'),
    roomDirectoryHint: document.getElementById('roomDirectoryHint'),
    roomCardsGrid: document.getElementById('roomCardsGrid'),
    mobileTabBtns: document.querySelectorAll('.mobile-tab'),
    mobileScheduleBadge: document.getElementById('mobileScheduleBadge'),
    workspaceGrid: document.getElementById('workspaceGrid'),
    bookingPanel: document.getElementById('bookingPanel'),
    formRoomBadge: document.getElementById('formRoomBadge'),
    formRoomSubtitle: document.getElementById('formRoomSubtitle'),
    roomHoursTag: document.getElementById('roomHoursTag'),
    form: document.getElementById('bookingForm'),
    nama: document.getElementById('namaPemohon'),
    emel: document.getElementById('emelPemohon'),
    jabatan: document.getElementById('jabatan'),
    tujuan: document.getElementById('tujuan'),
    tujuanCounter: document.getElementById('tujuanCounter'),
    tarikh: document.getElementById('tarikhTempahan'),
    masaMula: document.getElementById('masaMula'),
    masaTamat: document.getElementById('masaTamat'),
    quickDateBtns: document.querySelectorAll('[data-quick-date]'),
    durationBtns: document.querySelectorAll('[data-duration]'),
    slotTimelineDateLabel: document.getElementById('slotTimelineDateLabel'),
    slotSelectedPill: document.getElementById('slotSelectedPill'),
    slotCustomDayBadge: document.getElementById('slotCustomDayBadge'),
    slotTimelineGrid: document.getElementById('slotTimelineGrid'),
    slotTimelineSummary: document.getElementById('slotTimelineSummary'),
    bookingPreview: document.getElementById('bookingPreview'),
    bookingPreviewIcon: document.getElementById('bookingPreviewIcon'),
    bookingPreviewText: document.getElementById('bookingPreviewText'),
    submitBtn: document.getElementById('submitBtn'),
    submitSpinner: document.getElementById('submitSpinner'),
    submitBtnText: document.getElementById('submitBtnText'),
    roomStatusIndicator: document.getElementById('roomStatusIndicator'),
    roomStatusPrimary: document.getElementById('roomStatusPrimary'),
    roomStatusSecondary: document.getElementById('roomStatusSecondary'),
    totalCountBadge: document.getElementById('totalCountBadge'),
    filterButtons: document.querySelectorAll('.seg-btn'),
    scheduleScopeRow: document.getElementById('scheduleScopeRow'),
    roomScopeBtns: document.querySelectorAll('[data-room-scope]'),
    searchInput: document.getElementById('searchInput'),
    clearSearchBtn: document.getElementById('clearSearchBtn'),
    bookingList: document.getElementById('bookingList'),
    // Admin bar & login modal
    adminToggleBtn: document.getElementById('adminToggleBtn'),
    adminToggleLabel: document.getElementById('adminToggleLabel'),
    adminBanner: document.getElementById('adminBanner'),
    manageRoomsBtn: document.getElementById('manageRoomsBtn'),
    openQrBtn: document.getElementById('openQrBtn'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    adminLogoutBtn: document.getElementById('adminLogoutBtn'),
    adminModal: document.getElementById('adminModal'),
    closeAdminModalBtn: document.getElementById('closeAdminModalBtn'),
    abortAdminBtn: document.getElementById('abortAdminBtn'),
    adminLoginForm: document.getElementById('adminLoginForm'),
    adminPinInput: document.getElementById('adminPinInput'),
    togglePinVisibilityBtn: document.getElementById('togglePinVisibilityBtn'),
    adminPinError: document.getElementById('err-adminPin'),
    confirmAdminBtn: document.getElementById('confirmAdminBtn'),
    confirmAdminSpinner: document.getElementById('confirmAdminSpinner'),
    confirmAdminText: document.getElementById('confirmAdminText'),
    // Cancel modal
    cancelModal: document.getElementById('cancelModal'),
    closeModalBtn: document.getElementById('closeModalBtn'),
    abortCancelBtn: document.getElementById('abortCancelBtn'),
    cancelTargetSummary: document.getElementById('cancelTargetSummary'),
    cancelForm: document.getElementById('cancelForm'),
    userVerifyGroup: document.getElementById('userVerifyGroup'),
    verifyEmailInput: document.getElementById('verifyEmailInput'),
    verifyEmailError: document.getElementById('err-verifyEmail'),
    adminCancelGroup: document.getElementById('adminCancelGroup'),
    adminReasonInput: document.getElementById('adminReasonInput'),
    adminReasonError: document.getElementById('err-adminReason'),
    confirmCancelBtn: document.getElementById('confirmCancelBtn'),
    confirmCancelSpinner: document.getElementById('confirmCancelSpinner'),
    confirmCancelText: document.getElementById('confirmCancelText'),
    // Room Manager modal
    roomManagerModal: document.getElementById('roomManagerModal'),
    roomManagerTitle: document.getElementById('roomManagerTitle'),
    roomManagerSub: document.getElementById('roomManagerSub'),
    closeRoomManagerBtn: document.getElementById('closeRoomManagerBtn'),
    roomListView: document.getElementById('roomListView'),
    roomCountSummary: document.getElementById('roomCountSummary'),
    addNewRoomBtn: document.getElementById('addNewRoomBtn'),
    adminRoomList: document.getElementById('adminRoomList'),
    roomEditorForm: document.getElementById('roomEditorForm'),
    editRoomId: document.getElementById('editRoomId'),
    roomNameInput: document.getElementById('roomNameInput'),
    roomCodeInput: document.getElementById('roomCodeInput'),
    roomLocationInput: document.getElementById('roomLocationInput'),
    roomCapacityInput: document.getElementById('roomCapacityInput'),
    roomStartSelect: document.getElementById('roomStartSelect'),
    roomEndSelect: document.getElementById('roomEndSelect'),
    roomMaxDurationSelect: document.getElementById('roomMaxDurationSelect'),
    roomDaysPicker: document.getElementById('roomDaysPicker'),
    dayToggleBtns: document.querySelectorAll('#roomDaysPicker .day-toggle'),
    dayPresetBtns: document.querySelectorAll('[data-day-preset]'),
    roomOverridesDetails: document.getElementById('roomOverridesDetails'),
    roomOverridesCount: document.getElementById('roomOverridesCount'),
    roomDayOverridesList: document.getElementById('roomDayOverridesList'),
    roomActiveCheckbox: document.getElementById('roomActiveCheckbox'),
    archiveRoomBtn: document.getElementById('archiveRoomBtn'),
    cancelRoomEditBtn: document.getElementById('cancelRoomEditBtn'),
    saveRoomBtn: document.getElementById('saveRoomBtn'),
    saveRoomSpinner: document.getElementById('saveRoomSpinner'),
    saveRoomText: document.getElementById('saveRoomText'),
    // QR Studio modal
    qrModal: document.getElementById('qrModal'),
    closeQrModalBtn: document.getElementById('closeQrModalBtn'),
    qrRoomSelect: document.getElementById('qrRoomSelect'),
    qrLocalhostNotice: document.getElementById('qrLocalhostNotice'),
    qrPreviewCode: document.getElementById('qrPreviewCode'),
    qrPreviewName: document.getElementById('qrPreviewName'),
    qrPreviewMeta: document.getElementById('qrPreviewMeta'),
    qrSvgMount: document.getElementById('qrSvgMount'),
    qrUrlOutput: document.getElementById('qrUrlOutput'),
    copyQrUrlBtn: document.getElementById('copyQrUrlBtn'),
    downloadQrPngBtn: document.getElementById('downloadQrPngBtn'),
    downloadQrSvgBtn: document.getElementById('downloadQrSvgBtn'),
};

function isAdminActive() {
    return Boolean(state.adminPinHash);
}

function getVisibleRooms() {
    return state.rooms.filter((r) => !r.archived);
}

function getSelectedRoom() {
    return (
        state.roomMap.get(state.selectedRoomId) ||
        getVisibleRooms()[0] ||
        DEFAULT_BMU_ROOM
    );
}

function getIdleSubmitLabel() {
    const room = getSelectedRoom();
    return `Sahkan Booking · ${room.code}`;
}

function getBookingsByRoomAndDate(roomId, isoDate) {
    return state.bookings.filter((b) => b.roomId === roomId && b.tarikh === isoDate);
}

function getFilteredBookings() {
    const todayISO = getTodayISO();
    const query = state.searchQuery.trim().toLowerCase();
    const visibleRooms = getVisibleRooms();
    const filterBySelectedRoom = visibleRooms.length > 1 && state.roomScope === 'current';

    return state.bookings.filter((item) => {
        if (filterBySelectedRoom && item.roomId !== state.selectedRoomId) return false;
        if (state.filter === 'today' && item.tarikh !== todayISO) return false;
        if (state.filter === 'upcoming' && item.tarikh < todayISO) return false;

        if (!query) return true;

        const formattedDate = formatDateMY(item.tarikh);
        const roomObj = state.roomMap.get(item.roomId);
        const roomName = (roomObj?.name || item.roomName || '').toLowerCase();
        const roomCode = (roomObj?.code || item.roomId || '').toLowerCase();

        return (
            item.nama.toLowerCase().includes(query) ||
            item.jabatan.toLowerCase().includes(query) ||
            item.tujuan.toLowerCase().includes(query) ||
            roomName.includes(query) ||
            roomCode.includes(query) ||
            formattedDate.includes(query) ||
            item.tarikh.includes(query)
        );
    });
}

function setMobileView(view) {
    state.mobileView = view === 'schedule' ? 'schedule' : 'form';
    dom.workspaceGrid.dataset.mobileView = state.mobileView;
    dom.mobileTabBtns.forEach((btn) => {
        const active = btn.dataset.mobileView === state.mobileView;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
    });
}

function setActiveFilter(nextFilter) {
    state.filter = nextFilter;
    dom.filterButtons.forEach((btn) => {
        const active = btn.dataset.filter === nextFilter;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
    });
}

function setRoomScope(nextScope) {
    state.roomScope = nextScope;
    dom.roomScopeBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.roomScope === nextScope);
    });
}

function updateRoomHeadings() {
    const room = getSelectedRoom();
    const roomDisplay = `${room.name} (${room.code})`;
    dom.brandRoomSub.textContent = room.location ? `${roomDisplay} · ${room.location}` : roomDisplay;
    dom.formRoomBadge.textContent = room.code;
    dom.formRoomSubtitle.textContent = room.location
        ? `${room.name} · ${room.location} · Kapasiti ${room.capacity} orang`
        : `${room.name} · Kapasiti ${room.capacity} orang`;
    document.title = `Tempahan · ${room.code}`;

    if (!state.isSubmitting) {
        dom.submitBtnText.textContent = getIdleSubmitLabel();
    }
}

function updateHeroDirectoryView() {
    const isLoading = !state.hasInitialLoad && !state.hasRoomsLoaded;

    renderHeroStats({
        statsEl: dom.heroStats,
        roomBoxEl: dom.heroRoomStatBox,
        freeRoomsEl: dom.heroFreeRoomsCount,
        todayBookingsEl: dom.heroTodayBookingsCount,
        rooms: state.rooms,
        allBookings: state.bookings,
        isLoading: !state.hasInitialLoad,
    });

    renderRoomDirectoryCards({
        gridEl: dom.roomCardsGrid,
        hintEl: dom.roomDirectoryHint,
        rooms: state.rooms,
        selectedRoomId: state.selectedRoomId,
        allBookings: state.bookings,
        isLoading,
        onSelectRoom: (roomId) => selectRoom(roomId, { syncUrl: true, scrollOnMobile: true }),
    });

    const multiRoom = getVisibleRooms().length > 1;
    dom.scheduleScopeRow.hidden = !multiRoom;
}

// Scrolls cleanly to the booking panel with full sticky-header clearance so room info stays visible
function scrollToBookingPanel({ highlight = false } = {}) {
    if (!dom.bookingPanel) return;

    if (window.matchMedia('(max-width: 960px)').matches) {
        setMobileView('form');
    }

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const topbarHeight = dom.topbar ? dom.topbar.getBoundingClientRect().height : 64;
    const targetTop = Math.max(
        0,
        window.scrollY + dom.bookingPanel.getBoundingClientRect().top - topbarHeight - 12
    );

    window.scrollTo({
        top: targetTop,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });

    if (highlight) {
        dom.bookingPanel.classList.remove('is-qr-focused');
        void dom.bookingPanel.offsetWidth;
        dom.bookingPanel.classList.add('is-qr-focused');
        window.setTimeout(() => dom.bookingPanel.classList.remove('is-qr-focused'), 2000);
    }
}

function maybeAutoScrollFromQr() {
    if (!state.shouldAutoScrollFromQr || !state.hasRoomsLoaded) return;
    state.shouldAutoScrollFromQr = false;
    window.clearTimeout(state.qrScrollFallbackTimerId);
    state.qrScrollFallbackTimerId = null;

    // Wait two frames so hero room cards & mobile tabs finish layout before measuring scroll offset
    window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
            scrollToBookingPanel({ highlight: true });
        });
    });
}

function selectRoom(roomId, { syncUrl = true, scrollOnMobile = false } = {}) {
    if (state.isSubmitting) return;
    const target = state.roomMap.get(roomId);
    if (!target || target.archived) return;

    state.selectedRoomId = target.id;
    if (syncUrl) {
        updateUrlRoomParam(target.id);
    }

    const { endMins: roomEnd } = getRoomDayWindow(target, dom.tarikh.value);
    if (getMinimumStartMinsForDate(dom.tarikh.value, target) >= roomEnd) {
        dom.tarikh.value = getDefaultBookingDateISO(target);
    }
    populateTimeSelects(dom.masaMula, dom.masaTamat, target, dom.tarikh.value);

    updateRoomHeadings();
    updateHeroDirectoryView();
    updateRoomStatusView();
    updateAvailabilityAndClash();
    updateScheduleView();

    // Guide mobile users smoothly to the booking panel after tapping a room card
    if (scrollOnMobile && window.matchMedia('(max-width: 960px)').matches) {
        scrollToBookingPanel();
    }
}

function updateTujuanCounter() {
    const len = dom.tujuan.value.length;
    dom.tujuanCounter.textContent = `${len}/160`;
    dom.tujuanCounter.classList.toggle('is-near-limit', len >= 140);
}

function updateQuickDatePills() {
    const room = getSelectedRoom();
    const todayISO = getTodayISO();
    const tomorrowISO = getTomorrowISO();
    const todayEnd = getRoomDayWindow(room, todayISO).endMins;
    const tomorrowEnd = getRoomDayWindow(room, tomorrowISO).endMins;

    const todayClosed = !room.active || getMinimumStartMinsForDate(todayISO, room) >= todayEnd;
    const tomorrowClosed = !room.active || getMinimumStartMinsForDate(tomorrowISO, room) >= tomorrowEnd;

    dom.quickDateBtns.forEach((btn) => {
        const target = btn.dataset.quickDate;
        if (target === 'today') {
            btn.disabled = todayClosed;
            btn.classList.toggle('is-active', !todayClosed && dom.tarikh.value === todayISO);
        } else if (target === 'tomorrow') {
            btn.disabled = tomorrowClosed;
            btn.classList.toggle('is-active', !tomorrowClosed && dom.tarikh.value === tomorrowISO);
        }
    });
}

function updateDurationPills() {
    const room = getSelectedRoom();
    const { endMins: roomEnd, maxDurationMins: maxDur } = getRoomDayWindow(room, dom.tarikh.value);
    const startMins = timeToMinutes(dom.masaMula.value);
    const endMins = timeToMinutes(dom.masaTamat.value);
    const currentDuration = !Number.isNaN(startMins) && !Number.isNaN(endMins)
        ? endMins - startMins
        : 0;

    dom.durationBtns.forEach((btn) => {
        const mins = Number(btn.dataset.duration);
        const exceedsMax = maxDur > 0 && mins > maxDur;
        const impossible =
            Boolean(state.closedReason) ||
            Number.isNaN(startMins) ||
            startMins + mins > roomEnd ||
            exceedsMax;
        btn.disabled = impossible;
        btn.classList.toggle('is-active', !impossible && currentDuration === mins);
    });
}

function updateRoomStatusView() {
    renderRoomStatus({
        indicatorEl: dom.roomStatusIndicator,
        primaryEl: dom.roomStatusPrimary,
        secondaryEl: dom.roomStatusSecondary,
        hoursTagEl: dom.roomHoursTag,
        room: getSelectedRoom(),
        bookings: state.bookings,
        isLoading: !state.hasInitialLoad,
    });
}

function updateScheduleView({ scrollToHighlighted = false } = {}) {
    if (!state.hasInitialLoad) {
        renderBookingListSkeleton(dom.bookingList);
        return;
    }

    const visible = getFilteredBookings();
    const countStr = String(visible.length);
    dom.totalCountBadge.textContent = countStr;
    if (dom.mobileScheduleBadge) {
        dom.mobileScheduleBadge.textContent = countStr;
    }

    const visibleRooms = getVisibleRooms();
    const showRoomBadge = visibleRooms.length > 1 && state.roomScope === 'all';

    const hasFilterOrSearch =
        Boolean(state.searchQuery.trim()) ||
        (state.filter !== 'all' && state.bookings.length > 0) ||
        (visibleRooms.length > 1 && state.roomScope === 'current' && state.bookings.length > visible.length);

    const highlightedCard = renderBookingList(dom.bookingList, visible, {
        onCancelRequest: openCancelModal,
        isAdminMode: isAdminActive(),
        showRoomBadge,
        roomMap: state.roomMap,
        recentlyCreatedId: state.recentlyCreatedId,
        hasActiveFilterOrSearch: hasFilterOrSearch,
        activeFilter: state.filter,
        hasSearch: Boolean(state.searchQuery.trim()),
        onResetView: () => {
            dom.searchInput.value = '';
            state.searchQuery = '';
            dom.clearSearchBtn.hidden = true;
            setActiveFilter('all');
            setRoomScope('all');
            updateScheduleView();
        },
    });

    if (scrollToHighlighted && highlightedCard) {
        highlightedCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
}

// Handles clicking a free 30-minute block on the visual slot grid
function handleSlotPick(slotStartMins) {
    const room = getSelectedRoom();
    const selectedDate = dom.tarikh.value;
    const { endMins: roomEnd, maxDurationMins: maxDur } = getRoomDayWindow(room, selectedDate);

    const currentStart = timeToMinutes(dom.masaMula.value);
    const currentEnd = timeToMinutes(dom.masaTamat.value);
    let preferredDuration =
        !Number.isNaN(currentStart) && !Number.isNaN(currentEnd) && currentEnd > currentStart
            ? currentEnd - currentStart
            : 60;

    if (maxDur > 0) {
        preferredDuration = Math.min(preferredDuration, maxDur);
    }

    const dayBookings = getBookingsByRoomAndDate(room.id, selectedDate);
    const nextBooking = dayBookings.find((b) => b.startMins > slotStartMins);
    const ceilingMins = nextBooking ? Math.min(nextBooking.startMins, roomEnd) : roomEnd;
    const maxByRoomRule = maxDur > 0 ? Math.min(ceilingMins, slotStartMins + maxDur) : ceilingMins;

    const targetEnd = Math.min(slotStartMins + preferredDuration, maxByRoomRule);
    const safeEnd = Math.max(slotStartMins + SLOT_STEP_MINS, targetEnd);

    dom.masaMula.value = minutesToTime(slotStartMins);
    syncEndTimeOptions(dom.masaMula, dom.masaTamat, room, minutesToTime(safeEnd), selectedDate);
    setFieldError('masaMula', '');
    setFieldError('masaTamat', '');
    updateAvailabilityAndClash();
}

function updateAvailabilityAndClash() {
    const room = getSelectedRoom();
    const selectedDate = dom.tarikh.value;
    updateQuickDatePills();

    const availability = syncTimeSelectsForDate(dom.masaMula, dom.masaTamat, selectedDate, room);
    state.closedReason = availability.reason;
    updateDurationPills();

    if (!state.hasInitialLoad) {
        renderSlotTimelineSkeleton(
            dom.slotTimelineGrid,
            dom.slotTimelineDateLabel,
            dom.slotTimelineSummary,
            selectedDate,
            room
        );
        dom.submitBtn.disabled = true;
        return;
    }

    const startMins = timeToMinutes(dom.masaMula.value);
    const endMins = timeToMinutes(dom.masaTamat.value);
    const dayBookings = getBookingsByRoomAndDate(room.id, selectedDate);

    renderSlotTimeline({
        gridEl: dom.slotTimelineGrid,
        dateLabelEl: dom.slotTimelineDateLabel,
        summaryEl: dom.slotTimelineSummary,
        selectedDate,
        room,
        bookingsOnDate: dayBookings,
        selectedStartMins: startMins,
        selectedEndMins: endMins,
        closedReason: state.closedReason,
        onSlotPick: handleSlotPick,
    });

    if (dom.slotSelectedPill) {
        const showRange =
            !state.closedReason &&
            !Number.isNaN(startMins) &&
            !Number.isNaN(endMins) &&
            endMins > startMins;
        dom.slotSelectedPill.hidden = !showRange;
        if (showRange) {
            dom.slotSelectedPill.textContent = `${dom.masaMula.value} – ${dom.masaTamat.value}`;
        }
    }

    if (dom.slotCustomDayBadge) {
        const dayWin = getRoomDayWindow(room, selectedDate);
        const showCustom = !state.closedReason && dayWin.isCustomDay;
        dom.slotCustomDayBadge.hidden = !showCustom;
        if (showCustom) {
            dom.slotCustomDayBadge.textContent = `Waktu Khas · ${formatRoomHours(room, selectedDate)}`;
        }
    }

    if (state.closedReason) {
        state.hasClash = false;
        const previewType = state.closedReason === 'day_ended' ? 'closed' : state.closedReason;
        renderBookingPreview({
            stripEl: dom.bookingPreview,
            iconEl: dom.bookingPreviewIcon,
            textEl: dom.bookingPreviewText,
            stateType: previewType,
            room,
        });
    } else {
        const conflicting = dayBookings.find((b) =>
            !Number.isNaN(startMins) &&
            !Number.isNaN(endMins) &&
            endMins > startMins &&
            hasTimeOverlap(startMins, endMins, b.startMins, b.endMins)
        );

        state.hasClash = Boolean(conflicting);
        renderBookingPreview({
            stripEl: dom.bookingPreview,
            iconEl: dom.bookingPreviewIcon,
            textEl: dom.bookingPreviewText,
            stateType: state.hasClash ? 'clash' : 'ready',
            room,
            selectedDate,
            startStr: dom.masaMula.value,
            endStr: dom.masaTamat.value,
            durationMins: endMins - startMins,
            conflictBooking: conflicting,
        });
    }

    if (!state.isSubmitting) {
        dom.submitBtn.disabled = Boolean(state.closedReason) || state.hasClash || !state.isConnected;
    }
}

/* ===== SMART ADAPTIVE MODAL ENGINE (VIEWPORT SOLVER, SCROLL LOCK & FOCUS TRAP) ===== */

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'summary',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getBackgroundRegions() {
    return document.querySelectorAll('.topbar, #adminBanner, .hero-section, #mobileViewTabs, #workspaceGrid');
}

function getModalFocusableElements(modalEl) {
    if (!modalEl) return [];
    return [...modalEl.querySelectorAll(FOCUSABLE_SELECTOR)].filter((el) => {
        if (el.hidden || el.closest('[hidden]')) return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
    });
}

function clearModalViewportTimers() {
    for (const timerId of state.modalViewportTimers) {
        window.clearTimeout(timerId);
    }
    state.modalViewportTimers = [];
    if (state.modalRafId) {
        window.cancelAnimationFrame(state.modalRafId);
        state.modalRafId = null;
    }
}

function isEditableModalElement(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function updateModalScrollIndicators(panel) {
    if (!panel) return;
    const maxScroll = Math.max(0, panel.scrollHeight - panel.clientHeight);
    panel.dataset.scrollTop = panel.scrollTop > 4 ? 'true' : 'false';
    panel.dataset.scrollBottom = maxScroll > 4 && panel.scrollTop < maxScroll - 4 ? 'true' : 'false';
}

function handleModalPanelScroll(event) {
    updateModalScrollIndicators(event.currentTarget);
}

// Keeps the focused field (its label + input + error) comfortably visible inside the modal panel
function ensureFocusedFieldVisibleInModal(targetEl) {
    const modalEl = state.activeModalEl;
    if (!modalEl || modalEl.hidden || !targetEl || !modalEl.contains(targetEl)) return;

    const panel = modalEl.querySelector('.modal-panel');
    if (!panel || panel.scrollHeight <= panel.clientHeight + 1) return;

    const head = panel.querySelector('.modal-head');
    const headBottom = head ? head.getBoundingClientRect().bottom : panel.getBoundingClientRect().top;
    const panelRect = panel.getBoundingClientRect();
    const fieldWrap = targetEl.closest('.field') || targetEl;
    const targetRect = targetEl.getBoundingClientRect();
    const fieldRect = fieldWrap.getBoundingClientRect();
    const pad = 12;

    if (targetRect.bottom > panelRect.bottom - pad) {
        panel.scrollTop += targetRect.bottom - (panelRect.bottom - pad);
    } else if (fieldRect.top < headBottom + pad) {
        panel.scrollTop -= (headBottom + pad) - fieldRect.top;
    }

    updateModalScrollIndicators(panel);
}

// Core geometry solver: places short/tall modals cleanly inside the exact live visual viewport
function layoutActiveModal(focusTarget = null) {
    const modalEl = state.activeModalEl;
    if (!modalEl || modalEl.hidden) return;

    const panel = modalEl.querySelector('.modal-panel');
    if (!panel) return;

    const vv = window.visualViewport;
    const vvHeight = Math.max(160, Math.round(vv ? vv.height : window.innerHeight));
    const vvTop = Math.max(0, Math.round(vv ? vv.offsetTop : 0));

    // Track full-height baseline when no input is focused so keyboard detection stays accurate
    const activeEl = document.activeElement;
    const isEditingInModal = modalEl.contains(activeEl) && isEditableModalElement(activeEl);
    if (!state.baseViewportHeight || (!isEditingInModal && vvHeight > state.baseViewportHeight)) {
        state.baseViewportHeight = vvHeight;
    }

    const isTouchPointer = !window.matchMedia('(pointer: fine)').matches;
    const keyboardOpen = isTouchPointer && (state.baseViewportHeight - vvHeight > 100);
    modalEl.classList.toggle('is-keyboard-open', keyboardOpen);

    const isNarrow = window.innerWidth <= 560;
    const pad = keyboardOpen ? 8 : (isNarrow ? 10 : 16);
    const maxHeight = Math.max(140, vvHeight - pad * 2);

    panel.style.setProperty('--panel-max-h', `${maxHeight}px`);

    // Measure actual content height against available visible viewport height
    const contentHeight = panel.scrollHeight;
    const renderedHeight = Math.min(contentHeight, maxHeight);
    const isTall = contentHeight > maxHeight + 2;

    let panelTop;
    if (isTall) {
        modalEl.dataset.layout = 'tall';
        panelTop = vvTop + pad;
    } else if (keyboardOpen) {
        // Place short modals comfortably in the upper-center above the software keyboard
        modalEl.dataset.layout = 'keyboard';
        const extraSpace = Math.max(0, maxHeight - renderedHeight);
        panelTop = vvTop + pad + Math.round(Math.min(18, extraSpace * 0.35));
    } else {
        modalEl.dataset.layout = 'centered';
        const extraSpace = Math.max(0, maxHeight - renderedHeight);
        panelTop = vvTop + pad + Math.round(extraSpace / 2);
    }

    panel.style.setProperty('--panel-top', `${Math.max(pad, panelTop)}px`);
    updateModalScrollIndicators(panel);

    const targetToReveal = focusTarget || (isEditingInModal ? activeEl : null);
    if (targetToReveal) {
        ensureFocusedFieldVisibleInModal(targetToReveal);
    }
}

function requestModalLayout(focusTarget = null) {
    if (state.modalRafId) {
        window.cancelAnimationFrame(state.modalRafId);
    }
    state.modalRafId = window.requestAnimationFrame(() => {
        state.modalRafId = null;
        layoutActiveModal(focusTarget);
    });
}

function scheduleModalViewportSync(focusTarget = null) {
    clearModalViewportTimers();
    layoutActiveModal(focusTarget);

    requestModalLayout(focusTarget);
    state.modalViewportTimers.push(window.setTimeout(() => layoutActiveModal(focusTarget), 100));
    state.modalViewportTimers.push(window.setTimeout(() => layoutActiveModal(focusTarget), 280));
    state.modalViewportTimers.push(window.setTimeout(() => layoutActiveModal(focusTarget), 460));
}

function handleVisualViewportChange() {
    requestModalLayout();
}

function handleOrientationChange() {
    state.baseViewportHeight = 0;
    scheduleModalViewportSync(null);
}

function handleWindowScrollWhileLocked() {
    const modalEl = state.activeModalEl;
    if (!modalEl || modalEl.hidden) return;

    // Re-anchor immediately; restore background scroll silently once keyboard is not active
    requestModalLayout();
    const activeEl = document.activeElement;
    const isEditing = modalEl.contains(activeEl) && isEditableModalElement(activeEl);
    if (!isEditing && Math.abs(window.scrollY - state.lockedScrollY) > 1) {
        window.scrollTo(0, state.lockedScrollY);
    }
}

function handleModalFocusIn(event) {
    if (!state.activeModalEl || !state.activeModalEl.contains(event.target)) return;
    if (isEditableModalElement(event.target)) {
        scheduleModalViewportSync(event.target);
    }
}

function handleModalFocusOut() {
    if (!state.activeModalEl) return;
    scheduleModalViewportSync(null);
    state.modalViewportTimers.push(
        window.setTimeout(() => {
            if (!state.activeModalEl) return;
            const activeEl = document.activeElement;
            const stillEditing = state.activeModalEl.contains(activeEl) && isEditableModalElement(activeEl);
            if (!stillEditing && Math.abs(window.scrollY - state.lockedScrollY) > 1) {
                window.scrollTo(0, state.lockedScrollY);
                layoutActiveModal(null);
            }
        }, 320)
    );
}

function handleModalTouchStart(event) {
    if (event.touches.length === 1) {
        state.lastTouchY = event.touches[0].clientY;
    }
}

// Allows smooth scrolling inside tall modals while blocking backdrop drag and boundary bleed
function handleModalTouchMove(event) {
    const modalEl = state.activeModalEl;
    if (!modalEl || modalEl.hidden || event.touches.length > 1) return;

    const panel = modalEl.querySelector('.modal-panel');
    if (!panel || !panel.contains(event.target)) {
        event.preventDefault();
        return;
    }

    const maxScroll = panel.scrollHeight - panel.clientHeight;
    if (maxScroll <= 1) {
        event.preventDefault();
        return;
    }

    const currentY = event.touches[0].clientY;
    const deltaY = currentY - state.lastTouchY;
    state.lastTouchY = currentY;

    const pullingPastTop = panel.scrollTop <= 0 && deltaY > 0;
    const pushingPastBottom = panel.scrollTop >= maxScroll - 1 && deltaY < 0;
    if (pullingPastTop || pushingPastBottom) {
        event.preventDefault();
    }
}

// Prevents desktop mouse-wheel or trackpad overscroll from moving the background page
function handleModalWheel(event) {
    const modalEl = state.activeModalEl;
    if (!modalEl || modalEl.hidden) return;

    const panel = modalEl.querySelector('.modal-panel');
    if (!panel || !panel.contains(event.target)) {
        event.preventDefault();
        return;
    }

    const maxScroll = panel.scrollHeight - panel.clientHeight;
    if (maxScroll <= 1) {
        event.preventDefault();
        return;
    }

    const scrollingUpPastTop = panel.scrollTop <= 0 && event.deltaY < 0;
    const scrollingDownPastBottom = panel.scrollTop >= maxScroll - 1 && event.deltaY > 0;
    if (scrollingUpPastTop || scrollingDownPastBottom) {
        event.preventDefault();
    }
}

function observeActiveModalPanel(panel) {
    if (state.modalResizeObserver) {
        state.modalResizeObserver.disconnect();
        state.modalResizeObserver = null;
    }
    if (!panel || typeof ResizeObserver === 'undefined') return;

    state.modalResizeObserver = new ResizeObserver(() => {
        requestModalLayout();
    });
    state.modalResizeObserver.observe(panel);
    // Also observe children so expanding <details>, error messages, or QR SVG triggers re-layout
    for (const child of panel.children) {
        state.modalResizeObserver.observe(child);
    }
}

function focusModalElement(modalEl, preferredEl = null) {
    const panel = modalEl?.querySelector('.modal-panel');
    if (panel && !panel.hasAttribute('tabindex')) {
        panel.setAttribute('tabindex', '-1');
    }

    // On touch devices, focus the panel container so the keyboard opens only when user taps a field
    const isFinePointer = window.matchMedia('(pointer: fine)').matches;
    const target = isFinePointer && preferredEl && !preferredEl.disabled ? preferredEl : panel;

    if (!target) return;
    window.requestAnimationFrame(() => {
        if (state.activeModalEl !== modalEl || modalEl.hidden) return;
        target.focus({ preventScroll: true });
    });
}

function lockPageForModal() {
    state.lockedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
    state.baseViewportHeight = Math.round(
        window.visualViewport ? window.visualViewport.height : window.innerHeight
    );

    const scrollbarComp = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    document.documentElement.style.setProperty('--scrollbar-comp', `${scrollbarComp}px`);
    document.documentElement.classList.add('modal-open');
    document.body.classList.add('modal-open');

    getBackgroundRegions().forEach((el) => {
        el.inert = true;
    });

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', handleVisualViewportChange);
        window.visualViewport.addEventListener('scroll', handleVisualViewportChange);
    }
    window.addEventListener('resize', handleVisualViewportChange);
    window.addEventListener('scroll', handleWindowScrollWhileLocked, { passive: true });
    window.addEventListener('orientationchange', handleOrientationChange);
    document.addEventListener('focusin', handleModalFocusIn);
    document.addEventListener('focusout', handleModalFocusOut);
    document.addEventListener('touchstart', handleModalTouchStart, { passive: true });
    document.addEventListener('touchmove', handleModalTouchMove, { passive: false });
    document.addEventListener('wheel', handleModalWheel, { passive: false });
}

function unlockPageFromModal() {
    clearModalViewportTimers();

    if (state.modalResizeObserver) {
        state.modalResizeObserver.disconnect();
        state.modalResizeObserver = null;
    }

    if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleVisualViewportChange);
        window.visualViewport.removeEventListener('scroll', handleVisualViewportChange);
    }
    window.removeEventListener('resize', handleVisualViewportChange);
    window.removeEventListener('scroll', handleWindowScrollWhileLocked);
    window.removeEventListener('orientationchange', handleOrientationChange);
    document.removeEventListener('focusin', handleModalFocusIn);
    document.removeEventListener('focusout', handleModalFocusOut);
    document.removeEventListener('touchstart', handleModalTouchStart);
    document.removeEventListener('touchmove', handleModalTouchMove);
    document.removeEventListener('wheel', handleModalWheel);

    getBackgroundRegions().forEach((el) => {
        el.inert = false;
    });

    const savedScrollY = state.lockedScrollY;
    state.baseViewportHeight = 0;

    document.documentElement.classList.remove('modal-open');
    document.body.classList.remove('modal-open');
    document.documentElement.style.removeProperty('--scrollbar-comp');

    if (Math.abs(window.scrollY - savedScrollY) > 1) {
        window.scrollTo(0, savedScrollY);
    }
}

function resetModalElementStyles(modalEl) {
    if (!modalEl) return;
    modalEl.classList.remove('is-keyboard-open');
    delete modalEl.dataset.layout;
    const panel = modalEl.querySelector('.modal-panel');
    if (panel) {
        panel.removeEventListener('scroll', handleModalPanelScroll);
        panel.style.removeProperty('--panel-top');
        panel.style.removeProperty('--panel-max-h');
        delete panel.dataset.scrollTop;
        delete panel.dataset.scrollBottom;
    }
}

function openModalDialog(modalEl, { initialFocusEl = null } = {}) {
    if (!modalEl) return;

    const prevModal = state.activeModalEl;
    if (!prevModal) {
        if (!state.modalReturnFocusEl) {
            const activeEl = document.activeElement;
            state.modalReturnFocusEl =
                activeEl && activeEl !== document.body && !activeEl.closest('.modal-backdrop')
                    ? activeEl
                    : null;
        }
        lockPageForModal();
    } else if (prevModal !== modalEl) {
        const activeEl = document.activeElement;
        if (activeEl && prevModal.contains(activeEl) && typeof activeEl.blur === 'function') {
            activeEl.blur();
        }
        prevModal.hidden = true;
        resetModalElementStyles(prevModal);
    }

    state.activeModalEl = modalEl;
    modalEl.hidden = false;

    const panel = modalEl.querySelector('.modal-panel');
    if (panel) {
        panel.scrollTop = 0;
        panel.addEventListener('scroll', handleModalPanelScroll, { passive: true });
        observeActiveModalPanel(panel);
    }

    scheduleModalViewportSync(null);
    focusModalElement(modalEl, initialFocusEl);
}

function closeModalDialog(modalEl, { restoreFocus = true, keepLock = false } = {}) {
    if (!modalEl || modalEl.hidden) return;

    const activeEl = document.activeElement;
    if (activeEl && modalEl.contains(activeEl) && typeof activeEl.blur === 'function') {
        activeEl.blur();
    }

    modalEl.hidden = true;
    resetModalElementStyles(modalEl);

    if (state.activeModalEl === modalEl) {
        state.activeModalEl = null;

        if (!keepLock) {
            unlockPageFromModal();

            if (restoreFocus) {
                const returnEl = state.modalReturnFocusEl;
                state.modalReturnFocusEl = null;
                if (returnEl && returnEl.isConnected && !returnEl.disabled && !returnEl.closest('[hidden]')) {
                    window.requestAnimationFrame(() => {
                        returnEl.focus({ preventScroll: true });
                    });
                }
            }
        }
    }
}

function handleModalFocusTrap(event) {
    if (event.key !== 'Tab' || !state.activeModalEl || state.activeModalEl.hidden) return;

    const focusables = getModalFocusableElements(state.activeModalEl);
    if (focusables.length === 0) {
        event.preventDefault();
        return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = document.activeElement;

    if (!state.activeModalEl.contains(current)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
        return;
    }

    if (event.shiftKey && (current === first || current.classList.contains('modal-panel'))) {
        event.preventDefault();
        last.focus({ preventScroll: true });
    } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
    }
}

// Only dismiss when both pointerdown and click occur directly on the backdrop
function bindBackdropDismiss(backdropEl, onClose) {
    let startedOnBackdrop = false;
    backdropEl.addEventListener('pointerdown', (e) => {
        startedOnBackdrop = e.target === backdropEl;
    });
    backdropEl.addEventListener('click', (e) => {
        if (startedOnBackdrop && e.target === backdropEl) {
            onClose();
        }
        startedOnBackdrop = false;
    });
}

/* ===== ADMIN SESSION MANAGEMENT ===== */

function setPinVisibility(visible) {
    dom.adminPinInput.type = visible ? 'text' : 'password';
    dom.togglePinVisibilityBtn.setAttribute('aria-pressed', String(visible));
    dom.togglePinVisibilityBtn.setAttribute('aria-label', visible ? 'Hide PIN' : 'Show PIN');
    dom.togglePinVisibilityBtn.replaceChildren(createSvgIcon(visible ? 'eyeOff' : 'eye', 16));
}

function resetAdminIdleTimer() {
    if (!isAdminActive()) return;
    window.clearTimeout(state.adminIdleTimerId);
    state.adminIdleTimerId = window.setTimeout(() => {
        deactivateAdminMode('Admin Mode auto-lock sebab lama tiada aktiviti.');
    }, ADMIN_IDLE_TIMEOUT_MS);
}

function activateAdminMode(verifiedPinHash) {
    state.adminPinHash = verifiedPinHash;
    state.failedPinAttempts = 0;
    state.pinLockoutUntil = 0;

    dom.adminBanner.hidden = false;
    dom.adminToggleBtn.classList.add('is-admin-active');
    dom.adminToggleLabel.textContent = 'Admin Aktif';

    resetAdminIdleTimer();
    updateHeroDirectoryView();
    updateScheduleView();
    showToast('Admin Mode aktif.', 'success');
}

function deactivateAdminMode(toastMessage = 'Admin Mode telah dikunci.') {
    window.clearTimeout(state.adminIdleTimerId);
    state.adminIdleTimerId = null;
    state.adminPinHash = null;

    dom.adminBanner.hidden = true;
    dom.adminToggleBtn.classList.remove('is-admin-active');
    dom.adminToggleLabel.textContent = 'Admin';

    if (!dom.cancelModal.hidden) closeCancelModal();
    if (!dom.roomManagerModal.hidden) closeRoomManagerModal();
    if (!dom.qrModal.hidden) closeQrModal();

    updateHeroDirectoryView();
    updateScheduleView();
    if (toastMessage) {
        showToast(toastMessage, 'info');
    }
}

function openAdminModal() {
    if (!state.isConnected) {
        showToast('Perlu sambungan internet untuk buka Admin Mode.', 'error');
        return;
    }
    setPinVisibility(false);
    dom.adminPinInput.value = '';
    dom.adminPinInput.classList.remove('is-invalid');
    dom.adminPinError.textContent = '';
    openModalDialog(dom.adminModal, { initialFocusEl: dom.adminPinInput });
}

function closeAdminModal() {
    if (state.isVerifyingAdmin) return;
    setPinVisibility(false);
    dom.adminPinInput.value = '';
    dom.adminPinError.textContent = '';
    closeModalDialog(dom.adminModal);
}

async function handleAdminLoginSubmit(event) {
    event.preventDefault();
    if (state.isVerifyingAdmin) return;

    const now = Date.now();
    if (now < state.pinLockoutUntil) {
        const remainingSecs = Math.ceil((state.pinLockoutUntil - now) / 1000);
        dom.adminPinError.textContent = `Terlalu banyak cubaan salah. Cuba lagi dalam ${remainingSecs} saat.`;
        triggerShake(dom.adminPinInput);
        return;
    }

    const rawPin = dom.adminPinInput.value.trim();
    if (!rawPin) {
        dom.adminPinInput.classList.add('is-invalid');
        dom.adminPinError.textContent = 'Sila masukkan Admin PIN.';
        triggerShake(dom.adminPinInput);
        dom.adminPinInput.focus();
        return;
    }

    dom.adminPinInput.classList.remove('is-invalid');
    dom.adminPinError.textContent = '';

    state.isVerifyingAdmin = true;
    setButtonLoading(
        dom.confirmAdminBtn,
        dom.confirmAdminSpinner,
        dom.confirmAdminText,
        true,
        'Checking...',
        'Unlock Admin'
    );

    try {
        const verifiedHash = await verifyAdminPin(rawPin);
        state.isVerifyingAdmin = false;
        closeAdminModal();
        activateAdminMode(verifiedHash);
    } catch (err) {
        if (err instanceof BookingError && err.code === 'INVALID_PIN') {
            state.failedPinAttempts += 1;
            if (state.failedPinAttempts >= MAX_PIN_ATTEMPTS) {
                state.pinLockoutUntil = Date.now() + PIN_LOCKOUT_MS;
                state.failedPinAttempts = 0;
            }
        }

        const message = err instanceof BookingError ? err.message : 'Gagal verify Admin PIN.';
        dom.adminPinInput.classList.add('is-invalid');
        dom.adminPinError.textContent = message;
        triggerShake(dom.adminPinInput);
        dom.adminPinInput.select();
        showToast(message, 'error');
    } finally {
        state.isVerifyingAdmin = false;
        setButtonLoading(
            dom.confirmAdminBtn,
            dom.confirmAdminSpinner,
            dom.confirmAdminText,
            false,
            'Checking...',
            'Unlock Admin'
        );
    }
}

/* ===== ADMIN ROOM MANAGER MODAL ===== */

function setRoomDaysSelection(daysArray) {
    const daySet = new Set(daysArray);
    dom.dayToggleBtns.forEach((btn) => {
        const active = daySet.has(Number(btn.dataset.day));
        btn.classList.toggle('is-on', active);
        btn.setAttribute('aria-pressed', String(active));
    });
}

function getSelectedRoomDays() {
    const selected = [];
    dom.dayToggleBtns.forEach((btn) => {
        if (btn.classList.contains('is-on')) {
            selected.push(Number(btn.dataset.day));
        }
    });
    return selected.sort((a, b) => a - b);
}

function syncRoomEditorEndOptions(preferredEnd = null) {
    const startMins = timeToMinutes(dom.roomStartSelect.value);
    const currentEnd = preferredEnd || dom.roomEndSelect.value;
    let validCurrent = false;

    for (const option of dom.roomEndSelect.options) {
        const optionMins = timeToMinutes(option.value);
        const invalid = Number.isNaN(startMins) || optionMins < startMins + 60;
        option.disabled = invalid;
        option.hidden = invalid;
        if (!invalid && option.value === currentEnd) {
            validCurrent = true;
        }
    }

    if (validCurrent) {
        dom.roomEndSelect.value = currentEnd;
    } else if (!Number.isNaN(startMins)) {
        const fallbackMins = Math.min(startMins + 480, 1440);
        dom.roomEndSelect.value = minutesToTime(Math.max(startMins + 60, fallbackMins));
    }
}

function renderRoomOverridesView() {
    renderRoomDayOverridesEditor({
        containerEl: dom.roomDayOverridesList,
        countBadgeEl: dom.roomOverridesCount,
        allowedDays: getSelectedRoomDays(),
        defaultStartStr: dom.roomStartSelect.value || '08:00',
        defaultEndStr: dom.roomEndSelect.value || '19:00',
        draftOverrides: state.draftDaySchedules,
        onToggleDay: (dayKey, enabled) => {
            if (enabled) {
                state.draftDaySchedules[dayKey] = {
                    startTime: dom.roomStartSelect.value || '08:00',
                    endTime: dom.roomEndSelect.value || '19:00',
                };
            } else {
                delete state.draftDaySchedules[dayKey];
            }
            setFieldError('roomDayOverridesList', '');
            renderRoomOverridesView();
        },
        onChangeTime: (dayKey, startTime, endTime) => {
            state.draftDaySchedules[dayKey] = { startTime, endTime };
            setFieldError('roomDayOverridesList', '');
            renderRoomOverridesView();
        },
    });
}

function showRoomListView() {
    state.editingRoomId = '';
    dom.roomManagerTitle.textContent = 'Urus Bilik & Ruang';
    dom.roomManagerSub.textContent = 'Tambah bilik baru, ubah waktu operasi atau generate QR Code';
    dom.roomListView.hidden = false;
    dom.roomEditorForm.hidden = true;
    clearAllFieldErrors(ROOM_FORM_FIELD_IDS);

    renderAdminRoomList({
        containerEl: dom.adminRoomList,
        countEl: dom.roomCountSummary,
        rooms: state.rooms,
        onEditRoom: (room) => showRoomEditorView(room),
        onOpenQr: (roomId) => {
            openQrModal(roomId);
        },
    });

    const panel = dom.roomManagerModal.querySelector('.modal-panel');
    if (panel) panel.scrollTop = 0;
    if (!dom.roomManagerModal.hidden) requestModalLayout();
    if (!dom.roomManagerModal.hidden) {
        focusModalElement(dom.roomManagerModal, dom.addNewRoomBtn);
    }
}

function showRoomEditorView(room = null) {
    clearAllFieldErrors(ROOM_FORM_FIELD_IDS);
    const isEdit = Boolean(room);
    state.editingRoomId = isEdit ? room.id : '';

    dom.roomManagerTitle.textContent = isEdit ? `Edit Bilik · ${room.code}` : 'Tambah Bilik Baru';
    dom.roomManagerSub.textContent = isEdit
        ? 'Update waktu operasi, kapasiti atau status bilik'
        : 'Set maklumat ruang dan waktu booking dibenarkan';

    dom.editRoomId.value = state.editingRoomId;
    dom.roomNameInput.value = isEdit ? room.name : '';
    dom.roomCodeInput.value = isEdit ? room.code : '';
    dom.roomLocationInput.value = isEdit ? room.location || '' : '';
    dom.roomCapacityInput.value = isEdit ? String(room.capacity) : '10';
    dom.roomStartSelect.value = isEdit ? minutesToTime(room.startMins) : '08:00';
    syncRoomEditorEndOptions(isEdit ? minutesToTime(room.endMins) : '19:00');
    dom.roomMaxDurationSelect.value = isEdit ? String(room.maxDurationMins || 0) : '0';
    setRoomDaysSelection(isEdit ? room.allowedDays : DAY_PRESETS.all);

    state.draftDaySchedules = {};
    if (isEdit && room.daySchedules && typeof room.daySchedules === 'object') {
        for (const [dayKey, ov] of Object.entries(room.daySchedules)) {
            if (ov && Number.isInteger(ov.startMins) && Number.isInteger(ov.endMins)) {
                state.draftDaySchedules[dayKey] = {
                    startTime: minutesToTime(ov.startMins),
                    endTime: minutesToTime(ov.endMins),
                };
            }
        }
    }
    dom.roomOverridesDetails.open = Object.keys(state.draftDaySchedules).length > 0;
    renderRoomOverridesView();

    dom.roomActiveCheckbox.checked = isEdit ? room.active !== false : true;

    const visibleRooms = getVisibleRooms();
    const canArchive = isEdit && room.id !== DEFAULT_BMU_ROOM.id && visibleRooms.length > 1;
    dom.archiveRoomBtn.hidden = !canArchive;

    dom.roomListView.hidden = true;
    dom.roomEditorForm.hidden = false;

    const panel = dom.roomManagerModal.querySelector('.modal-panel');
    if (panel) panel.scrollTop = 0;
    if (!dom.roomManagerModal.hidden) requestModalLayout();
    focusModalElement(dom.roomManagerModal, dom.roomNameInput);
}

function openRoomManagerModal() {
    if (!isAdminActive()) return;
    resetAdminIdleTimer();
    showRoomListView();
    openModalDialog(dom.roomManagerModal, { initialFocusEl: dom.addNewRoomBtn });
}

function closeRoomManagerModal({ restoreFocus = true } = {}) {
    if (state.isSavingRoom) return;
    closeModalDialog(dom.roomManagerModal, { restoreFocus });
}

async function handleRoomEditorSubmit(event) {
    event.preventDefault();
    if (!isAdminActive() || state.isSavingRoom) return;

    clearAllFieldErrors(ROOM_FORM_FIELD_IDS);

    const check = validateRoomInput(
        {
            name: dom.roomNameInput.value,
            code: dom.roomCodeInput.value,
            location: dom.roomLocationInput.value,
            capacity: dom.roomCapacityInput.value,
            startTime: dom.roomStartSelect.value,
            endTime: dom.roomEndSelect.value,
            maxDurationMins: dom.roomMaxDurationSelect.value,
            allowedDays: getSelectedRoomDays(),
            daySchedules: state.draftDaySchedules,
            active: dom.roomActiveCheckbox.checked,
        },
        state.rooms,
        state.editingRoomId
    );

    if (!check.valid) {
        const invalidIds = Object.keys(check.errors);
        for (const id of invalidIds) {
            setFieldError(id, check.errors[id], { shake: true });
        }
        if (check.errors.roomDayOverridesList) dom.roomOverridesDetails.open = true;
        document.getElementById(invalidIds[0])?.focus();
        return;
    }

    state.isSavingRoom = true;
    setButtonLoading(dom.saveRoomBtn, dom.saveRoomSpinner, dom.saveRoomText, true, 'Saving...', 'Save Bilik');

    try {
        const isCreating = !state.editingRoomId;
        const savedId = await saveRoomAsAdmin(check.data, state.adminPinHash);
        resetAdminIdleTimer();

        state.isSavingRoom = false;
        showRoomListView();
        if (isCreating) {
            selectRoom(savedId, { syncUrl: true });
        }
        showToast(
            isCreating
                ? `Bilik "${check.data.name}" berjaya ditambah.`
                : `Tetapan "${check.data.name}" berjaya diupdate.`,
            'success'
        );
    } catch (err) {
        const message = err instanceof BookingError ? err.message : 'Gagal save bilik.';
        if (err instanceof BookingError && err.code === 'ADMIN_UNAUTHORIZED') {
            state.isSavingRoom = false;
            deactivateAdminMode('');
            showToast(message, 'error');
            return;
        }
        showToast(message, 'error');
    } finally {
        state.isSavingRoom = false;
        setButtonLoading(dom.saveRoomBtn, dom.saveRoomSpinner, dom.saveRoomText, false, 'Saving...', 'Save Bilik');
    }
}

async function handleArchiveRoom() {
    if (!isAdminActive() || state.isSavingRoom || !state.editingRoomId) return;
    const target = state.roomMap.get(state.editingRoomId);
    if (!target || target.id === DEFAULT_BMU_ROOM.id) return;

    const todayISO = getTodayISO();
    const upcomingCount = state.bookings.filter(
        (b) => b.roomId === target.id && b.tarikh >= todayISO
    ).length;

    const confirmMsg = upcomingCount > 0
        ? `Bilik "${target.name}" masih ada ${upcomingCount} booking akan datang. Confirm nak archive bilik ini? (Rekod booking sedia ada kekal disimpan).`
        : `Archive bilik "${target.name}"? Bilik ini akan disembunyikan daripada borang booking baru.`;

    if (!window.confirm(confirmMsg)) return;

    state.isSavingRoom = true;
    dom.archiveRoomBtn.disabled = true;

    try {
        await archiveRoomAsAdmin(target, state.adminPinHash);
        resetAdminIdleTimer();
        state.isSavingRoom = false;
        showRoomListView();
        showToast(`Bilik "${target.name}" telah diarchive.`, 'info');
    } catch (err) {
        const message = err instanceof BookingError ? err.message : 'Gagal archive bilik.';
        if (err instanceof BookingError && err.code === 'ADMIN_UNAUTHORIZED') {
            state.isSavingRoom = false;
            deactivateAdminMode('');
        }
        showToast(message, 'error');
    } finally {
        state.isSavingRoom = false;
        dom.archiveRoomBtn.disabled = false;
    }
}

/* ===== ADMIN QR STUDIO MODAL ===== */

async function renderQrPreviewForRoom(roomId) {
    const room = state.roomMap.get(roomId) || getSelectedRoom();
    const targetUrl = buildRoomBookingUrl(room.id);

    dom.qrPreviewCode.textContent = room.code;
    dom.qrPreviewName.textContent = room.name;
    dom.qrPreviewMeta.textContent = formatRoomScheduleSummary(room);
    dom.qrUrlOutput.value = targetUrl;
    dom.qrLocalhostNotice.hidden = !isLocalhostUrl(targetUrl);

    const reqSeq = ++state.qrRenderSeq;
    dom.qrSvgMount.replaceChildren();
    const placeholder = document.createElement('div');
    placeholder.className = 'skeleton qr-skeleton';
    dom.qrSvgMount.appendChild(placeholder);

    try {
        const svgEl = await createQrSvgElement(targetUrl, { size: 196 });
        if (reqSeq !== state.qrRenderSeq) return;
        dom.qrSvgMount.replaceChildren(svgEl);
    } catch (err) {
        if (reqSeq !== state.qrRenderSeq) return;
        dom.qrSvgMount.textContent = err.message;
        showToast(err.message, 'error');
    }
}

function openQrModal(preferredRoomId = null) {
    if (!isAdminActive()) return;
    resetAdminIdleTimer();

    const visibleRooms = getVisibleRooms();
    dom.qrRoomSelect.replaceChildren();
    for (const room of visibleRooms) {
        const opt = document.createElement('option');
        opt.value = room.id;
        opt.textContent = `${room.name} (${room.code})`;
        dom.qrRoomSelect.appendChild(opt);
    }

    const targetId =
        preferredRoomId && visibleRooms.some((r) => r.id === preferredRoomId)
            ? preferredRoomId
            : state.selectedRoomId;

    dom.qrRoomSelect.value = targetId;
    openModalDialog(dom.qrModal, { initialFocusEl: dom.qrRoomSelect });
    renderQrPreviewForRoom(targetId);
}

function closeQrModal() {
    closeModalDialog(dom.qrModal);
}

/* ===== CANCELLATION MODAL ===== */

function openCancelModal(booking) {
    state.pendingCancel = booking;
    renderCancelSummary(dom.cancelTargetSummary, booking, state.roomMap);

    const adminMode = isAdminActive();
    dom.userVerifyGroup.hidden = adminMode;
    dom.adminCancelGroup.hidden = !adminMode;

    dom.verifyEmailInput.value = '';
    dom.verifyEmailInput.classList.remove('is-invalid');
    dom.verifyEmailError.textContent = '';

    dom.adminReasonInput.value = '';
    dom.adminReasonInput.classList.remove('is-invalid');
    dom.adminReasonError.textContent = '';

    openModalDialog(dom.cancelModal, {
        initialFocusEl: adminMode ? dom.adminReasonInput : dom.verifyEmailInput,
    });
}

function closeCancelModal() {
    if (state.isCancelling) return;
    state.pendingCancel = null;
    dom.verifyEmailInput.value = '';
    dom.verifyEmailError.textContent = '';
    dom.adminReasonInput.value = '';
    dom.adminReasonError.textContent = '';
    closeModalDialog(dom.cancelModal);
}

async function handleCancelSubmit(event) {
    event.preventDefault();
    if (!state.pendingCancel || state.isCancelling) return;

    const adminMode = isAdminActive();
    let verifiedEmail = '';

    if (!adminMode) {
        const emailCheck = validateEmail(dom.verifyEmailInput.value);
        if (!emailCheck.valid) {
            dom.verifyEmailInput.classList.add('is-invalid');
            dom.verifyEmailError.textContent = emailCheck.message;
            triggerShake(dom.verifyEmailInput);
            dom.verifyEmailInput.focus();
            return;
        }
        verifiedEmail = emailCheck.value;
        dom.verifyEmailInput.classList.remove('is-invalid');
        dom.verifyEmailError.textContent = '';
    }

    state.isCancelling = true;
    setButtonLoading(
        dom.confirmCancelBtn,
        dom.confirmCancelSpinner,
        dom.confirmCancelText,
        true,
        'Confirming...',
        'Sahkan Batal'
    );

    try {
        if (adminMode) {
            await cancelBookingAsAdmin(
                state.pendingCancel.id,
                state.adminPinHash,
                dom.adminReasonInput.value
            );
            resetAdminIdleTimer();
        } else {
            await cancelBookingAsUser(state.pendingCancel.id, verifiedEmail);
        }

        state.isCancelling = false;
        closeCancelModal();
        showToast('Booking berjaya dibatalkan & slot dibuka semula.', 'success');
    } catch (err) {
        const message = err instanceof BookingError ? err.message : 'Gagal batalkan booking.';

        if (err instanceof BookingError && err.code === 'ADMIN_UNAUTHORIZED') {
            state.isCancelling = false;
            deactivateAdminMode('');
            showToast(message, 'error');
            return;
        }

        if (adminMode) {
            dom.adminReasonError.textContent = message;
        } else {
            dom.verifyEmailInput.classList.add('is-invalid');
            dom.verifyEmailError.textContent = message;
            triggerShake(dom.verifyEmailInput);
        }
        showToast(message, 'error');
    } finally {
        state.isCancelling = false;
        setButtonLoading(
            dom.confirmCancelBtn,
            dom.confirmCancelSpinner,
            dom.confirmCancelText,
            false,
            'Confirming...',
            'Sahkan Batal'
        );
    }
}

/* ===== BOOKING SUBMISSION ===== */

async function handleBookingSubmit(event) {
    event.preventDefault();
    if (state.isSubmitting) return;

    clearAllFieldErrors(FORM_FIELD_IDS);
    const room = getSelectedRoom();

    const check = validateBookingInput(
        {
            namaPemohon: dom.nama.value,
            emelPemohon: dom.emel.value,
            jabatan: dom.jabatan.value,
            tujuan: dom.tujuan.value,
            tarikhTempahan: dom.tarikh.value,
            masaMula: dom.masaMula.value,
            masaTamat: dom.masaTamat.value,
        },
        room
    );

    if (!check.valid) {
        const invalidIds = Object.keys(check.errors);
        for (const fieldId of invalidIds) {
            setFieldError(fieldId, check.errors[fieldId], { shake: true });
        }
        document.getElementById(invalidIds[0])?.focus();
        return;
    }

    if (state.closedReason || state.hasClash) {
        triggerShake(dom.bookingPreview);
        showToast('Slot ini tidak tersedia. Sila pilih tarikh atau masa lain.', 'error');
        return;
    }

    const idleLabel = getIdleSubmitLabel();
    state.isSubmitting = true;
    setButtonLoading(dom.submitBtn, dom.submitSpinner, dom.submitBtnText, true, 'Saving...', idleLabel);

    try {
        const createdId = await createBooking(check.data);

        dom.nama.value = '';
        dom.emel.value = '';
        dom.jabatan.value = '';
        dom.tujuan.value = '';
        clearAllFieldValidStates(TEXT_FIELD_IDS);
        updateTujuanCounter();

        if (state.searchQuery) {
            dom.searchInput.value = '';
            state.searchQuery = '';
            dom.clearSearchBtn.hidden = true;
        }
        if (state.filter === 'today' && check.data.tarikh !== getTodayISO()) {
            setActiveFilter('upcoming');
        }

        state.recentlyCreatedId = createdId;

        // On mobile, switch to the schedule tab so user immediately sees their confirmed card
        if (window.matchMedia('(max-width: 960px)').matches) {
            setMobileView('schedule');
        }

        updateScheduleView({ scrollToHighlighted: true });
        window.setTimeout(() => {
            if (state.recentlyCreatedId === createdId) {
                state.recentlyCreatedId = null;
            }
        }, 2600);

        showToast(`Booking ${room.code} berjaya disahkan!`, 'success');
    } catch (err) {
        const message = err instanceof BookingError
            ? err.message
            : 'Ada masalah semasa save booking. Sila cuba lagi.';
        showToast(message, 'error');
    } finally {
        state.isSubmitting = false;
        setButtonLoading(dom.submitBtn, dom.submitSpinner, dom.submitBtnText, false, 'Saving...', getIdleSubmitLabel());
        updateAvailabilityAndClash();
    }
}

/* ===== CLOCK ROLLOVER, LIVE FIELD FEEDBACK & EVENT BINDINGS ===== */

function refreshClockGuards() {
    const todayISO = getTodayISO();
    const room = getSelectedRoom();
    dom.tarikh.min = todayISO;
    dom.tarikh.max = getMaxBookingDateISO();

    if (todayISO !== state.lastKnownToday) {
        state.lastKnownToday = todayISO;
        if (dom.tarikh.value < todayISO) {
            dom.tarikh.value = getDefaultBookingDateISO(room);
        }
    }

    updateHeroDirectoryView();
    updateRoomStatusView();
    updateAvailabilityAndClash();
    updateScheduleView();
}

function bindLiveFieldFeedback(fieldEl, { uppercaseOnBlur = false } = {}) {
    fieldEl.addEventListener('input', () => {
        setFieldError(fieldEl.id, '');
        if (fieldEl.id === 'tujuan') updateTujuanCounter();

        const result = validateSingleField(fieldEl.id, fieldEl.value);
        setFieldValid(fieldEl.id, result.valid);
    });

    fieldEl.addEventListener('blur', () => {
        if (uppercaseOnBlur && fieldEl.value.trim()) {
            fieldEl.value = normalizeUpperText(fieldEl.value);
            if (fieldEl.id === 'tujuan') updateTujuanCounter();
        }
        if (!fieldEl.value.trim()) {
            setFieldValid(fieldEl.id, false);
            return;
        }
        const result = validateSingleField(fieldEl.id, fieldEl.value);
        if (!result.valid) {
            setFieldError(fieldEl.id, result.message);
        } else {
            setFieldError(fieldEl.id, '');
            setFieldValid(fieldEl.id, true);
        }
    });
}

function bindEvents() {
    bindLiveFieldFeedback(dom.nama, { uppercaseOnBlur: true });
    bindLiveFieldFeedback(dom.jabatan, { uppercaseOnBlur: true });
    bindLiveFieldFeedback(dom.tujuan, { uppercaseOnBlur: true });
    bindLiveFieldFeedback(dom.emel, { uppercaseOnBlur: false });

    dom.mobileTabBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            setMobileView(btn.dataset.mobileView);
        });
    });

    dom.tarikh.addEventListener('change', () => {
        setFieldError('tarikhTempahan', '');
        updateAvailabilityAndClash();
    });

    dom.quickDateBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            const target = btn.dataset.quickDate;
            dom.tarikh.value = target === 'today' ? getTodayISO() : getTomorrowISO();
            setFieldError('tarikhTempahan', '');
            updateAvailabilityAndClash();
        });
    });

    dom.masaMula.addEventListener('change', () => {
        setFieldError('masaMula', '');
        syncEndTimeOptions(dom.masaMula, dom.masaTamat, getSelectedRoom(), null, dom.tarikh.value);
        updateAvailabilityAndClash();
    });

    dom.masaTamat.addEventListener('change', () => {
        setFieldError('masaTamat', '');
        updateAvailabilityAndClash();
    });

    dom.durationBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            const room = getSelectedRoom();
            const { endMins: roomEnd } = getRoomDayWindow(room, dom.tarikh.value);
            const durationMins = Number(btn.dataset.duration);
            const startMins = timeToMinutes(dom.masaMula.value);
            if (Number.isNaN(startMins)) return;
            const targetEnd = Math.min(startMins + durationMins, roomEnd);
            syncEndTimeOptions(dom.masaMula, dom.masaTamat, room, minutesToTime(targetEnd), dom.tarikh.value);
            setFieldError('masaTamat', '');
            updateAvailabilityAndClash();
        });
    });

    dom.form.addEventListener('submit', handleBookingSubmit);

    dom.filterButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            setActiveFilter(btn.dataset.filter);
            updateScheduleView();
        });
    });

    dom.roomScopeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            setRoomScope(btn.dataset.roomScope);
            updateScheduleView();
        });
    });

    dom.searchInput.addEventListener('input', () => {
        state.searchQuery = dom.searchInput.value;
        dom.clearSearchBtn.hidden = !state.searchQuery;
        updateScheduleView();
    });

    dom.clearSearchBtn.addEventListener('click', () => {
        dom.searchInput.value = '';
        state.searchQuery = '';
        dom.clearSearchBtn.hidden = true;
        dom.searchInput.focus();
        updateScheduleView();
    });

    // Admin topbar & banner controls
    dom.adminToggleBtn.addEventListener('click', () => {
        if (isAdminActive()) {
            deactivateAdminMode();
        } else {
            openAdminModal();
        }
    });

    dom.manageRoomsBtn.addEventListener('click', openRoomManagerModal);
    dom.openQrBtn.addEventListener('click', () => openQrModal(state.selectedRoomId));
    dom.adminLogoutBtn.addEventListener('click', () => deactivateAdminMode());

    dom.exportCsvBtn.addEventListener('click', () => {
        if (!isAdminActive()) return;
        resetAdminIdleTimer();
        const visible = getFilteredBookings();
        if (visible.length === 0) {
            showToast('Tiada rekod booking untuk diexport.', 'info');
            return;
        }
        exportBookingsToCsv(visible);
        showToast(`${visible.length} rekod berjaya diexport ke CSV.`, 'success');
    });

    // Admin PIN modal
    dom.togglePinVisibilityBtn.addEventListener('click', () => {
        setPinVisibility(dom.adminPinInput.type === 'password');
        dom.adminPinInput.focus({ preventScroll: true });
    });

    dom.closeAdminModalBtn.addEventListener('click', closeAdminModal);
    dom.abortAdminBtn.addEventListener('click', closeAdminModal);
    bindBackdropDismiss(dom.adminModal, closeAdminModal);
    dom.adminLoginForm.addEventListener('submit', handleAdminLoginSubmit);

    // Room Manager modal
    dom.closeRoomManagerBtn.addEventListener('click', closeRoomManagerModal);
    bindBackdropDismiss(dom.roomManagerModal, closeRoomManagerModal);
    dom.addNewRoomBtn.addEventListener('click', () => showRoomEditorView(null));
    dom.cancelRoomEditBtn.addEventListener('click', showRoomListView);
    dom.roomEditorForm.addEventListener('submit', handleRoomEditorSubmit);
    dom.archiveRoomBtn.addEventListener('click', handleArchiveRoom);

    dom.roomStartSelect.addEventListener('change', () => {
        setFieldError('roomStartSelect', '');
        syncRoomEditorEndOptions();
        renderRoomOverridesView();
    });

    dom.roomEndSelect.addEventListener('change', () => {
        setFieldError('roomEndSelect', '');
        renderRoomOverridesView();
    });

    dom.dayToggleBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            const next = !btn.classList.contains('is-on');
            btn.classList.toggle('is-on', next);
            btn.setAttribute('aria-pressed', String(next));
            setFieldError('roomDaysPicker', '');
            renderRoomOverridesView();
        });
    });

    dom.dayPresetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            const preset = DAY_PRESETS[btn.dataset.dayPreset];
            if (preset) {
                setRoomDaysSelection(preset);
                setFieldError('roomDaysPicker', '');
                renderRoomOverridesView();
            }
        });
    });

    // QR Studio modal
    dom.closeQrModalBtn.addEventListener('click', closeQrModal);
    bindBackdropDismiss(dom.qrModal, closeQrModal);

    dom.qrRoomSelect.addEventListener('change', () => {
        renderQrPreviewForRoom(dom.qrRoomSelect.value);
    });

    dom.copyQrUrlBtn.addEventListener('click', async () => {
        const url = dom.qrUrlOutput.value;
        if (!url) return;
        try {
            await navigator.clipboard.writeText(url);
            showToast('Link booking berjaya dicopy.', 'success');
        } catch {
            dom.qrUrlOutput.select();
            showToast('Sila copy link secara manual.', 'info');
        }
    });

    dom.downloadQrPngBtn.addEventListener('click', async () => {
        const room = state.roomMap.get(dom.qrRoomSelect.value) || getSelectedRoom();
        const url = dom.qrUrlOutput.value;
        dom.downloadQrPngBtn.disabled = true;
        try {
            await downloadQrPosterPng(room, url);
            resetAdminIdleTimer();
            showToast(`Poster PNG untuk ${room.code} berjaya didownload.`, 'success');
        } catch (err) {
            showToast(err.message || 'Gagal generate poster PNG.', 'error');
        } finally {
            dom.downloadQrPngBtn.disabled = false;
        }
    });

    dom.downloadQrSvgBtn.addEventListener('click', async () => {
        const room = state.roomMap.get(dom.qrRoomSelect.value) || getSelectedRoom();
        const url = dom.qrUrlOutput.value;
        dom.downloadQrSvgBtn.disabled = true;
        try {
            await downloadQrSvg(room, url);
            resetAdminIdleTimer();
            showToast(`QR SVG untuk ${room.code} berjaya didownload.`, 'success');
        } catch (err) {
            showToast(err.message || 'Gagal generate fail SVG.', 'error');
        } finally {
            dom.downloadQrSvgBtn.disabled = false;
        }
    });

    // Cancel modal
    dom.closeModalBtn.addEventListener('click', closeCancelModal);
    dom.abortCancelBtn.addEventListener('click', closeCancelModal);
    bindBackdropDismiss(dom.cancelModal, closeCancelModal);
    dom.cancelForm.addEventListener('submit', handleCancelSubmit);

    // Global keyboard & idle tracking
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
            handleModalFocusTrap(e);
        } else if (e.key === 'Escape') {
            if (!dom.qrModal.hidden) closeQrModal();
            else if (!dom.roomManagerModal.hidden) closeRoomManagerModal();
            else if (!dom.adminModal.hidden) closeAdminModal();
            else if (!dom.cancelModal.hidden) closeCancelModal();
        }
        if (isAdminActive()) resetAdminIdleTimer();
    });

    document.addEventListener('click', () => {
        if (isAdminActive()) resetAdminIdleTimer();
    });

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refreshClockGuards();
    });
    window.setInterval(refreshClockGuards, CLOCK_REFRESH_MS);

    window.addEventListener('offline', () => {
        state.isConnected = false;
        setConnectionStatus('error', 'Offline');
        dom.submitBtn.disabled = true;
    });

    window.addEventListener('online', () => {
        if (state.hasInitialLoad && !state.hasListenerError) {
            state.isConnected = true;
            setConnectionStatus('online', 'Live Sync');
            updateAvailabilityAndClash();
        } else {
            setConnectionStatus('connecting', 'Reconnecting...');
        }
    });
}

function handleRoomsSnapshot(rooms) {
    state.rooms = rooms;
    state.roomMap = new Map(rooms.map((r) => [r.id, r]));
    state.hasRoomsLoaded = true;

    // Apply ?room=<id> deep-link once rooms arrive from Firestore
    if (state.pendingUrlRoomId) {
        const requested = state.roomMap.get(state.pendingUrlRoomId);
        state.pendingUrlRoomId = null;

        if (requested && !requested.archived) {
            state.selectedRoomId = requested.id;
            if (!requested.active) {
                showToast(`${requested.name} ditutup sementara untuk booking.`, 'info');
            }
        } else {
            const fallback = getVisibleRooms()[0] || DEFAULT_BMU_ROOM;
            state.selectedRoomId = fallback.id;
            updateUrlRoomParam(fallback.id);
            showToast('Link bilik tidak lagi aktif. Ditukar ke bilik utama.', 'info');
        }
    } else {
        const current = state.roomMap.get(state.selectedRoomId);
        if (!current || current.archived) {
            const fallback = getVisibleRooms()[0] || DEFAULT_BMU_ROOM;
            state.selectedRoomId = fallback.id;
            updateUrlRoomParam(fallback.id);
        }
    }

    const activeRoom = getSelectedRoom();
    const activeEnd = getRoomDayWindow(activeRoom, dom.tarikh.value).endMins;
    if (getMinimumStartMinsForDate(dom.tarikh.value, activeRoom) >= activeEnd) {
        dom.tarikh.value = getDefaultBookingDateISO(activeRoom);
    }
    populateTimeSelects(dom.masaMula, dom.masaTamat, activeRoom, dom.tarikh.value);

    updateRoomHeadings();
    updateHeroDirectoryView();
    updateRoomStatusView();
    updateAvailabilityAndClash();
    updateScheduleView();

    if (!dom.roomManagerModal.hidden && !dom.roomListView.hidden) {
        renderAdminRoomList({
            containerEl: dom.adminRoomList,
            countEl: dom.roomCountSummary,
            rooms: state.rooms,
            onEditRoom: (room) => showRoomEditorView(room),
            onOpenQr: (roomId) => {
                openQrModal(roomId);
            },
        });
    }

    if (state.shouldAutoScrollFromQr) {
        if (state.hasInitialLoad) {
            maybeAutoScrollFromQr();
        } else if (!state.qrScrollFallbackTimerId) {
            state.qrScrollFallbackTimerId = window.setTimeout(maybeAutoScrollFromQr, 1200);
        }
    }
}

function bootstrap() {
    sanitizeUrlParams();

    const initialRoom = getSelectedRoom();
    const todayISO = getTodayISO();
    dom.tarikh.min = todayISO;
    dom.tarikh.max = getMaxBookingDateISO();
    dom.tarikh.value = getDefaultBookingDateISO(initialRoom);

    populateTimeSelects(dom.masaMula, dom.masaTamat, initialRoom, dom.tarikh.value);
    populateRoomEditorTimeSelects(dom.roomStartSelect, dom.roomEndSelect);
    updateTujuanCounter();
    updateRoomHeadings();
    bindEvents();

    // Render initial shimmer skeletons before Firestore returns the first snapshot
    updateHeroDirectoryView();
    updateRoomStatusView();
    updateAvailabilityAndClash();
    updateScheduleView();

    try {
        subscribeRooms(handleRoomsSnapshot, (err) => {
            console.error('Firestore rooms listener error:', err);
            showToast('Gagal load senarai bilik. Menggunakan bilik utama.', 'error');
        });

        subscribeActiveBookings(
            (records) => {
                state.bookings = records;
                state.hasInitialLoad = true;
                state.hasListenerError = false;
                state.isConnected = navigator.onLine !== false;

                setConnectionStatus(
                    state.isConnected ? 'online' : 'error',
                    state.isConnected ? 'Live Sync' : 'Offline'
                );

                if (!dom.cancelModal.hidden && state.pendingCancel && !state.isCancelling) {
                    const stillExists = records.some((r) => r.id === state.pendingCancel.id);
                    if (!stillExists) {
                        closeCancelModal();
                        showToast('Booking ini baru saja dibatalkan oleh orang lain.', 'info');
                    }
                }

                updateHeroDirectoryView();
                updateRoomStatusView();
                updateScheduleView({ scrollToHighlighted: Boolean(state.recentlyCreatedId) });
                updateAvailabilityAndClash();
                maybeAutoScrollFromQr();
            },
            (err) => {
                state.isConnected = false;
                state.hasListenerError = true;
                setConnectionStatus('error', 'Connection Terputus');
                dom.submitBtn.disabled = true;
                console.error('Firestore listener error:', err);
                showToast('Gagal connect ke database. Sila check internet anda.', 'error');
            }
        );
    } catch (err) {
        state.isConnected = false;
        state.hasListenerError = true;
        setConnectionStatus('error', 'Belum Config');
        dom.submitBtn.disabled = true;
        showToast(err.message, 'error');
    }
}

bootstrap();