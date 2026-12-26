/**
 * Pure DOM renderers for Greeting Hero, KPIs, Insights, Round Trips, Aggregated Table,
 * Open Positions, FX-safe live quote conversion, and formula-guarded CSV export.
 * All untrusted data is escaped or written via textContent.
 */

import { drawSparkline } from '../charts.js';
import { EPS, INITIAL_TRADES_VISIBLE, STORAGE_KEYS } from '../config.js';
import { getLang, t } from '../i18n.js';
import {
  animateValue,
  cancelValueAnimation,
  convertAmount,
  downloadBlob,
  escapeCsvCell,
  escapeHtml,
  fmt,
  fmtPct,
  fmtRaw,
  getBaseCurrency,
  getLocalIsoDate,
  slugId,
  storage,
} from '../utils.js';

export function resolveQuoteInBase(quote) {
  if (!quote || !Number.isFinite(quote.price) || quote.price <= 0) return null;
  const base = getBaseCurrency();
  const qCurr = String(quote.currency || base).toUpperCase();
  if (qCurr === base) return { priceBase: quote.price, rawText: fmt(quote.price), crossFxMissing: false };
  const converted = convertAmount(quote.price, qCurr, base);
  if (converted !== null) {
    return {
      priceBase: converted,
      rawText: `${fmt(converted)} (${fmtRaw(quote.price, qCurr)})`,
      crossFxMissing: false,
    };
  }
  return { priceBase: null, rawText: fmtRaw(quote.price, qCurr), crossFxMissing: true };
}

/**
 * Single portfolio valuation used by Dashboard, Savings and Analytics:
 * total = cash + market value of open positions (cost + unrealised P&L).
 * Positions without a live quote stay at cost and are counted in `unpriced`.
 */
export function computePortfolioValuation(stats, liveQuotes) {
  const open = Object.values(stats?.assets || {}).filter((s) => s.openQty > EPS);
  let market = 0; let cost = 0; let priced = 0;
  for (const s of open) {
    cost += s.openCost;
    const r = resolveQuoteInBase(liveQuotes?.[s.sym]);
    if (r && r.priceBase !== null) { market += r.priceBase * s.openQty; priced++; }
    else market += s.openCost;
  }
  const cash = stats?.filterMode === 'ALL' ? (stats.cash || 0) : 0;
  // Filtered view has no cash allocation: equity = market value of selected
  // open positions + realised P&L of the selected assets (closed-only assets
  // therefore show their realised result instead of 0).
  const total = stats?.filterMode === 'ALL' ? cash + market : market + (stats?.totalRealizedPnl || 0);
  return { cash, cost, market, upnl: market - cost, total,
           priced, unpriced: open.length - priced, openCount: open.length };
}

export function computeLiveUpnlTotal(stats, liveQuotes) {
  if (!stats?.assets) return 0;
  return Object.values(stats.assets)
    .filter((s) => s.openQty > EPS)
    .reduce((sum, s) => {
      const r = resolveQuoteInBase(liveQuotes?.[s.sym]);
      return r && r.priceBase !== null ? sum + (r.priceBase * s.openQty - s.openCost) : sum;
    }, 0);
}

