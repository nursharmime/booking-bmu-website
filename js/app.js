// Main application controller for BMU Meeting Room Booking System
import {
  BookingError,
  cancelBookingAsAdmin,
  cancelBookingAsUser,
  createBooking,
  subscribeActiveBookings,
  verifyAdminPin,
} from './services/booking-service.js';
import { exportBookingsToCsv } from './utils/export.js';
import { createSvgIcon } from './utils/icons.js';
import {
  OPERATING_END_MINS,
  SLOT_STEP_MINS,
  formatDateMY,
  getDefaultBookingDateISO,
  getMaxBookingDateISO,
  getMinimumStartMinsForDate,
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
  validateSingleField,
} from './utils/validator.js';
import {
  populateTimeSelects,
  renderBookingList,
  renderBookingListSkeleton,
  renderBookingPreview,
  renderCancelSummary,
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
  'namaPemohon',
  'emelPemohon',
  'jabatan',
  'tujuan',
  'tarikhTempahan',
  'masaMula',
  'masaTamat',
];

const TEXT_FIELD_IDS = ['namaPemohon', 'emelPemohon', 'jabatan', 'tujuan'];
const ADMIN_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
const MAX_PIN_ATTEMPTS = 3;
const PIN_LOCKOUT_MS = 30 * 1000; // 30 seconds
const CLOCK_REFRESH_MS = 60 * 1000; // 1 minute

const state = {
  bookings: [],
  hasInitialLoad: false,
  hasListenerError: false,
  lastKnownToday: getTodayISO(),
  filter: 'upcoming',
  searchQuery: '',
  pendingCancel: null,
  recentlyCreatedId: null,
  hasClash: false,
  dayClosed: false,
  isConnected: false,
  isSubmitting: false,
  isCancelling: false,
  isVerifyingAdmin: false,
  // Admin PIN hash lives strictly in JS memory (never persisted to storage)
  adminPinHash: null,
  adminIdleTimerId: null,
  failedPinAttempts: 0,
  pinLockoutUntil: 0,
};

const dom = {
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
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  bookingList: document.getElementById('bookingList'),
  // Admin controls
  adminToggleBtn: document.getElementById('adminToggleBtn'),
  adminToggleLabel: document.getElementById('adminToggleLabel'),
  adminBanner: document.getElementById('adminBanner'),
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
};

function isAdminActive() {
  return Boolean(state.adminPinHash);
}

function getBookingsByDate(isoDate) {
  return state.bookings.filter((b) => b.tarikh === isoDate);
}

