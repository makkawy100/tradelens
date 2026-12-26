/**
 * Raw Transactions Ledger page:
 * - Search & filter all transactions (buys, sells, dividends, deposits, withdrawals, bonus/split)
 * - Manual transaction entry (stored separately in localStorage so CSV re-imports never overwrite them)
 * - Safe formula-guarded CSV export
 */

import { classifyAction } from '../engine.js';
import { t } from '../i18n.js';
import { showToast } from '../ui/toast.js';
import { downloadBlob, escapeCsvCell, escapeHtml, fmt, getLocalIsoDate, safeRandomId } from '../utils.js';

let ledgerSearch = '';
let ledgerActionFilter = 'all';

function localizedAction(kind, raw) {
  if (kind === 'buy') return t('ledgerActionBuy');
  if (kind === 'sell') return t('ledgerActionSell');
  if (kind === 'dividend') return t('ledgerActionDividend');
  if (kind === 'deposit') return t('ledgerActionDeposit');
  if (kind === 'withdrawal') return t('ledgerActionWithdrawal');
  if (kind === 'split') return t('ledgerActionSplit');
  return raw;
}

export function renderLedgerPage(transactions = [], { onDeleteManual } = {}) {
  const emptyEl = document.getElementById('ledgerEmpty');
  const contentEl = document.getElementById('ledgerContent');
  const tbody = document.getElementById('ledgerBody');
  const countEl = document.getElementById('ledgerCountLabel');
  if (!tbody || !emptyEl || !contentEl) return;

  if (!transactions.length) {
    emptyEl.classList.remove('hidden');
    contentEl.classList.add('hidden');
    if (countEl) countEl.textContent = '';
    return;
  }
  emptyEl.classList.add('hidden');
  contentEl.classList.remove('hidden');

  const q = ledgerSearch.trim().toUpperCase();
  const filtered = [...transactions]
    .filter((tx) => {
      if (ledgerActionFilter !== 'all' && classifyAction(tx.action) !== ledgerActionFilter) return false;
      if (q && !`${tx.symbol || ''} ${tx.action || ''} ${tx.date || ''}`.toUpperCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => b.timestamp - a.timestamp || b.originalIndex - a.originalIndex);

  if (countEl) countEl.textContent = t('showingCount', Math.min(filtered.length, 300), transactions.length);
  const visible = filtered.slice(0, 300);

  if (!visible.length) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:24px;">${escapeHtml(t('noMatches'))}</td></tr>`;
    return;
  }

  tbody.innerHTML = visible.map((tx) => {
    const kind = classifyAction(tx.action);
    const kindCls = kind === 'buy' || kind === 'deposit' || kind === 'dividend' || kind === 'split'
      ? 'profit'
      : (kind === 'sell' || kind === 'withdrawal' ? 'loss' : '');
    const srcBadge = tx.source === 'manual' ? `<span class="badge-partial">${escapeHtml(t('sourceManual'))}</span>` : '<span class="roi-sub">CSV</span>';
    const delBtn = tx.source === 'manual'
      ? `<button type="button" class="item-action-btn delete" data-del-manual="${escapeHtml(tx.id)}">${escapeHtml(t('delete'))}</button>`
      : '';
    return `<tr>
      <td dir="ltr">${escapeHtml(tx.date)}</td>
      <td class="${kindCls}">${escapeHtml(localizedAction(kind, tx.action))}</td>
      <td>${tx.symbol ? `<span class="ticker">${escapeHtml(tx.symbol)}</span>` : '—'}</td>
      <td class="num">${tx.quantity > 0 ? tx.quantity.toLocaleString('en-US', { maximumFractionDigits: 4 }) : '—'}</td>
      <td class="num">${tx.price > 0 ? escapeHtml(fmt(tx.price)) : '—'}</td>
      <td class="num fees-text">${tx.fees > 0 ? escapeHtml(fmt(tx.fees)) : '—'}</td>
      <td class="num">${tx.total > 0 ? escapeHtml(fmt(tx.total)) : '—'}</td>
      <td>${srcBadge}</td>
      <td class="num">${delBtn}</td>
    </tr>`;
  }).join('');

  if (onDeleteManual) {
    tbody.querySelectorAll('[data-del-manual]').forEach((btn) => {
      btn.addEventListener('click', () => onDeleteManual(btn.getAttribute('data-del-manual')));
    });
  }
}

export function exportLedgerCsv(transactions = []) {
  if (!transactions.length) {
    showToast(t('exportNoData'), 'error');
    return;
  }
  const header = ['Date', 'Action', 'Symbol', 'Quantity', 'Price', 'Fees', 'Total', 'Source'];
  const lines = [
    header.join(','),
    ...transactions.map((tx) => [
      tx.date,
      tx.action,
      tx.symbol || '',
      tx.quantity || 0,
      tx.price || 0,
      tx.fees || 0,
      tx.total || 0,
      tx.source || 'csv',
    ].map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, `tradelens-ledger-${getLocalIsoDate()}.csv`);
  showToast(t('csvExported'), 'success');
}

export function initLedgerPage({ getTransactions, onAddManual, onDeleteManual }) {
  const dateInput = document.getElementById('ledgerDateInput');
  const actionSel = document.getElementById('ledgerActionInput');
  const symInput = document.getElementById('ledgerSymbolInput');
  const qtyInput = document.getElementById('ledgerQtyInput');
  const priceInput = document.getElementById('ledgerPriceInput');
  const feesInput = document.getElementById('ledgerFeesInput');
  const totalInput = document.getElementById('ledgerTotalInput');
  const form = document.getElementById('ledgerManualForm');
  const searchEl = document.getElementById('ledgerSearchInput');
  const filterSel = document.getElementById('ledgerActionFilter');
  const exportBtn = document.getElementById('ledgerExportCsvBtn');

  if (dateInput && !dateInput.value) dateInput.value = getLocalIsoDate();

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const date = (dateInput?.value || '').trim();
    const action = (actionSel?.value || 'Buy').trim();
    const symbol = (symInput?.value || '').trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '');
    const quantity = Math.max(0, Number(qtyInput?.value || 0));
    const price = Math.max(0, Number(priceInput?.value || 0));
    const fees = Math.max(0, Number(feesInput?.value || 0));
    let total = Math.max(0, Number(totalInput?.value || 0));
    const kind = classifyAction(action);

    if (!date || (kind !== 'deposit' && kind !== 'withdrawal' && kind !== 'dividend' && (!symbol || quantity <= 0))) {
      showToast(t('ledgerInvalid'), 'error');
      return;
    }
    if (total <= 0 && price > 0 && quantity > 0) {
      total = kind === 'sell' ? Math.max(0, quantity * price - fees) : quantity * price + fees;
    }
    if (kind === 'split' && quantity <= 0) {
      showToast(t('ledgerInvalid'), 'error');
      return;
    }
    if ((kind === 'deposit' || kind === 'withdrawal' || kind === 'dividend') && total <= 0) {
      showToast(t('ledgerInvalid'), 'error');
      return;
    }

    const tx = {
      id: safeRandomId(),
      originalIndex: Date.now(),
      source: 'manual',
      date,
      timestamp: Date.parse(`${date}T00:00:00Z`),
      action,
      symbol: kind === 'deposit' || kind === 'withdrawal' ? '' : symbol,
      quantity,
      price,
      fees,
      total,
      balance: null,
    };
    onAddManual?.(tx);
    if (symInput) symInput.value = '';
    if (qtyInput) qtyInput.value = '';
    if (priceInput) priceInput.value = '';
    if (feesInput) feesInput.value = '';
    if (totalInput) totalInput.value = '';
    showToast(t('ledgerSaved'), 'success');
  });

  searchEl?.addEventListener('input', () => {
    ledgerSearch = searchEl.value;
    renderLedgerPage(getTransactions?.() || [], { onDeleteManual });
  });

  filterSel?.addEventListener('change', () => {
    ledgerActionFilter = filterSel.value;
    renderLedgerPage(getTransactions?.() || [], { onDeleteManual });
  });

  exportBtn?.addEventListener('click', () => {
    exportLedgerCsv(getTransactions?.() || []);
  });
}