export function renderGreetingHero(stats, liveUpnlTotal = 0) {
  const dateEl = document.getElementById('greetDate');
  const wordEl = document.getElementById('greetWord');
  const nameEl = document.getElementById('greetName');
  const eqEl = document.getElementById('greetEquity');
  const deltaEl = document.getElementById('greetDelta');
  const badgesEl = document.getElementById('heroBadges');

  const now = new Date();
  if (dateEl) {
    const locale = getLang() === 'ar' ? 'ar-EG' : 'en-US';
    dateEl.textContent = now.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase();
  }
  const hour = now.getHours();
  const greetKey = hour < 12 ? 'greetMorning' : (hour < 18 ? 'greetAfternoon' : 'greetEvening');
  if (wordEl) wordEl.textContent = t(greetKey);

  const savedName = (storage.get(STORAGE_KEYS.userName, '') || '').trim();
  if (nameEl) nameEl.textContent = savedName || (getLang() === 'ar' ? 'متداول' : 'Trader');

  syncSidebarUser();

  const effectiveEquity = stats.netWorth + liveUpnlTotal + (stats.filterMode === 'ALL' ? 0 : (stats.totalRealizedPnl || 0));
  if (eqEl) {
    eqEl.textContent = fmt(effectiveEquity);
    eqEl.title = eqEl.textContent;
  }

  if (deltaEl) {
    deltaEl.textContent = '';
    if (stats.filterMode === 'ALL' && stats.netDeposits > 0) {
      const delta = effectiveEquity - stats.netDeposits;
      const pct = (delta / stats.netDeposits) * 100;
      const spanVal = document.createElement('span');
      spanVal.className = delta >= 0 ? 'profit' : 'loss';
      spanVal.setAttribute('dir', 'ltr');
      spanVal.textContent = `${delta >= 0 ? '+' : ''}${fmt(delta)} (${fmtPct(pct)})`;
      const spanBase = document.createElement('span');
      spanBase.style.color = 'var(--text-muted)';
      spanBase.style.fontWeight = '600';
      spanBase.textContent = ` ${t('fromAmount', `\u2066${fmt(stats.netDeposits)}\u2069`)}`;
      deltaEl.append(spanVal, spanBase);
    }
  }

  if (badgesEl) {
    badgesEl.textContent = '';
    const pfStr = Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : '∞';
    const avgHoldStr = stats.cycles.length
      ? (Math.round(stats.avgHoldingDays) === 0 ? t('intradayTag') : t('daysShort', Math.round(stats.avgHoldingDays)))
      : '—';
    const makePill = (label, value) => {
      const pill = document.createElement('span');
      pill.className = 'hero-pill';
      pill.append(document.createTextNode(`${label}: `));
      const num = document.createElement('bdi');
      num.dir = 'ltr';
      num.style.direction = 'ltr';
      num.style.unicodeBidi = 'isolate';
      num.textContent = value;
      pill.appendChild(num);
      return pill;
    };
    const pills = [
      (() => { const p = document.createElement('span'); p.className = 'hero-pill'; p.textContent = t('badgeWinRate', `${stats.winRate.toFixed(1)}%`); return p; })(),
      (() => { const p = document.createElement('span'); p.className = 'hero-pill'; p.textContent = t('badgeProfitFactor', pfStr); return p; })(),
      (() => { const p = document.createElement('span'); p.className = 'hero-pill'; p.textContent = t('badgeCycles', stats.cycles.length); return p; })(),
      makePill(t('statExpectancy'), fmt(stats.expectancy || 0)),
      makePill(t('statMaxDd'), `${(stats.maxDrawdownPct || 0).toFixed(1)}%`),
      (() => { const p = document.createElement('span'); p.className = 'hero-pill'; p.textContent = `${t('statAvgHold')}: ${avgHoldStr}`; return p; })(),
    ];
    pills.forEach((p) => badgesEl.appendChild(p));
  }
}

export function syncSidebarUser() {
  const savedName = (storage.get(STORAGE_KEYS.userName, '') || '').trim();
  const display = savedName || t('sideUserDefault');
  const initial = (savedName || '?').charAt(0).toUpperCase();

  const sideName = document.getElementById('sideUserName');
  const sideAvatar = document.getElementById('sideUserAvatar');
  const profileAvatar = document.getElementById('profileAvatarLg');

  if (sideName) sideName.textContent = display;
  if (sideAvatar) sideAvatar.textContent = initial;
  if (profileAvatar) profileAvatar.textContent = initial;
}

