/**
 * TradeLens main entry point: state coordination, routing, file handling, manual ledger,
 * FX-aware batched quotes, multi-turn AI chat, backup restore, and PWA registration.
 */

import {
  exportChartPng,
  renderFeeRatioChart,
  renderOtherCharts,
  renderProfitChart,
  renderWealthChart,
  resizeAllCharts,
} from './charts.js';
import { EPS, FREE_MODELS, INITIAL_TRADES_VISIBLE, MAX_CHAT_TURNS, MAX_CSV_BYTES, PAGE_TITLES, STORAGE_KEYS } from './config.js';
import { autoMapHeaders, buildTransactions, decodeCsvBuffer, hasRequiredMapping, parseCSV } from './csv.js';
import { analyzePortfolio } from './engine.js';
import { applyTranslations, getLang, setLang, t } from './i18n.js';
import { initHabitsPage, renderJournalHistory } from './pages/habits.js';
import { initLedgerPage, renderLedgerPage } from './pages/ledger.js';
import { initNotesPage, renderNotesList } from './pages/notes.js';
import { initProfilePage, syncProfileButtons } from './pages/profile.js';
import { initSavingsPage, renderSavingsPage } from './pages/savings.js';
import { exportPortfolioPdf } from './pdf.js';
import {
  AiNotConfiguredError,
  buildChatMessages,
  stripMarkdown,
  buildDeepAnalysisPrompt,
  extractJsonObject,
  requestAiCompletion,
} from './services/ai.js';
import { ensureFxRates, fetchLiveQuotesBatch } from './services/marketData.js';
import { enhanceAllSelects } from './ui/dropdown.js';
import { openColumnMappingModal, showConfirm } from './ui/modal.js';
import {
  applyLivePriceToUI,
  computeLiveUpnlTotal,
  computePortfolioValuation,
  exportCyclesCsv,
  renderAggregated,
  renderCompletedCycles,
  renderGreetingHero,
  renderInsights,
  renderKPIs,
  renderOpenPositions,
  renderProfileSummary,
} from './ui/render.js';
import { showToast } from './ui/toast.js';
import { getBaseCurrency, isFxFallbackActive, storage } from './utils.js';

const ICON_SUN = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
const ICON_MOON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/></svg>';

const state = {
  csvTransactions: [],
  manualTransactions: [],
  transactions: [],
  hasBalanceColumn: true,
  stats: null,
  liveQuotes: {},
  priceFetchRunId: 0,
  lastRiskSignature: '',
  filterMode: 'ALL',
  selectedAssets: [],
  tradesSearch: '',
  tradesStatus: 'all',
  tradesShowAll: false,
  cyclesSort: { key: 'endDate', dir: 'desc' },
  aggSort: { key: 'pnl', dir: 'desc' },
  profitRange: 'all',
  wealthRange: 'all',
  wealthMode: 'deposits',
  feeRatioRange: 'all',
  activePage: 'dashboard',
  aiBusy: false,
  chatBusy: false,
  chatHistory: [],
};

function mergeTransactions() {
  const merged = [...state.csvTransactions, ...state.manualTransactions];
  merged.sort((a, b) => a.timestamp - b.timestamp || a.originalIndex - b.originalIndex);
  state.transactions = merged;
}

// ── Theme & Language ──
function applyTheme(next) {
  const valid = next === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', valid);
  storage.set(STORAGE_KEYS.theme, valid);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', valid === 'light' ? '#f4f6f9' : '#0a0b0d');

  const btn = document.getElementById('themeToggle');
  if (btn) {
    btn.innerHTML = valid === 'dark'
      ? `${ICON_SUN}<span>${t('lightMode')}</span>`
      : `${ICON_MOON}<span>${t('darkMode')}</span>`;
  }
  syncProfileButtons();
}

function refreshModelSelectLabels() {
  const modelSelect = document.getElementById('modelSelect');
  if (!modelSelect) return;
  const isAr = getLang() === 'ar';
  Array.from(modelSelect.options).forEach((opt) => {
    const meta = FREE_MODELS.find((m) => m.id === opt.value);
    if (meta) opt.textContent = isAr && meta.labelAr ? meta.labelAr : meta.label;
  });
  modelSelect._cdController?.sync?.();
}