function getFilteredBookings() {
  const todayISO = getTodayISO();
  const query = state.searchQuery.trim().toLowerCase();

  return state.bookings.filter((item) => {
    if (state.filter === 'today' && item.tarikh !== todayISO) return false;
    if (state.filter === 'upcoming' && item.tarikh < todayISO) return false;

    if (!query) return true;

    const formattedDate = formatDateMY(item.tarikh);
    return (
      item.nama.toLowerCase().includes(query) ||
      item.jabatan.toLowerCase().includes(query) ||
      item.tujuan.toLowerCase().includes(query) ||
      formattedDate.includes(query) ||
      item.tarikh.includes(query)
    );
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

function updateTujuanCounter() {
  const len = dom.tujuan.value.length;
  dom.tujuanCounter.textContent = `${len}/160`;
  dom.tujuanCounter.classList.toggle('is-near-limit', len >= 140);
}

function updateQuickDatePills() {
  const todayISO = getTodayISO();
  const tomorrowISO = getTomorrowISO();
  const todayClosed = getMinimumStartMinsForDate(todayISO) >= OPERATING_END_MINS;

  dom.quickDateBtns.forEach((btn) => {
    const target = btn.dataset.quickDate;
    if (target === 'today') {
      btn.disabled = todayClosed;
      btn.classList.toggle('is-active', dom.tarikh.value === todayISO);
    } else if (target === 'tomorrow') {
      btn.disabled = false;
      btn.classList.toggle('is-active', dom.tarikh.value === tomorrowISO);
    }
  });
}

function updateDurationPills() {
  const startMins = timeToMinutes(dom.masaMula.value);
  const endMins = timeToMinutes(dom.masaTamat.value);
  const currentDuration = !Number.isNaN(startMins) && !Number.isNaN(endMins)
    ? endMins - startMins
    : 0;

  dom.durationBtns.forEach((btn) => {
    const mins = Number(btn.dataset.duration);
    const impossible = state.dayClosed || Number.isNaN(startMins) || startMins + mins > OPERATING_END_MINS;
    btn.disabled = impossible;
    btn.classList.toggle('is-active', !impossible && currentDuration === mins);
  });
}

function updateRoomStatusView() {
  renderRoomStatus({
    indicatorEl: dom.roomStatusIndicator,
    primaryEl: dom.roomStatusPrimary,
    secondaryEl: dom.roomStatusSecondary,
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
  dom.totalCountBadge.textContent = String(visible.length);

  const hasFilterOrSearch =
    Boolean(state.searchQuery.trim()) ||
    (state.filter !== 'all' && state.bookings.length > 0);

  const highlightedCard = renderBookingList(dom.bookingList, visible, {
    onCancelRequest: openCancelModal,
    isAdminMode: isAdminActive(),
    recentlyCreatedId: state.recentlyCreatedId,
    hasActiveFilterOrSearch: hasFilterOrSearch,
    onResetView: () => {
      dom.searchInput.value = '';
      state.searchQuery = '';
      dom.clearSearchBtn.hidden = true;
      setActiveFilter('all');
      updateScheduleView();
    },
  });

  if (scrollToHighlighted && highlightedCard) {
    highlightedCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

// Handles clicking a free 30-minute block on the visual slot grid
function handleSlotPick(slotStartMins) {
  const selectedDate = dom.tarikh.value;
  const currentStart = timeToMinutes(dom.masaMula.value);
  const currentEnd = timeToMinutes(dom.masaTamat.value);
  const preferredDuration =
    !Number.isNaN(currentStart) && !Number.isNaN(currentEnd) && currentEnd > currentStart
      ? currentEnd - currentStart
      : 60;

  // Cap end time cleanly before the next existing booking on that day
  const dayBookings = getBookingsByDate(selectedDate);
  const nextBooking = dayBookings.find((b) => b.startMins > slotStartMins);
  const ceilingMins = nextBooking
    ? Math.min(nextBooking.startMins, OPERATING_END_MINS)
    : OPERATING_END_MINS;

  const targetEnd = Math.min(slotStartMins + preferredDuration, ceilingMins);
  const safeEnd = Math.max(slotStartMins + SLOT_STEP_MINS, targetEnd);

  dom.masaMula.value = minutesToTime(slotStartMins);
  syncEndTimeOptions(dom.masaMula, dom.masaTamat, minutesToTime(safeEnd));
  setFieldError('masaMula', '');
  setFieldError('masaTamat', '');
  updateAvailabilityAndClash();
}

function updateAvailabilityAndClash() {
  const selectedDate = dom.tarikh.value;
  updateQuickDatePills();

  const hasBookableSlots = syncTimeSelectsForDate(dom.masaMula, dom.masaTamat, selectedDate);
  state.dayClosed = !hasBookableSlots;
  updateDurationPills();

  if (!state.hasInitialLoad) {
    renderSlotTimelineSkeleton(
      dom.slotTimelineGrid,
      dom.slotTimelineDateLabel,
      dom.slotTimelineSummary,
      selectedDate
    );
    dom.submitBtn.disabled = true;
    return;
  }

  const startMins = timeToMinutes(dom.masaMula.value);
  const endMins = timeToMinutes(dom.masaTamat.value);
  const dayBookings = getBookingsByDate(selectedDate);

  renderSlotTimeline({
    gridEl: dom.slotTimelineGrid,
    dateLabelEl: dom.slotTimelineDateLabel,
    summaryEl: dom.slotTimelineSummary,
    selectedDate,
    bookingsOnDate: dayBookings,
    selectedStartMins: startMins,
    selectedEndMins: endMins,
    dayClosed: state.dayClosed,
    onSlotPick: handleSlotPick,
  });

  if (state.dayClosed) {
    state.hasClash = false;
    renderBookingPreview({
      stripEl: dom.bookingPreview,
      iconEl: dom.bookingPreviewIcon,
      textEl: dom.bookingPreviewText,
      stateType: 'closed',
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
      selectedDate,
      startStr: dom.masaMula.value,
      endStr: dom.masaTamat.value,
      durationMins: endMins - startMins,
      conflictBooking: conflicting,
    });
  }

  if (!state.isSubmitting) {
    dom.submitBtn.disabled = state.dayClosed || state.hasClash || !state.isConnected;
  }
}

/* ===== ADMIN SESSION MANAGEMENT ===== */

function setPinVisibility(visible) {
  dom.adminPinInput.type = visible ? 'text' : 'password';
  dom.togglePinVisibilityBtn.setAttribute('aria-pressed', String(visible));
  dom.togglePinVisibilityBtn.setAttribute('aria-label', visible ? 'Sembunyikan PIN' : 'Papar PIN');
  dom.togglePinVisibilityBtn.replaceChildren(createSvgIcon(visible ? 'eyeOff' : 'eye', 16));
}

function resetAdminIdleTimer() {
  if (!isAdminActive()) return;
  window.clearTimeout(state.adminIdleTimerId);
  state.adminIdleTimerId = window.setTimeout(() => {
    deactivateAdminMode('Sesi pentadbir dikunci secara automatik selepas tiada aktiviti.');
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
  updateScheduleView();
  showToast('Mod Pentadbir diaktifkan.', 'success');
}

function deactivateAdminMode(toastMessage = 'Sesi pentadbir telah dikunci.') {
  window.clearTimeout(state.adminIdleTimerId);
  state.adminIdleTimerId = null;
  state.adminPinHash = null;

  dom.adminBanner.hidden = true;
  dom.adminToggleBtn.classList.remove('is-admin-active');
  dom.adminToggleLabel.textContent = 'Admin';

  if (!dom.cancelModal.hidden) {
    closeCancelModal();
  }

  updateScheduleView();
  if (toastMessage) {
    showToast(toastMessage, 'info');
  }
}

function openAdminModal() {
  if (!state.isConnected) {
    showToast('Sambungan pangkalan data diperlukan untuk akses pentadbir.', 'error');
    return;
  }
  setPinVisibility(false);
  dom.adminPinInput.value = '';
  dom.adminPinInput.classList.remove('is-invalid');
  dom.adminPinError.textContent = '';
  dom.adminModal.hidden = false;
  dom.adminPinInput.focus();
}

function closeAdminModal() {
  if (state.isVerifyingAdmin) return;
  setPinVisibility(false);
  dom.adminModal.hidden = true;
  dom.adminPinInput.value = '';
  dom.adminPinError.textContent = '';
}

async function handleAdminLoginSubmit(event) {
  event.preventDefault();
  if (state.isVerifyingAdmin) return;

  const now = Date.now();
  if (now < state.pinLockoutUntil) {
    const remainingSecs = Math.ceil((state.pinLockoutUntil - now) / 1000);
    dom.adminPinError.textContent = `Terlalu banyak cubaan gagal. Cuba semula dalam ${remainingSecs} saat.`;
    triggerShake(dom.adminPinInput);
    return;
  }

  const rawPin = dom.adminPinInput.value.trim();
  if (!rawPin) {
    dom.adminPinInput.classList.add('is-invalid');
    dom.adminPinError.textContent = 'Masukkan PIN pentadbir.';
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
    'Mengesahkan...',
    'Buka Mod Pentadbir'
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

    const message = err instanceof BookingError ? err.message : 'Gagal mengesahkan PIN pentadbir.';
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
      'Mengesahkan...',
      'Buka Mod Pentadbir'
    );
  }
}

/* ===== CANCELLATION MODAL ===== */

function openCancelModal(booking) {
  state.pendingCancel = booking;
  renderCancelSummary(dom.cancelTargetSummary, booking);

  const adminMode = isAdminActive();
  dom.userVerifyGroup.hidden = adminMode;
  dom.adminCancelGroup.hidden = !adminMode;

  dom.verifyEmailInput.value = '';
  dom.verifyEmailInput.classList.remove('is-invalid');
  dom.verifyEmailError.textContent = '';

  dom.adminReasonInput.value = '';
  dom.adminReasonInput.classList.remove('is-invalid');
  dom.adminReasonError.textContent = '';

  dom.cancelModal.hidden = false;

  if (adminMode) {
    dom.adminReasonInput.focus();
  } else {
    dom.verifyEmailInput.focus();
  }
}

function closeCancelModal() {
  if (state.isCancelling) return;
  state.pendingCancel = null;
  dom.cancelModal.hidden = true;
  dom.verifyEmailInput.value = '';
  dom.verifyEmailError.textContent = '';
  dom.adminReasonInput.value = '';
  dom.adminReasonError.textContent = '';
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
    'Mengesahkan...',
    'Sahkan Pembatalan'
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
    showToast('Tempahan berjaya dibatalkan dan slot telah dibuka semula.', 'success');
  } catch (err) {
    const message = err instanceof BookingError ? err.message : 'Gagal membatalkan tempahan.';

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
      'Mengesahkan...',
      'Sahkan Pembatalan'
    );
  }
}

/* ===== BOOKING SUBMISSION ===== */

async function handleBookingSubmit(event) {
  event.preventDefault();
  if (state.isSubmitting) return;

  clearAllFieldErrors(FORM_FIELD_IDS);

  const check = validateBookingInput({
    namaPemohon: dom.nama.value,
    emelPemohon: dom.emel.value,
    jabatan: dom.jabatan.value,
    tujuan: dom.tujuan.value,
    tarikhTempahan: dom.tarikh.value,
    masaMula: dom.masaMula.value,
    masaTamat: dom.masaTamat.value,
  });

  if (!check.valid) {
    const invalidIds = Object.keys(check.errors);
    for (const fieldId of invalidIds) {
      setFieldError(fieldId, check.errors[fieldId], { shake: true });
    }
    document.getElementById(invalidIds[0])?.focus();
    return;
  }

  if (state.dayClosed || state.hasClash) {
    triggerShake(dom.bookingPreview);
    showToast('Slot masa tidak tersedia. Sila pilih tarikh atau waktu lain.', 'error');
    return;
  }

  state.isSubmitting = true;
  setButtonLoading(dom.submitBtn, dom.submitSpinner, dom.submitBtnText, true, 'Menyimpan...', 'Sahkan Tempahan');

  try {
    const createdId = await createBooking(check.data);

    dom.nama.value = '';
    dom.emel.value = '';
    dom.jabatan.value = '';
    dom.tujuan.value = '';
    clearAllFieldValidStates(TEXT_FIELD_IDS);
    updateTujuanCounter();

    // Ensure the user immediately sees their newly confirmed booking in the schedule
    if (state.searchQuery) {
      dom.searchInput.value = '';
      state.searchQuery = '';
      dom.clearSearchBtn.hidden = true;
    }
    if (state.filter === 'today' && check.data.tarikh !== getTodayISO()) {
      setActiveFilter('upcoming');
    }

    state.recentlyCreatedId = createdId;
    updateScheduleView({ scrollToHighlighted: true });
    window.setTimeout(() => {
      if (state.recentlyCreatedId === createdId) {
        state.recentlyCreatedId = null;
      }
    }, 2600);

    showToast('Tempahan bilik mesyuarat berjaya disahkan.', 'success');
  } catch (err) {
    const message = err instanceof BookingError
      ? err.message
      : 'Ralat tidak dijangka semasa menyimpan tempahan.';
    showToast(message, 'error');
  } finally {
    state.isSubmitting = false;
    setButtonLoading(dom.submitBtn, dom.submitSpinner, dom.submitBtnText, false, 'Menyimpan...', 'Sahkan Tempahan');
    updateAvailabilityAndClash();
  }
}

/* ===== CLOCK ROLLOVER, CONNECTIVITY & EVENT BINDINGS ===== */

function refreshClockGuards() {
  const todayISO = getTodayISO();
  dom.tarikh.min = todayISO;
  dom.tarikh.max = getMaxBookingDateISO();

  // Handle midnight rollover gracefully if the tab stayed open overnight
  if (todayISO !== state.lastKnownToday) {
    state.lastKnownToday = todayISO;
    if (dom.tarikh.value < todayISO) {
      dom.tarikh.value = getDefaultBookingDateISO();
    }
  }

  updateRoomStatusView();
  updateAvailabilityAndClash();
  updateScheduleView();
}

function bindLiveFieldFeedback(fieldEl, { uppercaseOnBlur = false } = {}) {
  fieldEl.addEventListener('input', () => {
    setFieldError(fieldEl.id, '');
    if (fieldEl.id === 'tujuan') updateTujuanCounter();

    const result = validateSingleField(fieldEl.id, fieldEl.value);
    if (result.valid) {
      setFieldValid(fieldEl.id, true);
    } else {
      setFieldValid(fieldEl.id, false);
    }
  });

  // Normalize on blur instead of keystroke to avoid disrupting mobile IME/autocorrect cursors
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
    syncEndTimeOptions(dom.masaMula, dom.masaTamat);
    updateAvailabilityAndClash();
  });

  dom.masaTamat.addEventListener('change', () => {
    setFieldError('masaTamat', '');
    updateAvailabilityAndClash();
  });

  dom.durationBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const durationMins = Number(btn.dataset.duration);
      const startMins = timeToMinutes(dom.masaMula.value);
      if (Number.isNaN(startMins)) return;
      const targetEnd = Math.min(startMins + durationMins, OPERATING_END_MINS);
      syncEndTimeOptions(dom.masaMula, dom.masaTamat, minutesToTime(targetEnd));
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

  // Admin modal & banner controls
  dom.adminToggleBtn.addEventListener('click', () => {
    if (isAdminActive()) {
      deactivateAdminMode();
    } else {
      openAdminModal();
    }
  });

  dom.adminLogoutBtn.addEventListener('click', () => deactivateAdminMode());

  dom.exportCsvBtn.addEventListener('click', () => {
    if (!isAdminActive()) return;
    resetAdminIdleTimer();
    const visible = getFilteredBookings();
    if (visible.length === 0) {
      showToast('Tiada rekod tempahan untuk dieksport.', 'info');
      return;
    }
    exportBookingsToCsv(visible);
    showToast(`${visible.length} rekod berjaya dieksport ke CSV.`, 'success');
  });

  dom.togglePinVisibilityBtn.addEventListener('click', () => {
    setPinVisibility(dom.adminPinInput.type === 'password');
    dom.adminPinInput.focus();
  });

  dom.closeAdminModalBtn.addEventListener('click', closeAdminModal);
  dom.abortAdminBtn.addEventListener('click', closeAdminModal);
  dom.adminModal.addEventListener('click', (e) => {
    if (e.target === dom.adminModal) closeAdminModal();
  });
  dom.adminLoginForm.addEventListener('submit', handleAdminLoginSubmit);

  // Cancel modal controls
  dom.closeModalBtn.addEventListener('click', closeCancelModal);
  dom.abortCancelBtn.addEventListener('click', closeCancelModal);
  dom.cancelModal.addEventListener('click', (e) => {
    if (e.target === dom.cancelModal) closeCancelModal();
  });
  dom.cancelForm.addEventListener('submit', handleCancelSubmit);

  // Global keyboard & activity listeners
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!dom.adminModal.hidden) closeAdminModal();
      if (!dom.cancelModal.hidden) closeCancelModal();
    }
    if (isAdminActive()) resetAdminIdleTimer();
  });

  document.addEventListener('click', () => {
    if (isAdminActive()) resetAdminIdleTimer();
  });

  // Refresh time boundaries when user returns to tab or every minute
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshClockGuards();
  });
  window.setInterval(refreshClockGuards, CLOCK_REFRESH_MS);

  // Proper offline-to-online recovery even when no remote document changes while offline
  window.addEventListener('offline', () => {
    state.isConnected = false;
    setConnectionStatus('error', 'Luar Talian');
    dom.submitBtn.disabled = true;
  });

  window.addEventListener('online', () => {
    if (state.hasInitialLoad && !state.hasListenerError) {
      state.isConnected = true;
      setConnectionStatus('online', 'Segerak Masa Nyata');
      updateAvailabilityAndClash();
    } else {
      setConnectionStatus('connecting', 'Menyambung Semula...');
    }
  });
}

