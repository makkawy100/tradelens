/**
 * Profile & Settings page: name, theme, language, currency, optional personal AI key,
 * JSON backup export, clear statement, and full app reset.
 */

import { STORAGE_KEYS } from '../config.js';
import { t } from '../i18n.js';
import { getUserApiKey, setUserApiKey } from '../services/ai.js';
import { showConfirm } from '../ui/modal.js';
import { syncSidebarUser } from '../ui/render.js';
import { showToast } from '../ui/toast.js';
import { downloadBlob, getCurrency, setCurrency, storage } from '../utils.js';

export function syncProfileButtons() {
  const themeBtnProfile = document.getElementById('profileThemeBtn');
  const langBtnProfile = document.getElementById('profileLangBtn');
  const mainThemeBtn = document.getElementById('themeToggle');
  const mainLangBtn = document.getElementById('langToggle');
  if (themeBtnProfile && mainThemeBtn) themeBtnProfile.innerHTML = mainThemeBtn.innerHTML;
  if (langBtnProfile && mainLangBtn) langBtnProfile.innerHTML = mainLangBtn.innerHTML;
}

export function initProfilePage({ onCurrencyChange, onNameChange, onClearStatement, onResetAll }) {
  const nameInput = document.getElementById('profileNameInput');
  const savedName = storage.get(STORAGE_KEYS.userName, '');
  if (nameInput) nameInput.value = savedName;
  syncSidebarUser();

  nameInput?.addEventListener('input', () => {
    storage.set(STORAGE_KEYS.userName, nameInput.value.trim());
    syncSidebarUser();
    onNameChange?.();
  });

  document.getElementById('profileThemeBtn')?.addEventListener('click', () => {
    document.getElementById('themeToggle')?.click();
  });
  document.getElementById('profileLangBtn')?.addEventListener('click', () => {
    document.getElementById('langToggle')?.click();
  });

  const currencySelect = document.getElementById('currencySelect');
  if (currencySelect) {
    currencySelect.value = getCurrency();
    currencySelect.addEventListener('change', () => {
      setCurrency(currencySelect.value);
      onCurrencyChange?.();
    });
  }

  // Optional local-only OpenRouter key for static-only hosting
  const apiKeyInput = document.getElementById('profileApiKeyInput');
  const saveKeyBtn = document.getElementById('saveApiKeyBtn');
  const removeKeyBtn = document.getElementById('removeApiKeyBtn');

  const syncKeyUi = () => {
    const existing = getUserApiKey();
    if (apiKeyInput) apiKeyInput.value = existing;
    removeKeyBtn?.classList.toggle('hidden', !existing);
  };
  syncKeyUi();

  saveKeyBtn?.addEventListener('click', () => {
    const val = (apiKeyInput?.value || '').trim();
    if (!val) {
      setUserApiKey('');
      syncKeyUi();
      showToast(t('keyRemoved'), 'success');
      return;
    }
    if (!val.startsWith('sk-or-')) {
      showToast(t('keyInvalid'), 'warn');
    }
    setUserApiKey(val);
    syncKeyUi();
    showToast(t('keySaved'), 'success');
  });

  removeKeyBtn?.addEventListener('click', () => {
    setUserApiKey('');
    syncKeyUi();
    showToast(t('keyRemoved'), 'success');
  });

  // Export workspace backup (excludes API key for safety!)
  document.getElementById('exportBackupBtn')?.addEventListener('click', () => {
    const backup = {
      exportedAt: new Date().toISOString(),
      app: 'TradeLens',
      preferences: {
        userName: storage.get(STORAGE_KEYS.userName, ''),
        theme: storage.get(STORAGE_KEYS.theme, 'dark'),
        lang: storage.get(STORAGE_KEYS.lang, 'en'),
        currency: getCurrency(),
        certRate: storage.get(STORAGE_KEYS.certRate, '19'),
      },
      journal: storage.getJson(STORAGE_KEYS.journal, []),
      notes: storage.getJson(STORAGE_KEYS.notes, []),
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `tradelens-backup-${new Date().toISOString().slice(0, 10)}.json`);
    showToast(t('backupDownloaded'), 'success');
  });

  document.getElementById('profileClearBtn')?.addEventListener('click', onClearStatement);

  document.getElementById('resetAllBtn')?.addEventListener('click', async () => {
    const ok = await showConfirm(t('resetAllAlert'));
    if (!ok) return;
    Object.values(STORAGE_KEYS).forEach((k) => storage.remove(k));
    onResetAll?.();
  });

  syncProfileButtons();
}