function refreshAllLabels() {
  applyTranslations();

  const langLabel = document.getElementById('langToggleLabel');
  if (langLabel) langLabel.textContent = getLang() === 'en' ? 'العربية' : 'English';

  // Must run AFTER updating langToggleLabel so #profileLangBtn stays in sync!
  applyTheme(document.documentElement.getAttribute('data-theme'));
  refreshModelSelectLabels();

  const crumb = document.getElementById('pageCrumb');
  if (crumb && PAGE_TITLES[state.activePage]) crumb.textContent = t(PAGE_TITLES[state.activePage]);

  const badge = document.getElementById('txCountBadge');
  if (badge && state.transactions.length) badge.textContent = t('txCount', state.transactions.length);

  const aiBtn = document.getElementById('askAiBtn');
  if (aiBtn && !state.aiBusy) {
    const hasAiResult = !document.getElementById('aiResponseContainer')?.classList.contains('hidden');
    aiBtn.textContent = t(hasAiResult ? 'aiReanalyze' : 'aiBtnText');
  }

  // Re-translate "AI not configured" card if currently visible
  const aiErrCard = document.querySelector('#aiResponseContainer [data-ai-err="not-configured"]');
  if (aiErrCard) {
    const h4 = aiErrCard.querySelector('h4');
    const p = aiErrCard.querySelector('p');
    if (h4) h4.textContent = t('aiNoKeyTitle');
    if (p) p.textContent = t('aiNoKeyMsg');
  }

  renderJournalHistory();
  renderNotesList();
  renderChatLog();
  syncSortHeaders();

  if (state.transactions.length) {
    recomputeAndRender({ fetchPrices: false });
  } else {
    renderEmptyDataViews();
  }
}

// ── Navigation ──
function switchPage(pageId) {
  if (!PAGE_TITLES[pageId]) pageId = 'dashboard';
  state.activePage = pageId;

  document.querySelectorAll('.app-page').forEach((p) => p.classList.remove('active'));
  document.getElementById(`page-${pageId}`)?.classList.add('active');

  document.querySelectorAll('.side-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.page === pageId);
  });

  const crumb = document.getElementById('pageCrumb');
  if (crumb) crumb.textContent = t(PAGE_TITLES[pageId]);

  storage.set(STORAGE_KEYS.activePage, pageId);

  document.getElementById('sidebar')?.classList.remove('mobile-open');
  document.getElementById('shellBackdrop')?.classList.remove('show');
  if (pageId === 'analytics') requestAnimationFrame(resizeAllCharts);
}

function renderEmptyDataViews() {
  document.getElementById('uploadHero')?.classList.remove('hidden');
  document.getElementById('dashboardData')?.classList.add('hidden');

  document.getElementById('uploadTriggerBtn')?.classList.add('hidden');
  document.getElementById('exportPdfBtn')?.classList.add('hidden');
  document.getElementById('clearDataBtn')?.classList.add('hidden');
  document.getElementById('txCountBadge')?.classList.add('hidden');

  document.getElementById('transactionsEmpty')?.classList.remove('hidden');
  document.getElementById('transactionsContent')?.classList.add('hidden');

  document.getElementById('analyticsEmpty')?.classList.remove('hidden');
  document.getElementById('analyticsContent')?.classList.add('hidden');

  renderLedgerPage([], { onDeleteManual: handleDeleteManualTx });
  renderOpenPositions({ assets: {} }, {}, false);
  renderSavingsPage({ netDeposits: 0, totalCapitalDeployed: 0, netWorth: 0, earliestDate: null, cashFlows: [] });
  renderProfileSummary(null);
}

// ── Asset Filter Chips ──
function populateAssetChips() {
  mergeTransactions();
  const container = document.getElementById('assetCheckboxes');
  if (!container) return;

  const uniqueAssets = [...new Set(state.transactions.filter((tx) => tx.symbol).map((tx) => tx.symbol.toUpperCase()))].sort();
  state.selectedAssets = state.selectedAssets.filter((s) => uniqueAssets.includes(s));

  container.textContent = '';
  uniqueAssets.forEach((sym) => {
    const label = document.createElement('label');
    label.className = 'asset-chip';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = sym;
    cb.checked = state.selectedAssets.includes(sym);
    cb.addEventListener('change', () => {
      if (cb.checked) {
        if (!state.selectedAssets.includes(sym)) state.selectedAssets.push(sym);
      } else {
        state.selectedAssets = state.selectedAssets.filter((x) => x !== sym);
      }
      recomputeAndRender({ fetchPrices: false });
    });
    label.append(cb, document.createTextNode(sym));
    container.appendChild(label);
  });
}

function updateWarningBanners(stats) {
  document.getElementById('syntheticCashNotice')?.classList.toggle('hidden', !stats.usingSyntheticCash);

  const fxBanner = document.getElementById('fxFallbackNotice');
  if (fxBanner) {
    const fallback = isFxFallbackActive();
    fxBanner.classList.toggle('hidden', !fallback);
    if (fallback) {
      const textEl = fxBanner.querySelector('span');
      if (textEl) textEl.textContent = t('fxFallbackNotice', getBaseCurrency());
    }
  }

  const warnBanner = document.getElementById('engineWarningNotice');
  if (warnBanner) {
    const unmatched = (stats.warnings || []).filter((w) => w.code === 'unmatched_sell');
    warnBanner.classList.toggle('hidden', !unmatched.length);
    if (unmatched.length) {
      const textEl = warnBanner.querySelector('span');
      if (textEl) textEl.textContent = t('unmatchedSellWarning', unmatched.length);
    }
  }
}

