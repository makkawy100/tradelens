/**
 * Profile & Settings page: name, theme, language, base + display currency,
 * optional personal AI key (strictly validated), JSON backup export/restore,
 * print/Arabic PDF view, clear statement, and full app reset.
 */

import { CURRENCIES, STORAGE_KEYS } from '../config.js';
import { t } from '../i18n.js';
import { getUserApiKey, setUserApiKey } from '../services/ai.js';
import { showConfirm } from '../ui/modal.js';
import { syncSidebarUser } from '../ui/render.js';
import { showToast } from '../ui/toast.js';
import { downloadBlob, getBaseCurrency, getCurrency, getLocalIsoDate, setBaseCurrency, setCurrency, storage } from '../utils.js';

export function syncProfileButtons() {
  const themeBtnProfile = document.getElementById('profileThemeBtn');
  const langBtnProfile = document.getElementById('profileLangBtn');
  const mainThemeBtn = document.getElementById('themeToggle');
  const mainLangBtn = document.getElementById('langToggle');
  if (themeBtnProfile && mainThemeBtn) themeBtnProfile.innerHTML = mainThemeBtn.innerHTML;
  if (langBtnProfile && mainLangBtn) langBtnProfile.innerHTML = mainLangBtn.innerHTML;
}

export function initProfilePage({ onCurrencyChange, onBaseCurrencyChange, onRestoreBackup, onNameChange, onClearStatement, onResetAll }) {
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

  const baseCurrencySelect = document.getElementById('baseCurrencySelect');
  if (baseCurrencySelect) {
    baseCurrencySelect.value = getBaseCurrency();
    baseCurrencySelect.addEventListener('change', () => {
      setBaseCurrency(baseCurrencySelect.value);
      onBaseCurrencyChange?.();
    });
  }

  const currencySelect = document.getElementById('currencySelect');
  if (currencySelect) {
    currencySelect.value = getCurrency();
    currencySelect.addEventListener('change', () => {
      setCurrency(currencySelect.value);
      onCurrencyChange?.();
    });
  }

  // Optional local-only AI API key for static-only hosting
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
      const existing = getUserApiKey();
      if (existing) {
        syncKeyUi();
        showToast(getLang() === 'ar' ? 'استخدم زر حذف المفتاح لمسح المفتاح المحفوظ' : 'Use the Remove key button to clear the saved key', 'error');
      } else {
        showToast(t('keyRejected'), 'error');
      }
      return;
    }
    if (!val.startsWith('sk-') || val.length < 12) {
      showToast(t('keyRejected'), 'error');
      return;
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

  // Export workspace backup (excludes API key for safety; optionally includes CSV + manual tx)
  document.getElementById('exportBackupBtn')?.addEventListener('click', () => {
    const includeCsv = document.getElementById('backupIncludeCsvToggle')?.checked;
    const backup = {
      version: 2,
      exportedAt: new Date().toISOString(),
      app: 'TradeLens',
      preferences: {
        userName: storage.get(STORAGE_KEYS.userName, ''),
        theme: storage.get(STORAGE_KEYS.theme, 'dark'),
        lang: storage.get(STORAGE_KEYS.lang, 'en'),
        baseCurrency: getBaseCurrency(),
        currency: getCurrency(),
        certRate: storage.get(STORAGE_KEYS.certRate, '19'),
      },
      journal: storage.getJson(STORAGE_KEYS.journal, []),
      notes: storage.getJson(STORAGE_KEYS.notes, []),
      manualTx: storage.getJson(STORAGE_KEYS.manualTx, []),
      ...(includeCsv ? { statementCsv: storage.get(STORAGE_KEYS.data, null) } : {}),
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `tradelens-backup-${getLocalIsoDate()}.json`);
    showToast(t('backupDownloaded'), 'success');
  });

  // Import / Restore workspace backup JSON
  const importInput = document.getElementById('importBackupInput');
  document.getElementById('importBackupBtn')?.addEventListener('click', () => importInput?.click());
  importInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || parsed.app !== 'TradeLens' || typeof parsed !== 'object') {
        throw new Error(t('backupInvalid'));
      }
      if (parsed.preferences) {
        if (typeof parsed.preferences.userName === 'string') storage.set(STORAGE_KEYS.userName, parsed.preferences.userName.slice(0, 40));
        if (parsed.preferences.theme === 'dark' || parsed.preferences.theme === 'light') storage.set(STORAGE_KEYS.theme, parsed.preferences.theme);
        if (parsed.preferences.lang === 'en' || parsed.preferences.lang === 'ar') storage.set(STORAGE_KEYS.lang, parsed.preferences.lang);
        if (CURRENCIES.includes(parsed.preferences.baseCurrency)) setBaseCurrency(parsed.preferences.baseCurrency);
        if (CURRENCIES.includes(parsed.preferences.currency)) setCurrency(parsed.preferences.currency);
        if (parsed.preferences.certRate !== undefined) storage.set(STORAGE_KEYS.certRate, String(parsed.preferences.certRate));
      }
      if (Array.isArray(parsed.journal)) storage.setJson(STORAGE_KEYS.journal, parsed.journal);
      if (Array.isArray(parsed.notes)) storage.setJson(STORAGE_KEYS.notes, parsed.notes);
      if (Array.isArray(parsed.manualTx)) storage.setJson(STORAGE_KEYS.manualTx, parsed.manualTx);
      if (typeof parsed.statementCsv === 'string' && parsed.statementCsv.trim()) {
        storage.set(STORAGE_KEYS.data, parsed.statementCsv);
      }
      showToast(t('backupRestored'), 'success');
      onRestoreBackup?.();
    } catch {
      showToast(t('backupInvalid'), 'error');
    }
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