export function renderKPIs(stats, hasOpenPositions) {
  const grid = document.getElementById('kpiGrid');
  if (!grid) return;

  const feeRatio = stats.totalRealizedPnl > 0
    ? `${((stats.totalFees / stats.totalRealizedPnl) * 100).toFixed(1)}%`
    : '—';

  const roiBase = stats.filterMode === 'ALL' ? stats.netDeposits : stats.costOfSold;
  const pnlRoi = roiBase > 0 ? (stats.totalRealizedPnl / roiBase) * 100 : null;
  const pnlRoiStr = pnlRoi !== null ? fmtPct(pnlRoi) : '—';
  const pnlColorClass = stats.totalRealizedPnl >= 0 ? 'trend-up' : 'trend-down';

  const kpi1 = stats.filterMode === 'ALL'
    ? `<div class="kpi-card">
         <div class="label">${escapeHtml(t('kpiNetWorth'))}</div>
         <div class="value" id="kpiNetWorthValue">—</div>
         <div class="sub" id="kpiNetWorthSub">${escapeHtml(t('kpiNetWorthSub', fmt(stats.cash), fmt(stats.openCost)))}</div>
       </div>`
    : `<div class="kpi-card">
         <div class="label">${escapeHtml(t('kpiAssetOpen'))}</div>
         <div class="value" id="kpiNetWorthValue">—</div>
         <div class="sub">${escapeHtml(t('kpiAssetOpenSub'))}</div>
       </div>`;

  const kpiDiv = stats.totalDividends > EPS
    ? `<div class="kpi-card accent-pos">
         <div class="label">${escapeHtml(t('kpiDividends'))}</div>
         <div class="value trend-up" id="kpiDivValue">—</div>
         <div class="sub">${escapeHtml(t('kpiDividendsSub', fmt(stats.totalReturn)))}</div>
       </div>`
    : '';

  const kpi5 = stats.filterMode === 'ALL'
    ? `<div class="kpi-card">
         <div class="label">${escapeHtml(t('kpiNetDeposits'))}</div>
         <div class="value trend-info" id="kpiDepValue">—</div>
         <div class="sub">${escapeHtml(t('kpiNetDepositsSub'))}</div>
       </div>`
    : `<div class="kpi-card">
         <div class="label">${escapeHtml(t('kpiTradesCount'))}</div>
         <div class="value trend-info" id="kpiDepValue">—</div>
         <div class="sub">${escapeHtml(t('roundTripsTitle'))}</div>
       </div>`;

  grid.innerHTML = `
    ${kpi1}
    <div class="kpi-card ${stats.totalRealizedPnl >= 0 ? 'accent-pos' : 'accent-neg'}">
      <div class="label">${escapeHtml(t('kpiPnl'))}</div>
      <div class="value ${pnlColorClass}" id="kpiPnlValue">—</div>
      <div class="sub">${escapeHtml(t('kpiPnlSub'))} <strong class="${pnlColorClass}"><bdi dir="ltr">(${escapeHtml(pnlRoiStr)})</bdi></strong></div>
    </div>
    ${kpiDiv}
    <div class="kpi-card">
      <div class="label">${escapeHtml(t('kpiFees'))}</div>
      <div class="value trend-warn" id="kpiFeesValue">—</div>
      <div class="sub">${escapeHtml(t('kpiFeesSub'))}<br><strong class="trend-warn">${escapeHtml(t('kpiFeeRatio', feeRatio))}</strong></div>
    </div>
    <div class="kpi-card">
      <div class="label">${escapeHtml(t('kpiUpnl'))}</div>
      <div class="value" id="kpiUpnlValue">${hasOpenPositions ? escapeHtml(t('upnlFetching')) : '—'}</div>
      <div class="sub" id="kpiUpnlSub">${escapeHtml(hasOpenPositions ? t('kpiUpnlSub') : t('kpiUpnlNoneSub'))}</div>
    </div>
    ${kpi5}
  `;

  animateValue(document.getElementById('kpiNetWorthValue'), stats.netWorth, { isCurrency: true });
  animateValue(document.getElementById('kpiPnlValue'), stats.totalRealizedPnl, { isCurrency: true });
  if (stats.totalDividends > EPS) {
    animateValue(document.getElementById('kpiDivValue'), stats.totalDividends, { isCurrency: true });
  }
  animateValue(document.getElementById('kpiFeesValue'), stats.totalFees, { isCurrency: true });
  if (stats.filterMode === 'ALL') {
    animateValue(document.getElementById('kpiDepValue'), stats.netDeposits, { isCurrency: true });
  } else {
    animateValue(document.getElementById('kpiDepValue'), stats.cycles.length, { isCurrency: false });
  }

  const upnlValEl = document.getElementById('kpiUpnlValue');
  if (upnlValEl && hasOpenPositions) {
    upnlValEl.className = 'value upnl-loading';
  }
}