// ── Recompute & Render All Views ──
function recomputeAndRender({ fetchPrices = true } = {}) {
  mergeTransactions();
  if (!state.transactions.length) {
    renderEmptyDataViews();
    return;
  }

  document.getElementById('uploadHero')?.classList.add('hidden');
  document.getElementById('dashboardData')?.classList.remove('hidden');
  document.getElementById('uploadTriggerBtn')?.classList.remove('hidden');
  document.getElementById('exportPdfBtn')?.classList.remove('hidden');
  document.getElementById('clearDataBtn')?.classList.remove('hidden');

  const txBadge = document.getElementById('txCountBadge');
  if (txBadge) {
    txBadge.textContent = t('txCount', state.transactions.length);
    txBadge.classList.remove('hidden');
  }

  document.getElementById('transactionsEmpty')?.classList.add('hidden');
  document.getElementById('transactionsContent')?.classList.remove('hidden');
  document.getElementById('analyticsEmpty')?.classList.add('hidden');
  document.getElementById('analyticsContent')?.classList.remove('hidden');

  const stats = analyzePortfolio(state.transactions, {
    hasBalanceColumn: state.hasBalanceColumn,
    filterMode: state.filterMode,
    selectedAssets: state.selectedAssets,
  });
  state.stats = stats;

  updateWarningBanners(stats);

  const openAssets = Object.values(stats.assets).filter((s) => s.openQty > EPS);
  const currentLiveUpnl = fetchPrices ? 0 : computeLiveUpnlTotal(stats, state.liveQuotes);

  renderGreetingHero(stats, currentLiveUpnl);
  renderKPIs(stats, openAssets.length > 0);
  renderInsights(stats);
  renderCompletedCycles(stats.cycles, {
    search: state.tradesSearch,
    status: state.tradesStatus,
    sortKey: state.cyclesSort.key,
    sortDir: state.cyclesSort.dir,
    showAll: state.tradesShowAll,
  });
  renderAggregated(stats, state.liveQuotes, {
    sortKey: state.aggSort.key,
    sortDir: state.aggSort.dir,
  });
  renderOpenPositions(stats, state.liveQuotes, true);
  renderLedgerPage(state.transactions, { onDeleteManual: handleDeleteManualTx });
  renderProfileSummary(stats);
  const valuation = computePortfolioValuation(stats, state.liveQuotes);
  renderSavingsPage({ ...stats, netWorth: valuation.total });
  updateActiveFilterBanner();

  renderProfitChart(stats, state.profitRange);
  const todayIso = new Date().toISOString().slice(0, 10);
  renderWealthChart(
    { ...stats, dailyWealth: { ...stats.dailyWealth, [todayIso]: valuation.total } },
    state.wealthRange, state.wealthMode,
  );
  renderFeeRatioChart(stats, state.feeRatioRange);
  renderOtherCharts(stats);

  checkRiskAlerts(stats);

  if (fetchPrices) {
    loadLivePricesForOpenPositions(openAssets);
  } else if (openAssets.length) {
    const pendingCount = openAssets.filter((s) => state.liveQuotes[s.sym] === undefined).length;
    applyLivePriceToUI(stats, state.liveQuotes, { pendingCount, totalOpen: openAssets.length });
  }
}

async function loadLivePricesForOpenPositions(openAssets, { force = false } = {}) {
  if (!openAssets.length) return;
  const runId = ++state.priceFetchRunId;

  if (force) {
    openAssets.forEach((s) => { delete state.liveQuotes[s.sym]; });
  }
  applyLivePriceToUI(state.stats, state.liveQuotes, { pendingCount: openAssets.length, totalOpen: openAssets.length });

  const symbols = openAssets.map((s) => s.sym);
  const batch = await fetchLiveQuotesBatch(symbols, { force });
  if (runId !== state.priceFetchRunId) return;

  for (const sym of symbols) {
    state.liveQuotes[sym] = batch[sym] ?? null;
  }
  applyLivePriceToUI(state.stats, state.liveQuotes, { pendingCount: 0, totalOpen: openAssets.length });
  // Savings + Analytics must use the same cash + market-value total as the Dashboard.
  if (state.stats) {
    const valuation = computePortfolioValuation(state.stats, state.liveQuotes);
    renderSavingsPage({ ...state.stats, netWorth: valuation.total });
    const today = new Date().toISOString().slice(0, 10);
    renderWealthChart(
      { ...state.stats, dailyWealth: { ...state.stats.dailyWealth, [today]: valuation.total } },
      state.wealthRange, state.wealthMode,
    );
  }
}

function updateActiveFilterBanner() {
  const banner = document.getElementById('activeFilterBanner');
  const text = document.getElementById('activeFilterText');
  if (!banner || !text) return;
  const active = state.filterMode !== 'ALL';
  banner.classList.toggle('hidden', !active);
  if (active) {
    const names = state.selectedAssets.length ? state.selectedAssets.join(', ') : '—';
    text.textContent = t('activeFilterMsg', state.filterMode, names);
  }
}

