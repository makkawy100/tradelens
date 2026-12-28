/**
 * Freeform Notes page with create, inline edit, search filter, delete, and collision-free UUIDs.
 */

import { STORAGE_KEYS } from '../config.js';
import { t } from '../i18n.js';
import { showToast } from '../ui/toast.js';
import { escapeHtml, formatDisplayDate, safeRandomId, storage } from '../utils.js';

let editingId = null;

function getNotes() {
  const parsed = storage.getJson(STORAGE_KEYS.notes, []);
  return Array.isArray(parsed) ? parsed : [];
}

function saveNotes(notes) {
  storage.setJson(STORAGE_KEYS.notes, notes);
}

export function renderNotesList() {
  const listEl = document.getElementById('notesList');
  const emptyEl = document.getElementById('notesEmptyState');
  const searchEl = document.getElementById('notesSearchInput');
  if (!listEl) return;

  const query = (searchEl?.value || '').trim().toLowerCase();
  const notes = getNotes()
    .filter((n) => !query || `${n.title || ''} ${n.body || ''}`.toLowerCase().includes(query))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (!notes.length) {
    listEl.innerHTML = '';
    if (emptyEl) {
      const titleEl = emptyEl.querySelector('h3, .empty-title');
      const subEl = emptyEl.querySelector('p, .empty-sub');
      if (titleEl) titleEl.textContent = t(query ? 'notesNoResultsTitle' : 'notesEmptyTitle');
      if (subEl) subEl.textContent = t(query ? 'notesNoResultsSub' : 'notesEmptySub');
      emptyEl.classList.remove('hidden');
    }
    return;
  }

  emptyEl?.classList.add('hidden');
  listEl.innerHTML = notes.map((n) => {
    const dateStr = formatDisplayDate(n.updatedAt || n.createdAt);
    const titleHtml = n.title ? `<div class="note-item-title">${escapeHtml(n.title)}</div>` : '';
    return `<article class="note-item">
      <div class="note-item-header">
        <div>
          ${titleHtml}
          <div class="note-item-date">${escapeHtml(dateStr)}</div>
        </div>
        <div class="note-actions">
          <button type="button" class="item-action-btn" data-edit-id="${escapeHtml(n.id)}">${escapeHtml(t('edit'))}</button>
          <button type="button" class="item-action-btn delete" data-del-id="${escapeHtml(n.id)}">${escapeHtml(t('delete'))}</button>
        </div>
      </div>
      <div class="note-item-body">${escapeHtml(n.body)}</div>
    </article>`;
  }).join('');

  listEl.querySelectorAll('[data-del-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!window.confirm(getLang() === 'ar' ? 'هل تريد حذف هذه الملاحظة؟' : 'Delete this note?')) return;
      const id = btn.getAttribute('data-del-id');
      saveNotes(getNotes().filter((n) => String(n.id) !== id));
      if (String(editingId) === id) exitEditMode();
      renderNotesList();
      showToast(t('notesDeleted'), 'success');
    });
  });

  listEl.querySelectorAll('[data-edit-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-id');
      const note = getNotes().find((n) => String(n.id) === id);
      if (!note) return;
      editingId = note.id;
      const titleInput = document.getElementById('noteTitleInput');
      const bodyInput = document.getElementById('noteBodyInput');
      const saveBtn = document.getElementById('noteSaveBtn');
      const cancelBtn = document.getElementById('noteCancelEditBtn');
      if (titleInput) titleInput.value = note.title || '';
      if (bodyInput) {
        bodyInput.value = note.body || '';
        bodyInput.focus();
      }
      if (saveBtn) saveBtn.textContent = t('notesUpdate');
      cancelBtn?.classList.remove('hidden');
    });
  });
}

function exitEditMode() {
  editingId = null;
  const titleInput = document.getElementById('noteTitleInput');
  const bodyInput = document.getElementById('noteBodyInput');
  const saveBtn = document.getElementById('noteSaveBtn');
  const cancelBtn = document.getElementById('noteCancelEditBtn');
  if (titleInput) titleInput.value = '';
  if (bodyInput) bodyInput.value = '';
  if (saveBtn) saveBtn.textContent = t('notesSave');
  cancelBtn?.classList.add('hidden');
}

export function initNotesPage() {
  const titleInput = document.getElementById('noteTitleInput');
  const bodyInput = document.getElementById('noteBodyInput');
  const saveBtn = document.getElementById('noteSaveBtn');
  const cancelBtn = document.getElementById('noteCancelEditBtn');
  const searchInput = document.getElementById('notesSearchInput');
  if (!saveBtn || !bodyInput) return;

  saveBtn.addEventListener('click', () => {
    const body = bodyInput.value.trim();
    if (!body) {
      showToast(t('notesEmptyBody'), 'error');
      return;
    }
    const notes = getNotes();
    if (editingId !== null) {
      const idx = notes.findIndex((n) => String(n.id) === String(editingId));
      if (idx !== -1) {
        notes[idx] = { ...notes[idx], title: titleInput.value.trim(), body, updatedAt: Date.now() };
        saveNotes(notes);
        showToast(t('notesUpdated'), 'success');
      }
      exitEditMode();
    } else {
      notes.push({ id: safeRandomId(), title: titleInput.value.trim(), body, createdAt: Date.now() });
      saveNotes(notes);
      titleInput.value = '';
      bodyInput.value = '';
      showToast(t('notesSaved'), 'success');
    }
    renderNotesList();
  });

  cancelBtn?.addEventListener('click', exitEditMode);
  searchInput?.addEventListener('input', renderNotesList);

  renderNotesList();
}