export function applyLivePriceToUI(stats, liveQuotes, { pendingCount = 0, totalOpen = 0 } = {}) {
  const openAssets = Object.values(stats.assets).filter((s) => s.openQty > EPS);
  let totalUpnl = 0;
  let anyFailed = false;
  let anySuccess = false;

  openAssets.forEach((s) => {
    const quote = liveQuotes?.[s.sym];
    const resolved = resolveQuoteInBase(quote);
    const hasPrice = Boolean(resolved && resolved.priceBase !== null);
    const upnl = hasPrice ? (resolved.priceBase * s.openQty - s.openCost) : null;
    const pct = hasPrice && s.openCost > 0 ? (upnl / s.openCost) * 100 : 0;

    if (hasPrice) {
      totalUpnl += upnl;
      anySuccess = true;
    } else if (quote === null || resolved?.crossFxMissing) {
      anyFailed = true;
    }

    document.querySelectorAll(`[data-upnl-sym="${CSS.escape(s.sym)}"]`).forEach((cell) => {
      if (quote === undefined) {
        cell.className = 'num upnl-loading';
        cell.textContent = t('upnlFetching');
      } else if (hasPrice) {
        cell.className = `num ${upnl >= 0 ? 'upnl-pos' : 'upnl-neg'}`;
        cell.textContent = `${fmt(upnl)} (${fmtPct(pct)})`;
      } else {
        cell.className = 'num upnl-na';
        cell.textContent = resolved?.crossFxMissing ? 'FX N/A' : t('upnlNa');
      }
    });

    document.querySelectorAll(`[data-live-price-sym="${CSS.escape(s.sym)}"]`).forEach((cell) => {
      cell.textContent = '';
      if (quote === undefined) {
        cell.textContent = '…';
      } else if (resolved) {
        const pxSpan = document.createElement('span');
        pxSpan.textContent = resolved.rawText;
        cell.appendChild(pxSpan);
        if (Number.isFinite(quote.changePct)) {
          const chg = document.createElement('span');
          chg.className = `day-chg ${quote.changePct >= 0 ? 'profit' : 'loss'}`;
          chg.textContent = ` ${fmtPct(quote.changePct)}`;
          cell.appendChild(chg);
        }
        cell.title = `${quote.source} · ${quote.updateMode}`;
      } else {
        cell.textContent = t('upnlNa');
      }
    });
  });

  const upnlValEl = document.getElementById('kpiUpnlValue');
  const upnlSubEl = document.getElementById('kpiUpnlSub');
  const netWorthEl = document.getElementById('kpiNetWorthValue');
  const netWorthSubEl = document.getElementById('kpiNetWorthSub');
  const posFootUpnl = document.getElementById('openPosFootUpnl');
  const posFootMarket = document.getElementById('openPosFootMarket');
  let totalMarket = 0; let totalCostAll = 0;
  openAssets.forEach((s) => {
    totalCostAll += s.openCost;
    const r = resolveQuoteInBase(liveQuotes?.[s.sym]);
    const mv = r && r.priceBase !== null ? r.priceBase * s.openQty : null;
    if (mv !== null) totalMarket += mv;
    document.querySelectorAll(`[data-market-sym="${CSS.escape(s.sym)}"]`).forEach((cell) => {
      cell.textContent = mv !== null ? fmt(mv) : (liveQuotes?.[s.sym] === undefined ? '…' : t('upnlNa'));
    });
  });

  if (totalOpen === 0) return;

  if (pendingCount > 0) {
    if (upnlSubEl) upnlSubEl.textContent = `${t('kpiUpnlSub')} (${totalOpen - pendingCount}/${totalOpen})`;
    return;
  }

  if (upnlValEl) {
    if (!anySuccess && anyFailed) {
      upnlValEl.className = 'value upnl-na';
      upnlValEl.textContent = t('upnlNa');
    } else {
      upnlValEl.className = `value ${totalUpnl >= 0 ? 'trend-up' : 'trend-down'}`;
      upnlValEl.textContent = fmt(totalUpnl);
      upnlValEl.title = upnlValEl.textContent;
    }
  }
  if (upnlSubEl) {
    upnlSubEl.textContent = anyFailed ? `${t('kpiUpnlSub')} · ${t('upnlNa')}` : t('kpiUpnlSub');
  }
  if (posFootUpnl) {
    posFootUpnl.className = `num ${anySuccess ? (totalUpnl >= 0 ? 'profit' : 'loss') : 'upnl-na'}`;
    const pctAll = totalCostAll > 0 ? (totalUpnl / totalCostAll) * 100 : 0;
    posFootUpnl.textContent = anySuccess ? `${fmt(totalUpnl)} (${fmtPct(pctAll)})` : t('upnlNa');
  }
  if (posFootMarket) posFootMarket.textContent = anySuccess ? fmt(totalMarket) : t('upnlNa');

  if (anySuccess) {
    const liveTotal = stats.netWorth + totalUpnl + (stats.filterMode === 'ALL' ? 0 : (stats.totalRealizedPnl || 0));
    if (netWorthEl) {
      cancelValueAnimation(netWorthEl);
      netWorthEl.textContent = fmt(liveTotal);
      netWorthEl.title = netWorthEl.textContent;
    }
    if (netWorthSubEl) {
      const sign = totalUpnl >= 0 ? '+' : '';
      netWorthSubEl.textContent = `${t('kpiNetWorthSub', fmt(stats.cash), fmt(stats.openCost))} · ${sign}${fmt(totalUpnl)}`;
    }
    renderGreetingHero(stats, totalUpnl);
  }
}

