/**
 * Savings benchmark page: compares portfolio equity against Gold and Bank Certificate returns
 * using true DCA cash-flow timing (each deposit/withdrawal compounded from its actual date)
 * and FX-aware display currency conversion.
 */

import { STORAGE_KEYS } from '../config.js';
import { getLang, t } from '../i18n.js';
import { fetchGoldHistory, fetchSavingsRates } from '../services/marketData.js';
import { fmt, getBaseCurrency, getCurrency, storage } from '../utils.js';

let lastContext = null;

export function initSavingsPage() {
  const rateInput = document.getElementById('savingsCertRateInput');
  const savedRate = storage.get(STORAGE_KEYS.certRate);
  if (rateInput && savedRate !== null) {
    rateInput.value = savedRate;
  }

  document.getElementById('savingsRefreshBtn')?.addEventListener('click', () => {
    if (lastContext) {
      computeComparison(lastContext, true);
    }
  });

  rateInput?.addEventListener('input', () => {
    const rate = parseFloat(rateInput.value);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) return;
    rateInput.setCustomValidity('');
    storage.set(STORAGE_KEYS.certRate, rateInput.value);
    if (lastContext) computeComparison(lastContext, false);
  });
  rateInput?.addEventListener('change', () => {
    const rate = parseFloat(rateInput.value);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      rateInput.setCustomValidity(getLang() === 'ar' ? 'أدخل نسبة بين 0 و 100' : 'Enter a rate between 0 and 100');
      rateInput.reportValidity();
      return;
    }
    rateInput.setCustomValidity('');
    storage.set(STORAGE_KEYS.certRate, rateInput.value);
    if (lastContext) {
      computeComparison(lastContext, false);
    }
  });
}

export function renderSavingsPage(stats) {
  const noDataEl = document.getElementById('savingsNoDataState');
  const contentEl = document.getElementById('savingsContent');
  if (!noDataEl || !contentEl) return;

  const hasFlows = Array.isArray(stats.cashFlows) && stats.cashFlows.length > 0 && stats.netDeposits > 0;
  const usingDeposits = stats.netDeposits > 0;
  const capitalBase = usingDeposits ? stats.netDeposits : stats.totalCapitalDeployed;

  if (!capitalBase || capitalBase <= 0 || !stats.earliestDate) {
    lastContext = null;
    noDataEl.classList.remove('hidden');
    contentEl.classList.add('hidden');
    return;
  }

  const effectiveFlows = hasFlows
    ? stats.cashFlows
    : [{ date: stats.earliestDate, amount: capitalBase, type: 'deposit' }];

  lastContext = {
    capitalBase,
    cashFlows: effectiveFlows,
    netWorth: stats.netWorth,
    earliestDate: stats.earliestDate,
    usingDeposits,
    usedDca: hasFlows && effectiveFlows.length > 1,
  };

  noDataEl.classList.add('hidden');
  contentEl.classList.remove('hidden');

  document.getElementById('savingsPortfolioValue').textContent = fmt(stats.netWorth);
  const basisKey = lastContext.usedDca
    ? 'savingsSinceDca'
    : (usingDeposits ? 'savingsSince' : 'savingsSinceDeployed');
  document.getElementById('savingsPortfolioSub').textContent = t(basisKey, `\u2066${stats.earliestDate}\u2069`);

  computeComparison(lastContext, false);
}

function closestGoldPrice(points, targetMs) {
  let closest = points[0];
  let closestDiff = Math.abs(Date.parse(`${points[0].d}T00:00:00Z`) - targetMs);
  for (const p of points) {
    const diff = Math.abs(Date.parse(`${p.d}T00:00:00Z`) - targetMs);
    if (diff < closestDiff) {
      closest = p;
      closestDiff = diff;
    }
  }
  return Number(closest?.c);
}