function checkRiskAlerts(stats) {
  const alerts = [];
  if (stats.totalRealizedPnl > 0 && (stats.totalFees / stats.totalRealizedPnl) > 0.15) {
    const pct = ((stats.totalFees / stats.totalRealizedPnl) * 100).toFixed(1);
    alerts.push({ msg: t('alertHighFees', pct), key: `fees:${pct}` });
  }
  if (stats.openCost > 0) {
    Object.values(stats.assets).forEach((s) => {
      if (s.openCost > 0) {
        const share = (s.openCost / stats.openCost) * 100;
        if (share > 40) {
          alerts.push({ msg: t('alertConcentration', s.sym, share.toFixed(1)), key: `conc:${s.sym}:${Math.round(share)}` });
        }
      }
    });
  }
  const sig = alerts.map((a) => a.key).sort().join('|');
  if (!sig || sig === state.lastRiskSignature) return;
  state.lastRiskSignature = sig;
  alerts.forEach((a) => showToast(a.msg, 'warn', 4200));
}

// ── Manual Ledger Handlers ──
function handleAddManualTx(tx) {
  state.manualTransactions.push(tx);
  storage.setJson(STORAGE_KEYS.manualTx, state.manualTransactions);
  populateAssetChips();
  recomputeAndRender({ fetchPrices: true });
}

function handleDeleteManualTx(id) {
  state.manualTransactions = state.manualTransactions.filter((tx) => String(tx.id) !== String(id));
  storage.setJson(STORAGE_KEYS.manualTx, state.manualTransactions);
  showToast(t('ledgerDeleted'), 'success');
  populateAssetChips();
  recomputeAndRender({ fetchPrices: false });
}

// ── Sort Headers Sync ──
function syncSortHeaders() {
  document.querySelectorAll('th.sortable').forEach((th) => {
    th.classList.remove('sort-asc', 'sort-desc');
    const tbl = th.dataset.sortTable;
    const key = th.dataset.sortKey;
    const sortState = tbl === 'cycles' ? state.cyclesSort : state.aggSort;
    if (sortState.key === key) th.classList.add(sortState.dir === 'asc' ? 'sort-asc' : 'sort-desc');
  });
}

// ── CSV Import & Demo Statement ──
async function ingestCsvText(csvText, { persist = true, silentToast = false, successKey = 'importSuccess' } = {}) {
  const { headers, rows, rawHeaderLabels } = parseCSV(csvText);
  let mapping = autoMapHeaders(headers);

  if (!hasRequiredMapping(mapping, rows)) {
    mapping = await openColumnMappingModal({ headers, rawHeaderLabels, autoMap: mapping });
    if (!mapping) return false;
    storage.setJson(STORAGE_KEYS.mapping, mapping);
  }

  const parsed = buildTransactions(rows, mapping, headers, rawHeaderLabels);
  if (!parsed.transactions.length) {
    throw new Error(t('importNoValidTx'));
  }

  state.csvTransactions = parsed.transactions;
  state.hasBalanceColumn = parsed.hasBalanceColumn || state.manualTransactions.some((tx) => Number.isFinite(tx.balance));
  state.liveQuotes = {};
  state.lastRiskSignature = '';
  state.selectedAssets = [];
  state.filterMode = 'ALL';

  // Sync select UI without triggering a redundant double recomputeAndRender()
  const filterSelect = document.getElementById('filterMode');
  if (filterSelect) {
    filterSelect.value = 'ALL';
    filterSelect._cdController?.sync?.();
  }
  document.getElementById('assetCheckboxes')?.classList.add('hidden');
  document.getElementById('clearAssetsFilterBtn')?.classList.add('hidden');

  if (persist) {
    const savedOk = storage.set(STORAGE_KEYS.data, csvText);
    if (!savedOk) showToast(t('storageQuotaWarning'), 'warn', 5000);
  }

  populateAssetChips();
  recomputeAndRender({ fetchPrices: true });
  if (!silentToast) {
    const skipped = parsed.skippedRows + parsed.skippedCancelled;
    showToast(`${t(successKey)} ${t('importPreviewInfo', parsed.transactions.length, parsed.dateOrder.toUpperCase(), skipped)}`, 'success', 4200);
  }
  return true;
}

async function handleFile(file) {
  if (!file) return;
  const name = String(file.name || '').toLowerCase();
  if (name && !name.endsWith('.csv') && file.type !== 'text/csv') {
    showToast(t('invalidFileType'), 'error', 4500);
    return;
  }
  if (file.size > MAX_CSV_BYTES) {
    showToast(t('fileTooLarge'), 'error', 4500);
    return;
  }
  try {
    const buffer = await file.arrayBuffer();
    const { text } = decodeCsvBuffer(buffer);
    await ingestCsvText(text, { persist: true });
  } catch (err) {
    showToast(err?.message || t('importErrorRead'), 'error');
  }
}