export function renderInsights(stats) {
  const grid = document.getElementById('notesGrid');
  if (!grid) return;

  const assets = Object.values(stats.assets || {});
  if (!assets.length) {
    grid.innerHTML = '';
    return;
  }

  const iconTrophy = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4"/><path d="M7 4h10v5a5 5 0 01-10 0V4z"/><path d="M17 5h2a2 2 0 012 2 4 4 0 01-4 4M7 5H5a2 2 0 00-2 2 4 4 0 004 4"/></svg>';
  const iconDown = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 18l-9.5-9.5-5 5L1 6"/><path d="M17 18h6v-6"/></svg>';
  const iconWarn = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>';
  const iconInfo = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>';

  const formatInsightAmount = (key, amount) => {
    const token = '__TL_AMOUNT__';
    return escapeHtml(t(key, token)).replace(token, `<bdi dir="ltr" class="bidi-num">${escapeHtml(amount)}</bdi>`);
  };

  const parts = [];
  const best = assets.reduce((m, s) => (s.pnl > m.pnl ? s : m), { pnl: -Infinity });
  if (best.pnl > 0) {
    parts.push(`<div class="insight-card good"><h4>${iconTrophy}${escapeHtml(t('inBest', best.sym))}</h4><p>${formatInsightAmount('inBestSub', fmt(best.pnl))}</p></div>`);
  }

  const worst = assets.reduce((m, s) => (s.pnl < m.pnl ? s : m), { pnl: Infinity });
  if (worst.pnl < 0) {
    parts.push(`<div class="insight-card bad"><h4>${iconDown}${escapeHtml(t('inWorst', worst.sym))}</h4><p>${formatInsightAmount('inWorstSub', fmt(worst.pnl))}</p></div>`);
  }

  if (stats.totalRealizedPnl > 0 && (stats.totalFees / stats.totalRealizedPnl) > 0.15) {
    const ratio = ((stats.totalFees / stats.totalRealizedPnl) * 100).toFixed(1);
    parts.push(`<div class="insight-card warn"><h4>${iconWarn}${escapeHtml(t('inWarn'))}</h4><p>${escapeHtml(t('inWarnSub', fmt(stats.totalFees), ratio))}</p></div>`);
  } else {
    parts.push(`<div class="insight-card info"><h4>${iconInfo}${escapeHtml(t('inInfo'))}</h4><p>${escapeHtml(t('inInfoSub', fmt(stats.totalFees)))}</p></div>`);
  }

  parts.push(`<div class="insight-card info"><h4>${iconInfo}${escapeHtml(t('statExpectancy'))}</h4><p>${escapeHtml(`${fmt(stats.expectancy || 0)} · ${t('statAvgWin')}: ${fmt(stats.avgWin || 0)} · ${t('statAvgLoss')}: ${fmt(stats.avgLoss || 0)}`)}</p></div>`);

  grid.innerHTML = parts.join('');
}

export function exportCyclesCsv(cycles = []) {
  if (!cycles.length) return;
  const header = ['Open Date', 'Close Date', 'Symbol', 'Qty', 'Cost', 'Revenue', 'Fees', 'PNL', 'ROI %', 'Holding Days', 'Partial'];
  const lines = [
    header.join(','),
    ...cycles.map((c) => [
      c.startDate, c.endDate, c.symbol, c.qty, c.cost.toFixed(2), c.rev.toFixed(2),
      c.fees.toFixed(2), c.pnl.toFixed(2), c.roi.toFixed(2), c.holdingDays, c.isPartial ? 'yes' : 'no',
    ].map(escapeCsvCell).join(',')),
  ];
  downloadBlob(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `tradelens-round-trips-${getLocalIsoDate()}.csv`);
}