async function computeComparison(ctx, forceRefresh) {
  const updatedEl = document.getElementById('savingsUpdatedAt');
  const goldValEl = document.getElementById('savingsGoldValue');
  const goldSubEl = document.getElementById('savingsGoldSub');
  const certValEl = document.getElementById('savingsCertValue');
  const certSubEl = document.getElementById('savingsCertSub');
  const rateInput = document.getElementById('savingsCertRateInput');

  const nowMs = Date.now();
  const startMs = Date.parse(`${ctx.earliestDate}T00:00:00Z`);
  const daysSince = Math.max(1, Math.round((nowMs - startMs) / 86400000));
  const yearsSince = daysSince / 365;
  const rawRate = parseFloat(rateInput?.value);
  if (!Number.isFinite(rawRate) || rawRate < 0 || rawRate > 100) {
    if (certValEl) certValEl.textContent = '—';
    if (certSubEl) {
      certSubEl.textContent = getLang() === 'ar' ? 'أدخل نسبة بنك صالحة بين 0% و 100%' : 'Enter a valid bank rate between 0% and 100%';
    }
    if (rateInput) {
      rateInput.setCustomValidity(getLang() === 'ar' ? 'أدخل نسبة بين 0 و 100' : 'Enter a rate between 0 and 100');
      rateInput.reportValidity();
    }
    return;
  }
  rateInput?.setCustomValidity('');
  const certRate = rawRate;

  // DCA compounding: each deposit adds compounded value, each withdrawal removes compounded value
  const certValue = ctx.cashFlows.reduce((sum, f) => {
    const flowMs = Date.parse(`${f.date}T00:00:00Z`);
    const yrs = Math.max(0, (nowMs - flowMs) / (365 * 86400000));
    return sum + f.amount * Math.pow(1 + certRate / 100, yrs);
  }, 0);

  if (certValEl) certValEl.textContent = fmt(certValue);
  if (certSubEl) {
    certSubEl.textContent = t(ctx.usedDca ? 'savingsCertMetaDca' : 'savingsCertMeta', certRate.toFixed(1), yearsSince.toFixed(2));
  }

  renderVerdict(ctx.netWorth, null, certValue, certRate);

  let rates;
  try {
    rates = await fetchSavingsRates(forceRefresh);
  } catch {
    if (goldValEl) goldValEl.textContent = '—';
    if (goldSubEl) goldSubEl.textContent = t('savingsFetchError');
    return;
  }

  if (!rates?.ok) {
    if (updatedEl) updatedEl.textContent = t('savingsFetchError');
    if (goldValEl) goldValEl.textContent = '—';
    if (goldSubEl) goldSubEl.textContent = t('savingsFetchError');
    return;
  }

  const timeLocale = getLang() === 'ar' ? 'ar-EG' : 'en-US';
  const timeStr = new Date(rates.fetchedAt).toLocaleTimeString(timeLocale, { hour: '2-digit', minute: '2-digit' });
  if (updatedEl) updatedEl.textContent = t('savingsUpdated', timeStr);

  const baseCurr = getBaseCurrency();
  const activeCurr = getCurrency();
  const usdToBase = baseCurr === 'USD' ? 1 : Number(rates.rates?.[baseCurr] || 0);
  if (!usdToBase || !Number.isFinite(usdToBase)) {
    if (goldValEl) goldValEl.textContent = '—';
    if (goldSubEl) goldSubEl.textContent = t('savingsFetchError');
    return;
  }

  try {
    const hist = await fetchGoldHistory(forceRefresh);
    const points = hist.points || [];
    if (!points.length) throw new Error('Empty history');

    let totalOz = 0;
    let totalInUsd = 0;
    for (const f of ctx.cashFlows) {
      const flowMs = Date.parse(`${f.date}T00:00:00Z`);
      const histUsd = closestGoldPrice(points, flowMs);
      if (!Number.isFinite(histUsd) || histUsd <= 0) throw new Error('Invalid historical close');
      const flowUsd = f.amount / usdToBase;
      totalOz += flowUsd / histUsd;
      if (f.amount > 0) totalInUsd += flowUsd;
    }

    const goldValueBase = Math.max(0, totalOz * rates.goldUsdPerOz * usdToBase);
    const avgEntryUsd = totalOz > 0 && totalInUsd > 0 ? totalInUsd / totalOz : null;

    if (goldValEl) goldValEl.textContent = fmt(goldValueBase);
    const oldest = points[0]?.d;
    const usedApprox = oldest && startMs < Date.parse(`${oldest}T00:00:00Z`);
    const usdToActive = activeCurr === 'USD' ? 1 : Number(rates.rates?.[activeCurr] || 0);
    const fxSuffix = activeCurr !== 'USD' && usdToActive > 0
      ? ` · ${t('savingsFxNote', `${activeCurr} ${usdToActive.toFixed(2)}`)}`
      : '';
    const entryNote = avgEntryUsd
      ? ` · ${getLang() === 'ar' ? `سعر البداية $${avgEntryUsd.toFixed(2)}` : `Start $${avgEntryUsd.toFixed(2)}/oz`}`
      : '';
    const goldMeta = usedApprox
      ? `\u2066$${rates.goldUsdPerOz.toFixed(2)}\u2069 · ${t('savingsApproxSince', `\u2066${oldest}\u2069`)}`
      : t(ctx.usedDca ? 'savingsGoldMetaDca' : 'savingsGoldMeta', rates.goldUsdPerOz.toFixed(2), yearsSince.toFixed(2));

    if (goldSubEl) {
      goldSubEl.textContent = `${goldMeta}${entryNote}${fxSuffix}`;
    }
    renderVerdict(ctx.netWorth, goldValueBase, certValue, certRate);
  } catch {
    if (goldValEl) goldValEl.textContent = '—';
    if (goldSubEl) goldSubEl.textContent = t('savingsFetchError');
  }
}

function renderVerdict(netWorth, goldValue, certValue, certRate) {
  const verdictEl = document.getElementById('savingsVerdict');
  if (!verdictEl) return;
  const parts = [];
  if (goldValue !== null && Number.isFinite(goldValue)) {
    const diff = netWorth - goldValue;
    parts.push(diff >= 0 ? t('savingsBeatGold', fmt(diff)) : t('savingsLoseGold', fmt(Math.abs(diff))));
  }
  const certDiff = netWorth - certValue;
  parts.push(
    certDiff >= 0
      ? t('savingsBeatCert', certRate.toFixed(1), fmt(certDiff))
      : t('savingsLoseCert', certRate.toFixed(1), fmt(Math.abs(certDiff)))
  );
  verdictEl.textContent = parts.join(' ');
}
