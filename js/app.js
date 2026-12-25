/**
 * TradeLens main entry point: state coordination, routing, file handling, AI wiring, and hydration.
 */

import { renderFeeRatioChart, renderOtherCharts, renderProfitChart, renderWealthChart, resizeAllCharts } from './charts.js';
import { EPS, FREE_MODELS, INITIAL_TRADES_VISIBLE, PAGE_TITLES, STORAGE_KEYS } from './config.js';
import { autoMapHeaders, buildTransactions, hasRequiredMapping, parseCSV } from './csv.js';
import { analyzePortfolio } from './engine.js';
import { applyTranslations, getLang, setLang, t } from './i18n.js';
import { initHabitsPage, renderJournalHistory } from './pages/habits.js';
import { initNotesPage, renderNotesList } from './pages/notes.js';
import { initProfilePage, syncProfileButtons } from './pages/profile.js';
import { initSavingsPage, renderSavingsPage } from './pages/savings.js';
import { exportPortfolioPdf } from './pdf.js';
import { AiNotConfiguredError, buildDeepAnalysisPrompt, requestAiCompletion } from './services/ai.js';
import { fetchLivePrice } from './services/marketData.js';
import { enhanceAllSelects } from './ui/dropdown.js';
import { openColumnMappingModal, showConfirm } from './ui/modal.js';
import {
  applyLivePriceToUI,
  renderAggregated,
  renderCompletedCycles,
  renderGreetingHero,
  renderInsights,
  renderKPIs,
  renderOpenPositions,
  renderProfileSummary,
} from './ui/render.js';
import { showToast } from './ui/toast.js';
import { fmt, storage } from './utils.js';

const ICON_SUN = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
const ICON_MOON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/></svg>';

const state = {
  transactions: [],
  hasBalanceColumn: true,
  stats: null,
  livePrices: {},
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
};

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

function refreshAllLabels() {
  applyTranslations();
  applyTheme(document.documentElement.getAttribute('data-theme'));

  const langLabel = document.getElementById('langToggleLabel');
  if (langLabel) langLabel.textContent = getLang() === 'en' ? 'العربية' : 'English';

  const crumb = document.getElementById('pageCrumb');
  if (crumb && PAGE_TITLES[state.activePage]) crumb.textContent = t(PAGE_TITLES[state.activePage]);

  const badge = document.getElementById('txCountBadge');
  if (badge && state.transactions.length) badge.textContent = t('txCount', state.transactions.length);

  renderJournalHistory();
  renderNotesList();
  resetChatWelcomeIfEmpty();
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

  renderOpenPositions({ assets: {} }, {}, false);
  renderSavingsPage({ netDeposits: 0, totalCapitalDeployed: 0, netWorth: 0, earliestDate: null });
  renderProfileSummary(null);
}