export function renderCompletedCycles(cycles, { search = '', status = 'all', sortKey = 'endDate', sortDir = 'desc', showAll = false } = {}) {
  const tbody = document.getElementById('individualTradesBody');
  const countLabel = document.getElementById('tradesCountLabel');
  const toggleBtn = document.getElementById('toggleAllTradesBtn');
  if (!tbody) return;

  const q = search.trim().toUpperCase();
  const filtered = cycles.filter((c) => {
    if (status === 'closed' && c.isPartial) return false;
    if (status === 'partial' && !c.isPartial) return false;
    if (q && !c.symbol.toUpperCase().includes(q)) return false;
    return true;
  });

  filtered.sort((a, b) => {
    const av = a[sortKey];
    const bv = b[sortKey];
    let cmp = 0;
    if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
    else cmp = String(av).localeCompare(String(bv));
    return sortDir === 'asc' ? cmp : -cmp;
  });

  const visible = showAll ? filtered : filtered.slice(0, INITIAL_TRADES_VISIBLE);
  if (countLabel) countLabel.textContent = t('showingCount', visible.length, filtered.length || cycles.length);

  if (toggleBtn) {
    if (filtered.length > INITIAL_TRADES_VISIBLE) {
      toggleBtn.classList.remove('hidden');
      toggleBtn.textContent = showAll ? t('showLessTrades', INITIAL_TRADES_VISIBLE) : t('showAllTrades', filtered.length);
    } else {
      toggleBtn.classList.add('hidden');
    }
  }

  if (!visible.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:24px;">${escapeHtml(t('noMatches'))}</td></tr>`;
    return;
  }

  tbody.innerHTML = visible.map((c) => {
    const cls = c.pnl > 0.01 ? 'profit' : (c.pnl < -0.01 ? 'loss' : '');
    const roiStr = c.cost > 0 ? fmtPct(c.roi) : '—';
    const badge = c.isPartial ? `<span class="badge-partial">${escapeHtml(t('partialTag'))}</span>` : '';
    const dayTag = c.holdingDays === 0 ? `<span class="badge-partial">${escapeHtml(t('intradayTag'))}</span>` : '';
    return `<tr>
      <td>${escapeHtml(c.startDate)}</td>
      <td>${escapeHtml(c.endDate)}</td>
      <td><span class="ticker">${escapeHtml(c.symbol)}</span>${badge}${dayTag}</td>
      <td class="num">${c.qty.toLocaleString('en-US', { maximumFractionDigits: 4 })}</td>
      <td class="num">${escapeHtml(fmt(c.cost))}</td>
      <td class="num">${escapeHtml(fmt(c.rev))}</td>
      <td class="num fees-text">${escapeHtml(fmt(c.fees))}</td>
      <td class="num ${cls}">${escapeHtml(fmt(c.pnl))} <span class="roi-sub">(${escapeHtml(roiStr)})</span></td>
    </tr>`;
  }).join('');
}

