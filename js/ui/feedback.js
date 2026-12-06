// UI feedback helpers: dismissible toasts, telemetry indicator, field states, and spinners
import { createSvgIcon } from '../utils/icons.js';

const TOAST_DURATION_MS = 4500;
const MAX_VISIBLE_TOASTS = 3;

function dismissToast(toast) {
    if (!toast || toast.dataset.leaving === 'true') return;
    toast.dataset.leaving = 'true';
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 180);
}

export function showToast(message, type = 'info') {
    const region = document.getElementById('toastRegion');
    if (!region) return;

    // Cap simultaneous toasts to keep viewport uncluttered
    while (region.children.length >= MAX_VISIBLE_TOASTS) {
        region.firstElementChild?.remove();
    }

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

    const body = document.createElement('div');
    body.className = 'toast-body';

    if (type === 'success') {
        toast.classList.add('toast-success');
        body.appendChild(createSvgIcon('checkCircle', 16));
    } else if (type === 'error') {
        toast.classList.add('toast-error');
        body.appendChild(createSvgIcon('alertCircle', 16));
    } else {
        body.appendChild(createSvgIcon('info', 16));
    }

    const text = document.createElement('span');
    text.textContent = message;
    body.appendChild(text);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Tutup mesej');
    closeBtn.appendChild(createSvgIcon('close', 14));
    closeBtn.addEventListener('click', () => dismissToast(toast));

    toast.append(body, closeBtn);
    region.appendChild(toast);

    window.setTimeout(() => dismissToast(toast), TOAST_DURATION_MS);
}

export function setConnectionStatus(state, labelText) {
    const indicator = document.getElementById('connectionStatus');
    const label = document.getElementById('connectionLabel');
    if (!indicator || !label) return;

    indicator.dataset.state = state;
    label.textContent = labelText;
}

export function triggerShake(element) {
    if (!element) return;
    element.classList.remove('shake');
    // Force reflow to restart CSS animation cleanly
    void element.offsetWidth;
    element.classList.add('shake');
}

export function setFieldValid(fieldId, isValid) {
    const input = document.getElementById(fieldId);
    if (!input) return;

    const wrap = input.closest('.input-wrap');
    if (isValid) {
        input.classList.remove('is-invalid');
        input.removeAttribute('aria-invalid');
        input.classList.add('is-valid');
        if (wrap) wrap.classList.add('is-valid');
    } else {
        input.classList.remove('is-valid');
        if (wrap) wrap.classList.remove('is-valid');
    }
}

export function setFieldError(fieldId, message = '', { shake = false } = {}) {
    const input = document.getElementById(fieldId);
    const errEl = document.getElementById(`err-${fieldId}`);

    if (input) {
        const hasErr = Boolean(message);
        input.classList.toggle('is-invalid', hasErr);
        if (hasErr) {
            setFieldValid(fieldId, false);
            input.setAttribute('aria-invalid', 'true');
            if (shake) triggerShake(input);
        } else {
            input.removeAttribute('aria-invalid');
        }
    }

    if (errEl) {
        errEl.textContent = message;
    }
}

export function clearAllFieldErrors(fieldIds) {
    for (const id of fieldIds) {
        setFieldError(id, '');
    }
}

export function clearAllFieldValidStates(fieldIds) {
    for (const id of fieldIds) {
        setFieldValid(id, false);
    }
}

export function setButtonLoading(btnEl, spinnerEl, textEl, isLoading, loadingText, idleText) {
    if (!btnEl) return;
    btnEl.disabled = isLoading;
    if (spinnerEl) spinnerEl.hidden = !isLoading;
    if (textEl) textEl.textContent = isLoading ? loadingText : idleText;
}