// ── Asset Filter Chips ──
function populateAssetChips() {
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

// ── Recompute & Render All Views ──
function recomputeAndRender({ fetchPrices = true } = {}) {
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

  document.getElementById('syntheticCashNotice')?.classList.toggle('hidden', !stats.usingSyntheticCash);

  const openAssets = Object.values(stats.assets).filter((s) => s.openQty > EPS);
  const currentLiveUpnl = openAssets.reduce((sum, s) => {
    const lp = state.livePrices[s.sym];
    return Number.isFinite(lp) && lp > 0 ? sum + (lp * s.openQty - s.openCost) : sum;
  }, 0);

  renderGreetingHero(stats, fetchPrices ? 0 : currentLiveUpnl);
  renderKPIs(stats, openAssets.length > 0);
  renderInsights(stats);
  renderCompletedCycles(stats.cycles, {
    search: state.tradesSearch,
    status: state.tradesStatus,
    sortKey: state.cyclesSort.key,
    sortDir: state.cyclesSort.dir,
    showAll: state.tradesShowAll,
  });
  renderAggregated(stats, state.livePrices, {
    sortKey: state.aggSort.key,
    sortDir: state.aggSort.dir,
  });
  renderOpenPositions(stats, state.livePrices, true);
  renderProfileSummary(stats);
  renderSavingsPage(stats);

  renderProfitChart(stats, state.profitRange);
  renderWealthChart(stats, state.wealthRange, state.wealthMode);
  renderFeeRatioChart(stats, state.feeRatioRange);
  renderOtherCharts(stats);

  checkRiskAlerts(stats);

  if (fetchPrices) {
    loadLivePricesForOpenPositions(openAssets);
  } else if (openAssets.length) {
    const pendingCount = openAssets.filter((s) => state.livePrices[s.sym] === undefined).length;
    applyLivePriceToUI(stats, state.livePrices, { pendingCount, totalOpen: openAssets.length });
  }
}

async function loadLivePricesForOpenPositions(openAssets, { force = false } = {}) {
  if (!openAssets.length) return;
  const runId = ++state.priceFetchRunId;
  let pending = openAssets.length;

  if (force) {
    openAssets.forEach((s) => { delete state.livePrices[s.sym]; });
    applyLivePriceToUI(state.stats, state.livePrices, { pendingCount: pending, totalOpen: openAssets.length });
  }

  await Promise.all(openAssets.map(async (s) => {
    const price = await fetchLivePrice(s.sym, { force });
    if (runId !== state.priceFetchRunId) return; // superseded by newer filter/import
    state.livePrices[s.sym] = price;
    pending -= 1;
    applyLivePriceToUI(state.stats, state.livePrices, { pendingCount: pending, totalOpen: openAssets.length });
  }));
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

  const { transactions, hasBalanceColumn } = buildTransactions(rows, mapping, headers);
  if (!transactions.length) {
    throw new Error(t('importNoValidTx'));
  }

  state.transactions = transactions;
  state.hasBalanceColumn = hasBalanceColumn;
  state.livePrices = {};
  state.lastRiskSignature = '';
  state.selectedAssets = [];
  state.filterMode = 'ALL';
  const filterSelect = document.getElementById('filterMode');
  if (filterSelect) {
    filterSelect.value = 'ALL';
    filterSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }

  if (persist) {
    storage.set(STORAGE_KEYS.data, csvText);
  }

  populateAssetChips();
  recomputeAndRender({ fetchPrices: true });
  if (!silentToast) showToast(t(successKey), 'success');
  return true;
}

function handleFile(file) {
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      await ingestCsvText(String(e.target.result || ''), { persist: true });
    } catch (err) {
      showToast(err?.message || t('importErrorRead'), 'error');
    }
  };
  reader.onerror = () => showToast(t('importErrorRead'), 'error');
  reader.readAsText(file);
}

// ── AI Analysis & Chat (Safe DOM rendering, in-flight guards) ──
function resetChatWelcomeIfEmpty() {
  const container = document.getElementById('chatMessages');
  if (!container) return;
  if (!container.children.length || (container.children.length === 1 && container.firstElementChild?.dataset.welcome === '1')) {
    container.textContent = '';
    const msg = document.createElement('div');
    msg.className = 'chat-msg ai';
    msg.dataset.welcome = '1';
    msg.textContent = t('aiWelcome');
    container.appendChild(msg);
  }
}