export function renderAggregated(stats, liveQuotes = {}, { sortKey = 'pnl', sortDir = 'desc' } = {}) {
  const tbody = document.getElementById('stocksBody');
  const tfoot = document.getElementById('stocksFoot');
  if (!tbody || !tfoot) return;

  const sorted = Object.values(stats.assets || {}).sort((a, b) => {
    const av = a[sortKey];
    const bv = b[sortKey];
    const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
    return sortDir === 'asc' ? cmp : -cmp;
  });

  tbody.innerHTML = sorted.map((s) => {
    const cls = s.pnl > 0.01 ? 'profit' : (s.pnl < -0.01 ? 'loss' : '');
    const roiStr = s.totalCostOfSold > 0 ? fmtPct(s.roi) : '—';
    const openHtml = s.openQty > EPS
      ? `<span class="open-badge">${escapeHtml(t('openBadgeStr', s.openQty.toLocaleString('en-US', { maximumFractionDigits: 2 })))}</span><span class="open-cost-sub">${escapeHtml(t('costStr', fmt(s.openCost)))}</span>`
      : `<span class="roi-sub">${escapeHtml(t('closedStr'))}</span>`;

    const quote = liveQuotes?.[s.sym];
    const resolved = resolveQuoteInBase(quote);
    let upnlHtml = `<span class="upnl-na">${escapeHtml(t('upnlNa'))}</span>`;
    let upnlCls = 'num upnl-na';
    if (s.openQty > EPS) {
      if (quote === undefined) {
        upnlHtml = escapeHtml(t('upnlFetching'));
        upnlCls = 'num upnl-loading';
      } else if (resolved && resolved.priceBase !== null) {
        const upnl = resolved.priceBase * s.openQty - s.openCost;
        const pct = s.openCost > 0 ? (upnl / s.openCost) * 100 : 0;
        upnlHtml = escapeHtml(`${fmt(upnl)} (${fmtPct(pct)})`);
        upnlCls = `num ${upnl >= 0 ? 'upnl-pos' : 'upnl-neg'}`;
      } else if (resolved?.crossFxMissing) {
        upnlHtml = 'FX N/A';
      }
    }

    const upnlAttr = s.openQty > EPS ? ` data-upnl-sym="${escapeHtml(s.sym)}"` : '';
    return `<tr>
      <td>
        <span class="ticker">${escapeHtml(s.sym)}</span>
        <canvas class="spark-canvas" id="spark-${escapeHtml(slugId(s.sym))}"></canvas>
      </td>
      <td class="num">${escapeHtml(fmt(s.totalBuyCost))}</td>
      <td class="num">${escapeHtml(fmt(s.totalSellValue))}</td>
      <td class="num fees-text">${escapeHtml(fmt(s.fees))}</td>
      <td class="num ${cls}">${escapeHtml(fmt(s.pnl))}</td>
      <td class="num ${cls}">${escapeHtml(roiStr)}</td>
      <td class="num">${openHtml}</td>
      <td class="${upnlCls}"${upnlAttr}>${upnlHtml}</td>
    </tr>`;
  }).join('');

  if (sorted.length) {
    const totBuy = sorted.reduce((a, s) => a + s.totalBuyCost, 0);
    const totSell = sorted.reduce((a, s) => a + s.totalSellValue, 0);
    const totFees = sorted.reduce((a, s) => a + s.fees, 0);
    const totPnl = sorted.reduce((a, s) => a + s.pnl, 0);
    const totSoldCost = sorted.reduce((a, s) => a + s.totalCostOfSold, 0);
    const totRoi = totSoldCost > 0 ? fmtPct((totPnl / totSoldCost) * 100) : '—';
    const totCls = totPnl > 0.01 ? 'profit' : (totPnl < -0.01 ? 'loss' : '');

    tfoot.innerHTML = `<tr>
      <td>${escapeHtml(t('totalLabel'))}</td>
      <td class="num">${escapeHtml(fmt(totBuy))}</td>
      <td class="num">${escapeHtml(fmt(totSell))}</td>
      <td class="num fees-text">${escapeHtml(fmt(totFees))}</td>
      <td class="num ${totCls}">${escapeHtml(fmt(totPnl))}</td>
      <td class="num ${totCls}">${escapeHtml(totRoi)}</td>
      <td class="num"></td>
      <td class="num"></td>
    </tr>`;
  } else {
    tfoot.innerHTML = '';
  }

  sorted.forEach((s) => {
    const series = (stats.cycles || [])
      .filter((c) => c.symbol === s.sym)
      .sort((a, b) => a.endDate.localeCompare(b.endDate))
      .map((c) => c.pnl);
    drawSparkline(s.sym, series);
  });
}