// ── AI Analysis & Multi-Turn Persisted Chat ──
function renderChatLog() {
  const container = document.getElementById('chatMessages');
  if (!container) return;
  container.textContent = '';

  if (!state.chatHistory.length) {
    const msg = document.createElement('div');
    msg.className = 'chat-msg ai';
    msg.dataset.welcome = '1';
    msg.textContent = t('aiWelcome');
    container.appendChild(msg);
    return;
  }

  state.chatHistory.forEach((m) => {
    const div = document.createElement('div');
    div.className = `chat-msg ${m.role === 'user' ? 'user' : 'ai'}`;
    div.textContent = m.role === 'user' ? m.content : stripMarkdown(m.content);
    container.appendChild(div);
  });
  container.scrollTop = container.scrollHeight;
}

function appendChatMessage(role, text) {
  const container = document.getElementById('chatMessages');
  if (!container) return null;
  container.querySelector('[data-welcome="1"]')?.remove();
  const div = document.createElement('div');
  div.className = `chat-msg ${role}`;
  div.textContent = text;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  return div;
}

function renderAiError(container, err) {
  container.textContent = '';
  const card = document.createElement('div');
  const isNotConfigured = err instanceof AiNotConfiguredError;
  card.className = `insight-card ${isNotConfigured ? 'warn' : 'bad'}`;
  if (isNotConfigured) card.dataset.aiErr = 'not-configured';
  const title = document.createElement('h4');
  title.textContent = isNotConfigured ? t('aiNoKeyTitle') : t('aiFailed');
  const p = document.createElement('p');
  p.textContent = isNotConfigured ? t('aiNoKeyMsg') : (err?.message || 'Unknown error');
  card.append(title, p);
  container.appendChild(card);
}

async function handleDeepAnalysis() {
  if (state.aiBusy || !state.stats) return;
  const btn = document.getElementById('askAiBtn');
  const container = document.getElementById('aiResponseContainer');
  if (!btn || !container) return;

  state.aiBusy = true;
  btn.disabled = true;
  btn.textContent = t('aiLoading');
  container.classList.remove('hidden');
  container.innerHTML = `<div class="ai-dashboard-grid">
    <div class="skeleton ai-skeleton-box"></div>
    <div class="ai-cards-col">
      <div class="skeleton ai-skeleton-row"></div>
      <div class="skeleton ai-skeleton-row"></div>
      <div class="skeleton ai-skeleton-row"></div>
    </div>
  </div>`;

  try {
    const model = document.getElementById('modelSelect')?.value;
    const { score, messages } = buildDeepAnalysisPrompt(state.stats, getLang(), state.filterMode, state.selectedAssets, state.liveQuotes);
    const raw = await requestAiCompletion(model, messages, { jsonMode: true });
    const parsed = extractJsonObject(raw);

    container.textContent = '';
    const grid = document.createElement('div');
    grid.className = 'ai-dashboard-grid';

    const scoreCard = document.createElement('div');
    scoreCard.className = 'ai-score-card';
    const circle = document.createElement('div');
    circle.className = 'ai-score-circle';
    circle.style.color = score >= 50 ? 'var(--up-color)' : 'var(--down-color)';
    circle.style.borderColor = score >= 50 ? 'rgba(0, 217, 126, 0.35)' : 'rgba(255, 84, 87, 0.35)';
    circle.textContent = String(score);
    const scoreTitle = document.createElement('h4');
    scoreTitle.textContent = t('aiSysIdx');
    const scoreSub = document.createElement('p');
    scoreSub.className = 'roi-sub';
    scoreSub.textContent = t('aiRiskEff');
    scoreCard.append(circle, scoreTitle, scoreSub);

    const col = document.createElement('div');
    col.className = 'ai-cards-col';
    [
      { cls: 'verdict', heading: t('aiTruth'), body: parsed.harsh_truth },
      { cls: 'pattern', heading: t('aiPattern'), body: parsed.pattern_detected },
      { cls: 'advice', heading: t('aiAdvice'), body: parsed.actionable_advice },
    ].forEach((item) => {
      const box = document.createElement('div');
      box.className = `ai-insight-item ${item.cls}`;
      const h4 = document.createElement('h4');
      h4.textContent = item.heading;
      const p = document.createElement('p');
      p.textContent = String(item.body || '—');
      box.append(h4, p);
      col.appendChild(box);
    });

    grid.append(scoreCard, col);
    container.appendChild(grid);
    showToast(t('aiComplete'), 'success');
  } catch (err) {
    const friendly = /429|rate limit/i.test(err?.message || '')
      ? new Error(t('aiRateLimitMsg'))
      : (/timeout|timed out|aborted/i.test(err?.message || '') || err?.name === 'TimeoutError' || err?.name === 'AbortError')
        ? new Error(t('aiTimeoutMsg')) : err;
    renderAiError(container, friendly);
    if (!(err instanceof AiNotConfiguredError)) showToast(t('aiFailed'), 'error');
  } finally {
    state.aiBusy = false;
    btn.disabled = false;
    btn.textContent = t('aiReanalyze');
  }
}

