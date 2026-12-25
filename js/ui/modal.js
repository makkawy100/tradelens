/**
 * Reusable accessible Confirm dialog & CSV Column Mapping modal.
 * Includes focus trapping, focus restoration, Escape & backdrop dismissal, and dropdown cleanup.
 */

import { REQUIRED_FIELDS } from '../config.js';
import { t } from '../i18n.js';
import { enhanceSelect } from './dropdown.js';
import { showToast } from './toast.js';

function getFocusable(container) {
  return Array.from(
    container.querySelectorAll('button:not(:disabled), [href], input:not(:disabled):not([tabindex="-1"]), select:not(:disabled):not([tabindex="-1"]), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')
  ).filter((el) => el.offsetParent !== null);
}

function trapTab(e, container) {
  if (e.key !== 'Tab') return;
  const focusable = getFocusable(container);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

export function showConfirm(message, title) {
  return new Promise((resolve) => {
    const overlay = document.getElementById('confirmOverlay');
    const titleEl = document.getElementById('confirmTitle');
    const msgEl = document.getElementById('confirmMessage');
    const okBtn = document.getElementById('confirmOkBtn');
    const cancelBtn = document.getElementById('confirmCancelBtn');
    const prevFocus = document.activeElement;

    titleEl.textContent = title || t('confirm');
    msgEl.textContent = message;

    const cleanup = (result) => {
      overlay.classList.remove('show');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
      resolve(result);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => { if (e.target === overlay) cleanup(false); };
    const onKey = (e) => {
      if (e.key === 'Escape') cleanup(false);
      else trapTab(e, overlay);
    };

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    overlay.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);

    overlay.classList.add('show');
    cancelBtn.focus();
  });
}

let modalSelectControllers = [];

function destroyModalSelects() {
  modalSelectControllers.forEach((ctrl) => ctrl?.destroy());
  modalSelectControllers = [];
}

export function openColumnMappingModal({ headers, rawHeaderLabels, autoMap }) {
  return new Promise((resolve) => {
    const overlay = document.getElementById('colMapOverlay');
    const rowsEl = document.getElementById('cmRows');
    const previewEl = document.getElementById('cmPreview');
    const confirmBtn = document.getElementById('cmConfirmBtn');
    const cancelBtn = document.getElementById('cmCancelBtn');
    const prevFocus = document.activeElement;

    destroyModalSelects();

    previewEl.textContent = '';
    const bold = document.createElement('strong');
    bold.textContent = `${t('cmDetected')}: `;
    previewEl.append(bold, document.createTextNode(rawHeaderLabels.join(', ')));

    rowsEl.innerHTML = '';
    const selectRefs = new Map();

    REQUIRED_FIELDS.forEach((field) => {
      const row = document.createElement('div');
      row.className = 'cm-row';

      const label = document.createElement('label');
      label.textContent = `${t(field.label)} `;
      const badge = document.createElement('span');
      badge.className = field.required ? 'cm-req' : 'cm-opt';
      badge.textContent = field.required ? '*' : `(${t('cmOptional')})`;
      label.appendChild(badge);

      const select = document.createElement('select');
      select.className = 'styled-select cm-select';
      select.dataset.field = field.key;

      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = t('cmNone');
      select.appendChild(noneOpt);

      headers.forEach((h, idx) => {
        const opt = document.createElement('option');
        opt.value = h;
        opt.textContent = rawHeaderLabels[idx] || h;
        if (autoMap[field.key] === h) opt.selected = true;
        select.appendChild(opt);
      });

      selectRefs.set(field.key, select);
      row.append(label, select);
      rowsEl.appendChild(row);

      modalSelectControllers.push(enhanceSelect(select));
    });

    const cleanup = (mapping) => {
      overlay.classList.remove('show');
      confirmBtn.removeEventListener('click', onConfirm);
      cancelBtn.removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      destroyModalSelects();
      prevFocus?.focus?.();
      resolve(mapping);
    };

    const onCancel = () => {
      showToast(t('importCancelled'), 'error');
      cleanup(null);
    };

    const onBackdrop = (e) => {
      if (e.target === overlay) onCancel();
    };

    const onConfirm = () => {
      const mapping = {};
      const missing = [];
      REQUIRED_FIELDS.forEach((field) => {
        const val = selectRefs.get(field.key)?.value || null;
        mapping[field.key] = val;
        if (field.required && !val) missing.push(t(field.label));
      });
      if (missing.length) {
        showToast(t('cmMissingErr', missing.join(', ')), 'error');
        return;
      }
      cleanup(mapping);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') onCancel();
      else trapTab(e, overlay);
    };

    confirmBtn.addEventListener('click', onConfirm);
    cancelBtn.addEventListener('click', onCancel);
    overlay.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
    overlay.classList.add('show');
    cancelBtn.focus();
  });
}