export function renderOpenPositions(stats, liveQuotes = {}, hasAnyTx = false) {
  const emptyEl = document.getElementById('openPositionsEmpty');
  const contentEl = document.getElementById('openPositionsContent');
  const emptyTitle = document.getElementById('openPositionsEmptyTitle');
  const emptySub = document.getElementById('openPositionsEmptySub');
  const dashBtn = document.getElementById('openPosDashboardBtn');
  const tbody = document.getElementById('openPositionsBody');
  const tfoot = document.getElementById('openPositionsFoot');
  if (!tbody || !emptyEl || !contentEl) return;

  const openRows = Object.values(stats.assets || {})
    .filter((s) => s.openQty > EPS)
    .sort((a, b) => b.openCost - a.openCost);

  if (!hasAnyTx || !openRows.length) {
    contentEl.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    if (emptyTitle) emptyTitle.textContent = hasAnyTx ? t('noOpenPositionsTitle') : t('noDataTitle');
    if (emptySub) emptySub.textContent = hasAnyTx ? t('noOpenPositionsSub') : t('noDataSub');
    dashBtn?.classList.toggle('hidden', hasAnyTx);
    return;
  }

  emptyEl.classList.add('hidden');
  contentEl.classList.remove('hidden');

  const totalCost = openRows.reduce((acc, s) => acc + s.openCost, 0);

  tbody.innerHTML = openRows.map((s) => {
    const avgCost = s.openCost / s.openQty;
    const weight = totalCost > 0 ? (s.openCost / totalCost) * 100 : 0;
    const quote = liveQuotes?.[s.sym];
    const resolved = resolveQuoteInBase(quote);
    const hasLp = Boolean(resolved && resolved.priceBase !== null);
    const upnl = hasLp ? (resolved.priceBase * s.openQty - s.openCost) : null;
    const pct = hasLp && s.openCost > 0 ? (upnl / s.openCost) * 100 : 0;
    const chgHtml = resolved && Number.isFinite(quote?.changePct)
      ? ` <span class="day-chg ${quote.changePct >= 0 ? 'profit' : 'loss'}">${escapeHtml(fmtPct(quote.changePct))}</span>`
      : '';

    return `<tr>
      <td><span class="ticker">${escapeHtml(s.sym)}</span></td>
      <td class="num">${s.openQty.toLocaleString('en-US', { maximumFractionDigits: 4 })}</td>
      <td class="num">${escapeHtml(fmt(avgCost))}</td>
      <td class="num">${escapeHtml(fmt(s.openCost))}</td>
      <td class="num">
        <div class="weight-cell">
          <span>${weight.toFixed(1)}%</span>
          <div class="weight-bar"><div class="weight-bar-fill" style="width:${Math.min(100, weight).toFixed(1)}%"></div></div>
        </div>
      </td>
      <td class="num" data-market-sym="${escapeHtml(s.sym)}">${hasLp ? escapeHtml(fmt(resolved.priceBase * s.openQty)) : (quote === undefined ? '…' : escapeHtml(t('upnlNa')))}</td>
      <td class="num" data-live-price-sym="${escapeHtml(s.sym)}">${quote === undefined ? '…' : (resolved ? `${escapeHtml(resolved.rawText)}${chgHtml}` : escapeHtml(t('upnlNa')))}</td>
      <td class="num ${quote === undefined ? 'upnl-loading' : (hasLp ? (upnl >= 0 ? 'upnl-pos' : 'upnl-neg') : 'upnl-na')}" data-upnl-sym="${escapeHtml(s.sym)}">${quote === undefined ? escapeHtml(t('upnlFetching')) : (hasLp ? escapeHtml(`${fmt(upnl)} (${fmtPct(pct)})`) : escapeHtml(resolved?.crossFxMissing ? 'FX N/A' : t('upnlNa')))}</td>
    </tr>`;
  }).join('');

  if (tfoot) {
    tfoot.innerHTML = `<tr>
      <td>${escapeHtml(t('totalLabel'))}</td>
      <td class="num"></td>
      <td class="num"></td>
      <td class="num">${escapeHtml(fmt(totalCost))}</td>
      <td class="num">100.0%</td>
      <td class="num" id="openPosFootMarket">—</td>
      <td class="num"></td>
      <td class="num upnl-na" id="openPosFootUpnl">—</td>
    </tr>`;
  }
}

export function renderProfileSummary(stats) {
  const emptyEl = document.getElementById('profileSummaryEmpty');
  const gridEl = document.getElementById('profileStatsGrid');
  if (!emptyEl || !gridEl) return;

  if (!stats?.cycles?.length) {
    gridEl.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    return;
  }
  gridEl.classList.remove('hidden');
  emptyEl.classList.add('hidden');

  const pnlEl = document.getElementById('profileTotalPnl');
  const txEl = document.getElementById('profileTotalTx');
  const winEl = document.getElementById('profileWinRate');
  const pfEl = document.getElementById('profileProfitFactor');

  if (pnlEl) {
    pnlEl.textContent = fmt(stats.totalRealizedPnl);
    pnlEl.className = `profile-stat-value ${stats.totalRealizedPnl >= 0 ? 'profit' : 'loss'}`;
  }
  if (txEl) txEl.textContent = String(stats.cycles.length);
  if (winEl) winEl.textContent = `${stats.winRate.toFixed(1)}%`;
  if (pfEl) pfEl.textContent = Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : '∞';
}