async function handleChatSubmit(e) {
  e.preventDefault();
  if (state.chatBusy || !state.stats) return;
  const input = document.getElementById('chatInput');
  const sendBtn = document.getElementById('sendChatBtn');
  const text = (input?.value || '').trim();
  if (!text) return;

  input.value = '';
  appendChatMessage('user', text);
  const placeholder = appendChatMessage('ai', '…');

  state.chatBusy = true;
  if (sendBtn) sendBtn.disabled = true;

  const messages = buildChatMessages(state.stats, state.chatHistory, text, {
    filterMode: state.filterMode,
    selectedAssets: state.selectedAssets,
    liveQuotes: state.liveQuotes,
  });

  try {
    const model = document.getElementById('modelSelect')?.value;
    const reply = await requestAiCompletion(model, messages);
    if (placeholder) placeholder.textContent = stripMarkdown(reply);
    state.chatHistory.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
    state.chatHistory = state.chatHistory.slice(-MAX_CHAT_TURNS * 2);
    storage.setJson(STORAGE_KEYS.chatHistory, state.chatHistory);
  } catch (err) {
    if (placeholder) {
      placeholder.textContent = err instanceof AiNotConfiguredError ? t('aiNoKeyMsg') : (err?.message || t('aiFailed'));
    }
  } finally {
    state.chatBusy = false;
    if (sendBtn) sendBtn.disabled = false;
    const log = document.getElementById('chatMessages');
    if (log) log.scrollTop = log.scrollHeight;
  }
}

async function clearStatementData() {
  const ok = await showConfirm(t('clearAlert'));
  if (!ok) return;
  storage.remove(STORAGE_KEYS.data);
  storage.remove(STORAGE_KEYS.mapping);
  state.csvTransactions = [];
  state.liveQuotes = {};
  state.selectedAssets = [];
  state.lastRiskSignature = '';
  const container = document.getElementById('aiResponseContainer');
  if (container) {
    container.textContent = '';
    container.classList.add('hidden');
  }
  mergeTransactions();
  if (state.transactions.length) {
    populateAssetChips();
    recomputeAndRender({ fetchPrices: true });
  } else {
    state.stats = null;
    renderEmptyDataViews();
  }
}