function bootstrap() {
  const todayISO = getTodayISO();
  dom.tarikh.min = todayISO;
  dom.tarikh.max = getMaxBookingDateISO();
  dom.tarikh.value = getDefaultBookingDateISO();

  populateTimeSelects(dom.masaMula, dom.masaTamat);
  updateTujuanCounter();
  bindEvents();

  // Render initial shimmer skeletons before Firestore returns the first snapshot
  updateRoomStatusView();
  updateAvailabilityAndClash();
  updateScheduleView();

  try {
    subscribeActiveBookings(
      (records) => {
        state.bookings = records;
        state.hasInitialLoad = true;
        state.hasListenerError = false;
        state.isConnected = navigator.onLine !== false;

        setConnectionStatus(
          state.isConnected ? 'online' : 'error',
          state.isConnected ? 'Segerak Masa Nyata' : 'Luar Talian'
        );

        // Auto-close Cancel Modal if another user/admin cancelled the target record
        if (!dom.cancelModal.hidden && state.pendingCancel && !state.isCancelling) {
          const stillExists = records.some((r) => r.id === state.pendingCancel.id);
          if (!stillExists) {
            closeCancelModal();
            showToast('Tempahan tersebut telah dibatalkan oleh pengguna lain.', 'info');
          }
        }

        updateRoomStatusView();
        updateScheduleView({ scrollToHighlighted: Boolean(state.recentlyCreatedId) });
        updateAvailabilityAndClash();
      },
      (err) => {
        state.isConnected = false;
        state.hasListenerError = true;
        setConnectionStatus('error', 'Sambungan Terputus');
        dom.submitBtn.disabled = true;
        console.error('Firestore listener error:', err);
        showToast('Gagal menyegerak pangkalan data. Semak sambungan atau polisi pelayan.', 'error');
      }
    );
  } catch (err) {
    state.isConnected = false;
    state.hasListenerError = true;
    setConnectionStatus('error', 'Belum Dikonfigurasi');
    dom.submitBtn.disabled = true;
    showToast(err.message, 'error');
  }
}

bootstrap();