/**
 * Habits / Trading Discipline Journal page (localStorage-backed).
 * Uses local calendar dates (fixes Egypt UTC midnight shift) and consecutive-day streaks.
 */

import { STORAGE_KEYS } from '../config.js';
import { t } from '../i18n.js';
import { showToast } from '../ui/toast.js';
import { escapeHtml, getLocalIsoDate, storage } from '../utils.js';

function getEntries() {
  const parsed = storage.getJson(STORAGE_KEYS.journal, []);
  return Array.isArray(parsed) ? parsed : [];
}

function saveEntries(entries) {
  storage.setJson(STORAGE_KEYS.journal, entries);
}

function prevDayIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d - 1);
  return getLocalIsoDate(dt);
}

export function computeHabitStats(entries, todayIso = getLocalIsoDate()) {
  const total = entries.length;
  const yesCount = entries.filter((e) => e.status === 'yes').length;
  const adherence = total > 0 ? `${Math.round((yesCount / total) * 100)}%` : '—';

  const byDate = new Map(entries.map((e) => [e.date, e.status]));
  const yesterdayIso = prevDayIso(todayIso);

  // Streak must anchor at today or yesterday and count strictly consecutive calendar days
  let cursor = byDate.get(todayIso) === 'yes'
    ? todayIso
    : (byDate.get(yesterdayIso) === 'yes' ? yesterdayIso : null);

  let streak = 0;
  while (cursor && byDate.get(cursor) === 'yes') {
    streak++;
    cursor = prevDayIso(cursor);
  }
  return { total, adherence, streak };
}

let habitsOnChange = null;

export function renderJournalHistory() {
  const listEl = document.getElementById('journalHistoryList');
  const emptyEl = document.getElementById('journalEmptyState');
  const streakEl = document.getElementById('habitsStreakVal');
  const adherenceEl = document.getElementById('habitsAdherenceVal');
  const totalEl = document.getElementById('habitsTotalVal');
  if (!listEl) return;

  const entries = getEntries().sort((a, b) => b.date.localeCompare(a.date));
  const stats = computeHabitStats(entries);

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
      if (!window.confirm(getLang() === 'ar' ? 'هل تريد حذف هذا السجل؟' : 'Delete this journal entry?')) return;
      const target = btn.getAttribute('data-del-date');
      saveEntries(getEntries().filter((e) => e.date !== target));
      renderJournalHistory();
      habitsOnChange?.();
      showToast(t('journalDeleted'), 'success');
    });
  });
}

export function initHabitsPage({ onChange } = {}) {
  habitsOnChange = onChange || null;
  const dateInput = document.getElementById('journalDateInput');
  const yesBtn = document.getElementById('journalYesBtn');
  const noBtn = document.getElementById('journalNoBtn');
  const noteInput = document.getElementById('journalNoteInput');
  const saveBtn = document.getElementById('journalSaveBtn');
  if (!dateInput || !yesBtn || !noBtn || !saveBtn) return;

  let selectedStatus = null;
  const today = getLocalIsoDate();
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
    habitsOnChange?.();
    showToast(t('journalSaved'), 'success');
  });

  renderJournalHistory();
}