// ── Wire Events & Hydrate ──
function initApp() {
  const savedLang = storage.get(STORAGE_KEYS.lang, 'en');
  setLang(savedLang);
  applyTheme(storage.get(STORAGE_KEYS.theme, 'dark'));

  const savedChat = storage.getJson(STORAGE_KEYS.chatHistory, []);
  state.chatHistory = Array.isArray(savedChat) ? savedChat.slice(-MAX_CHAT_TURNS * 2) : [];

  const savedManual = storage.getJson(STORAGE_KEYS.manualTx, []);
  state.manualTransactions = Array.isArray(savedManual) ? savedManual : [];

  // Populate AI model selector
  const modelSelect = document.getElementById('modelSelect');
  if (modelSelect) {
    FREE_MODELS.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      modelSelect.appendChild(opt);
    });
    const savedModel = storage.get(STORAGE_KEYS.preferredModel);
    if (savedModel && FREE_MODELS.some((m) => m.id === savedModel)) {
      modelSelect.value = savedModel;
    }
    modelSelect.addEventListener('change', () => storage.set(STORAGE_KEYS.preferredModel, modelSelect.value));
  }

  // Sidebar navigation
  document.querySelectorAll('.side-item, #sideUserBtn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!btn.dataset.page) return;
      switchPage(btn.dataset.page);
    });
  });
  document.querySelectorAll('.js-go-dashboard').forEach((btn) => {
    btn.addEventListener('click', () => switchPage('dashboard'));
  });
  document.getElementById('sidebarToggleBtn')?.addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar');
    if (window.innerWidth <= 900) {
      const open = !sidebar.classList.contains('mobile-open');
      sidebar.classList.toggle('mobile-open', open);
      document.getElementById('shellBackdrop')?.classList.toggle('show', open);
    } else {
      sidebar.classList.toggle('collapsed');
      storage.set(STORAGE_KEYS.sidebarCollapsed, sidebar.classList.contains('collapsed') ? '1' : '0');
    }
  });
  document.getElementById('shellBackdrop')?.addEventListener('click', () => {
    document.getElementById('sidebar')?.classList.remove('mobile-open');
    document.getElementById('shellBackdrop')?.classList.remove('show');
  });
  document.getElementById('sidebar')?.classList.remove('mobile-open');
  document.querySelectorAll('.side-item').forEach((el) => {
    const label = el.querySelector('.side-label')?.textContent?.trim();
    if (label) el.setAttribute('aria-label', label);
  });
  if (storage.get(STORAGE_KEYS.sidebarCollapsed) === '1' && window.innerWidth > 900) {
    document.getElementById('sidebar')?.classList.add('collapsed');
  }

  window.addEventListener('scroll', () => {
    document.getElementById('mainHeader')?.classList.toggle('scrolled', window.scrollY > 8);
  }, { passive: true });

  // Theme & Language toggles
  document.getElementById('themeToggle')?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    if (state.stats) {
      renderProfitChart(state.stats, state.profitRange);
      renderWealthChart(state.stats, state.wealthRange, state.wealthMode);
      renderFeeRatioChart(state.stats, state.feeRatioRange);
      renderOtherCharts(state.stats);
      renderAggregated(state.stats, state.liveQuotes, { sortKey: state.aggSort.key, sortDir: state.aggSort.dir });
    }
  });

  document.getElementById('langToggle')?.addEventListener('click', () => {
    const next = getLang() === 'en' ? 'ar' : 'en';
    setLang(next);
    storage.set(STORAGE_KEYS.lang, next);
    refreshAllLabels();
  });

  // Upload & Demo handlers
  const fileInput = document.getElementById('fileInput');
  const dropZone = document.getElementById('dropZone');
  dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('drag'); });
  dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('drag'));
  dropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag');
    if (e.dataTransfer.files?.length) handleFile(e.dataTransfer.files[0]);
  });
  fileInput?.addEventListener('change', (e) => {
    if (e.target.files?.length) handleFile(e.target.files[0]);
    e.target.value = '';
  });
  document.getElementById('uploadTriggerBtn')?.addEventListener('click', () => fileInput?.click());

  document.getElementById('loadDemoBtn')?.addEventListener('click', async () => {
    try {
      const res = await fetch('./sample-statement.csv');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      await ingestCsvText(text, { persist: true, successKey: 'demoLoaded' });
    } catch (err) {
      showToast(err?.message || 'Failed to load sample CSV', 'error');
    }
  });

  document.getElementById('exportPdfBtn')?.addEventListener('click', () => {
    exportPortfolioPdf(state.stats, state.liveQuotes);
  });
  document.getElementById('printReportBtn')?.addEventListener('click', () => window.print());
  document.getElementById('clearDataBtn')?.addEventListener('click', clearStatementData);

  // Round-trips CSV export & Chart PNG export buttons
  document.getElementById('exportCyclesCsvBtn')?.addEventListener('click', () => {
    if (!state.stats?.cycles?.length) {
      showToast(t('exportNoData'), 'error');
      return;
    }
    exportCyclesCsv(state.stats.cycles);
    showToast(t('csvExported'), 'success');
  });
  document.querySelectorAll('[data-export-chart]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (exportChartPng(btn.dataset.exportChart)) showToast(t('chartExported'), 'success');
    });
  });

  // Asset Filter controls
  document.getElementById('filterMode')?.addEventListener('change', (e) => {
    state.filterMode = e.target.value;
    const chips = document.getElementById('assetCheckboxes');
    const clearBtn = document.getElementById('clearAssetsFilterBtn');
    const showChips = state.filterMode !== 'ALL';
    chips?.classList.toggle('hidden', !showChips);
    clearBtn?.classList.toggle('hidden', !showChips);
    recomputeAndRender({ fetchPrices: false });
  });
  document.getElementById('activeFilterClearBtn')?.addEventListener('click', () => {
    state.filterMode = 'ALL';
    state.selectedAssets = [];
    const sel = document.getElementById('filterMode');
    if (sel) sel.value = 'ALL';
    document.getElementById('assetCheckboxes')?.classList.add('hidden');
    document.getElementById('clearAssetsFilterBtn')?.classList.add('hidden');
    document.querySelectorAll('#assetCheckboxes input[type="checkbox"]').forEach((cb) => { cb.checked = false; });
    recomputeAndRender({ fetchPrices: false });
  });
  document.getElementById('clearAssetsFilterBtn')?.addEventListener('click', () => {
    state.selectedAssets = [];
    document.querySelectorAll('#assetCheckboxes input[type="checkbox"]').forEach((cb) => { cb.checked = false; });
    recomputeAndRender({ fetchPrices: false });
  });

  // Chart range & mode buttons
  document.querySelectorAll('.p-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.p-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.profitRange = btn.dataset.range;
      if (state.stats) renderProfitChart(state.stats, state.profitRange);
    });
  });
  document.querySelectorAll('.t-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.t-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.wealthRange = btn.dataset.range;
      if (state.stats) renderWealthChart(state.stats, state.wealthRange, state.wealthMode);
    });
  });
  document.querySelectorAll('input[name="wealthMode"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      state.wealthMode = radio.value;
      if (state.stats) renderWealthChart(state.stats, state.wealthRange, state.wealthMode);
    });
  });
  document.querySelectorAll('.fr-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.fr-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.feeRatioRange = btn.dataset.range;
      if (state.stats) renderFeeRatioChart(state.stats, state.feeRatioRange);
    });
  });

  // Transactions table search / status / sort / show-all
  document.getElementById('tradesSearch')?.addEventListener('input', (e) => {
    state.tradesSearch = e.target.value;
    if (state.stats) {
      renderCompletedCycles(state.stats.cycles, {
        search: state.tradesSearch,
        status: state.tradesStatus,
        sortKey: state.cyclesSort.key,
        sortDir: state.cyclesSort.dir,
        showAll: state.tradesShowAll,
      });
    }
  });
  document.querySelectorAll('[data-trade-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-trade-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.tradesStatus = btn.dataset.tradeFilter;
      if (state.stats) {
        renderCompletedCycles(state.stats.cycles, {
          search: state.tradesSearch,
          status: state.tradesStatus,
          sortKey: state.cyclesSort.key,
          sortDir: state.cyclesSort.dir,
          showAll: state.tradesShowAll,
        });
      }
    });
  });
  document.getElementById('toggleAllTradesBtn')?.addEventListener('click', () => {
    state.tradesShowAll = !state.tradesShowAll;
    if (state.stats) {
      renderCompletedCycles(state.stats.cycles, {
        search: state.tradesSearch,
        status: state.tradesStatus,
        sortKey: state.cyclesSort.key,
        sortDir: state.cyclesSort.dir,
        showAll: state.tradesShowAll,
      });
    }
  });
  document.querySelectorAll('th.sortable').forEach((th) => {
    th.addEventListener('click', () => {
      const tbl = th.dataset.sortTable;
      const key = th.dataset.sortKey;
      const sObj = tbl === 'cycles' ? state.cyclesSort : state.aggSort;
      if (sObj.key === key) sObj.dir = sObj.dir === 'asc' ? 'desc' : 'asc';
      else {
        sObj.key = key;
        sObj.dir = key === 'symbol' || key === 'sym' ? 'asc' : 'desc';
      }
      syncSortHeaders();
      if (!state.stats) return;
      if (tbl === 'cycles') {
        renderCompletedCycles(state.stats.cycles, {
          search: state.tradesSearch,
          status: state.tradesStatus,
          sortKey: state.cyclesSort.key,
          sortDir: state.cyclesSort.dir,
          showAll: state.tradesShowAll,
        });
      } else {
        renderAggregated(state.stats, state.liveQuotes, { sortKey: state.aggSort.key, sortDir: state.aggSort.dir });
      }
    });
  });

  document.getElementById('refreshPricesBtn')?.addEventListener('click', () => {
    if (!state.stats) return;
    const openAssets = Object.values(state.stats.assets).filter((s) => s.openQty > EPS);
    loadLivePricesForOpenPositions(openAssets, { force: true });
  });

  // AI wiring
  document.getElementById('askAiBtn')?.addEventListener('click', handleDeepAnalysis);
  document.getElementById('chatForm')?.addEventListener('submit', handleChatSubmit);
  document.getElementById('clearChatBtn')?.addEventListener('click', () => {
    state.chatHistory = [];
    storage.remove(STORAGE_KEYS.chatHistory);
    renderChatLog();
  });

  // Initialize sub-pages
  initHabitsPage({
    onChange: () => {
      if (state.stats) renderOtherCharts(state.stats);
    },
  });
  initNotesPage();
  initSavingsPage();
  initLedgerPage({
    getTransactions: () => state.transactions,
    onAddManual: handleAddManualTx,
    onDeleteManual: handleDeleteManualTx,
  });
  initProfilePage({
    onCurrencyChange: () => {
      ensureFxRates().then(() => {
        if (state.stats) recomputeAndRender({ fetchPrices: false });
      });
      if (state.stats) recomputeAndRender({ fetchPrices: false });
    },
    onBaseCurrencyChange: () => {
      if (state.stats) recomputeAndRender({ fetchPrices: false });
    },
    onRestoreBackup: () => location.reload(),
    onNameChange: () => {
      if (state.stats) renderGreetingHero(state.stats, computeLiveUpnlTotal(state.stats, state.liveQuotes));
    },
    onClearStatement: clearStatementData,
    onResetAll: () => location.reload(),
  });

  enhanceAllSelects();
  refreshAllLabels();

  const savedPage = storage.get(STORAGE_KEYS.activePage, 'dashboard');
  switchPage(savedPage);

  // Hydrate FX rates in background so currency switching converts accurately everywhere
  ensureFxRates().then(() => {
    if (state.stats) recomputeAndRender({ fetchPrices: false });
  }).catch(() => {});

  // Hydrate saved CSV statement (plus any manual ledger entries)
  const savedCsv = storage.get(STORAGE_KEYS.data);
  if (savedCsv) {
    ingestCsvText(savedCsv, { persist: false, silentToast: true }).catch(() => {
      storage.remove(STORAGE_KEYS.data);
      mergeTransactions();
      if (state.transactions.length) {
        populateAssetChips();
        recomputeAndRender({ fetchPrices: true });
      } else {
        renderEmptyDataViews();
      }
    });
  } else if (state.manualTransactions.length) {
    populateAssetChips();
    recomputeAndRender({ fetchPrices: true });
  } else {
    renderEmptyDataViews();
  }

  // Register PWA Service Worker on HTTPS/localhost
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', initApp);