function appendChatMessage(role, text) {
  const container = document.getElementById('chatMessages');
  if (!container) return null;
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
  card.className = `insight-card ${err instanceof AiNotConfiguredError ? 'warn' : 'bad'}`;
  const title = document.createElement('h4');
  title.textContent = err instanceof AiNotConfiguredError ? t('aiNoKeyTitle') : t('aiFailed');
  const p = document.createElement('p');
  p.textContent = err instanceof AiNotConfiguredError ? t('aiNoKeyMsg') : (err?.message || 'Unknown error');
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
    const { score, messages } = buildDeepAnalysisPrompt(state.stats, getLang(), state.filterMode, state.selectedAssets);
    let raw = await requestAiCompletion(model, messages);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) raw = jsonMatch[0];
    const parsed = JSON.parse(raw);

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
    renderAiError(container, err);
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

  const assetsSummary = Object.values(state.stats.assets || {})
    .map((a) => `[${a.sym}: PNL=${a.pnl.toFixed(2)}, OpenQty=${a.openQty.toFixed(2)}, Fees=${a.fees.toFixed(2)}]`)
    .join(', ');

  const focus = state.filterMode === 'ALL'
    ? 'Entire portfolio'
    : `${state.filterMode} (${state.selectedAssets.join(', ')})`;

  const prompt = `You are TradeLens, a concise financial portfolio analyst. Reply in the EXACT SAME language as the user's question. Context: ${focus}. Realized PNL: ${fmt(state.stats.totalRealizedPnl)}, Total Fees: ${fmt(state.stats.totalFees)}, Win Rate: ${state.stats.winRate.toFixed(1)}%, Holdings: ${assetsSummary || 'None'}. User question: "${text}"`;

  try {
    const model = document.getElementById('modelSelect')?.value;
    const reply = await requestAiCompletion(model, [{ role: 'user', content: prompt }]);
    if (placeholder) placeholder.textContent = reply;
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
  state.transactions = [];
  state.stats = null;
  state.livePrices = {};
  state.selectedAssets = [];
  state.lastRiskSignature = '';
  const container = document.getElementById('aiResponseContainer');
  if (container) {
    container.textContent = '';
    container.classList.add('hidden');
  }
  renderEmptyDataViews();
}

// ── Wire Events & Hydrate ──
function initApp() {
  // Restore persisted theme & language BEFORE rendering UI
  const savedLang = storage.get(STORAGE_KEYS.lang, 'en');
  setLang(savedLang);
  applyTheme(storage.get(STORAGE_KEYS.theme, 'dark'));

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
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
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
  if (storage.get(STORAGE_KEYS.sidebarCollapsed) === '1' && window.innerWidth > 900) {
    document.getElementById('sidebar')?.classList.add('collapsed');
  }

  // Sticky topbar shadow on scroll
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
      renderAggregated(state.stats, state.livePrices, { sortKey: state.aggSort.key, sortDir: state.aggSort.dir });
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
    exportPortfolioPdf(state.stats, state.livePrices);
  });
  document.getElementById('clearDataBtn')?.addEventListener('click', clearStatementData);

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
        renderAggregated(state.stats, state.livePrices, { sortKey: state.aggSort.key, sortDir: state.aggSort.dir });
      }
    });
  });

  // Refresh live prices button on Open Positions
  document.getElementById('refreshPricesBtn')?.addEventListener('click', () => {
    if (!state.stats) return;
    const openAssets = Object.values(state.stats.assets).filter((s) => s.openQty > EPS);
    loadLivePricesForOpenPositions(openAssets, { force: true });
  });

  // AI wiring
  document.getElementById('askAiBtn')?.addEventListener('click', handleDeepAnalysis);
  document.getElementById('chatForm')?.addEventListener('submit', handleChatSubmit);
  document.getElementById('clearChatBtn')?.addEventListener('click', () => {
    const container = document.getElementById('chatMessages');
    if (container) container.textContent = '';
    resetChatWelcomeIfEmpty();
  });

  // Initialize sub-pages
  initHabitsPage();
  initNotesPage();
  initSavingsPage();
  initProfilePage({
    onCurrencyChange: () => {
      if (state.stats) recomputeAndRender({ fetchPrices: false });
    },
    onNameChange: () => {
      if (state.stats) renderGreetingHero(state.stats);
    },
    onClearStatement: clearStatementData,
    onResetAll: () => location.reload(),
  });

  enhanceAllSelects();
  refreshAllLabels();

  // Restore last active page safely
  const savedPage = storage.get(STORAGE_KEYS.activePage, 'dashboard');
  switchPage(savedPage);

  // Hydrate saved CSV statement
  const savedCsv = storage.get(STORAGE_KEYS.data);
  if (savedCsv) {
    ingestCsvText(savedCsv, { persist: false, silentToast: true }).catch(() => {
      storage.remove(STORAGE_KEYS.data);
      renderEmptyDataViews();
    });
  } else {
    renderEmptyDataViews();
  }
}

document.addEventListener('DOMContentLoaded', initApp);
