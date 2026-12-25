/**
 * Habits / Trading Discipline Journal page (localStorage-backed).
 */

import { STORAGE_KEYS } from '../config.js';
import { t } from '../i18n.js';
import { showToast } from '../ui/toast.js';
import { escapeHtml, storage } from '../utils.js';

function getEntries() {
  const parsed = storage.getJson(STORAGE_KEYS.journal, []);
  return Array.isArray(parsed) ? parsed : [];
}

function saveEntries(entries) {
  storage.setJson(STORAGE_KEYS.journal, entries);
}

function computeStats(entries) {
  const total = entries.length;
  const yesCount = entries.filter((e) => e.status === 'yes').length;
  const adherence = total > 0 ? `${Math.round((yesCount / total) * 100)}%` : '—';

  const sortedDesc = [...entries].sort((a, b) => b.date.localeCompare(a.date));
  let streak = 0;
  for (const e of sortedDesc) {
    if (e.status === 'yes') streak++;
    else break;
  }
  return { total, adherence, streak };
}

export function renderJournalHistory() {
  const listEl = document.getElementById('journalHistoryList');
  const emptyEl = document.getElementById('journalEmptyState');
  const streakEl = document.getElementById('habitsStreakVal');
  const adherenceEl = document.getElementById('habitsAdherenceVal');
  const totalEl = document.getElementById('habitsTotalVal');
  if (!listEl) return;

  const entries = getEntries().sort((a, b) => b.date.localeCompare(a.date));
  const stats = computeStats(entries);

  if (streakEl) streakEl.textContent = String(stats.streak);
  if (adherenceEl) adherenceEl.textContent = stats.adherence;
  if (totalEl) totalEl.textContent = String(stats.total);

  if (!entries.length) {
    listEl.innerHTML = '';
    emptyEl?.classList.remove('hidden');
    return;
  }

  emptyEl?.classList.add('hidden');
  listEl.innerHTML = entries.map((e) => {
    const safeStatus = e.status === 'yes' ? 'yes' : 'no';
    const label = safeStatus === 'yes' ? t('journalYes') : t('journalNo');
    const noteHtml = e.note ? `<div class="journal-item-note">${escapeHtml(e.note)}</div>` : '';
    return `<div class="journal-item">
      <div class="journal-item-status ${safeStatus}"></div>
      <div class="journal-item-body">
        <div class="journal-item-date">${escapeHtml(e.date)} · ${escapeHtml(label)}</div>
        ${noteHtml}
      </div>
      <button type="button" class="item-action-btn delete" data-del-date="${escapeHtml(e.date)}">${escapeHtml(t('delete'))}</button>
    </div>`;
  }).join('');

  listEl.querySelectorAll('[data-del-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-del-date');
      saveEntries(getEntries().filter((e) => e.date !== target));
      renderJournalHistory();
      showToast(t('journalDeleted'), 'success');
    });
  });
}

export function initHabitsPage() {
  const dateInput = document.getElementById('journalDateInput');
  const yesBtn = document.getElementById('journalYesBtn');
  const noBtn = document.getElementById('journalNoBtn');
  const noteInput = document.getElementById('journalNoteInput');
  const saveBtn = document.getElementById('journalSaveBtn');
  if (!dateInput || !yesBtn || !noBtn || !saveBtn) return;

  let selectedStatus = null;
  const today = new Date().toISOString().slice(0, 10);
  dateInput.value = today;
  dateInput.max = today;

  const loadForDate = (dateStr) => {
    const existing = getEntries().find((e) => e.date === dateStr);
    selectedStatus = existing ? existing.status : null;
    yesBtn.classList.toggle('active', selectedStatus === 'yes');
    noBtn.classList.toggle('active', selectedStatus === 'no');
    noteInput.value = existing?.note || '';
  };

  loadForDate(today);
  dateInput.addEventListener('change', () => loadForDate(dateInput.value));

  yesBtn.addEventListener('click', () => {
    selectedStatus = 'yes';
    yesBtn.classList.add('active');
    noBtn.classList.remove('active');
  });
  noBtn.addEventListener('click', () => {
    selectedStatus = 'no';
    noBtn.classList.add('active');
    yesBtn.classList.remove('active');
  });

  saveBtn.addEventListener('click', () => {
    if (!selectedStatus) {
      showToast(t('journalPickStatus'), 'error');
      return;
    }
    const entries = getEntries().filter((e) => e.date !== dateInput.value);
    entries.push({
      date: dateInput.value,
      status: selectedStatus,
      note: noteInput.value.trim(),
    });
    saveEntries(entries);
    renderJournalHistory();
    showToast(t('journalSaved'), 'success');
  });

  renderJournalHistory();
}
