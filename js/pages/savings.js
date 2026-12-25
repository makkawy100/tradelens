/**
 * Savings benchmark page: compares portfolio equity against Gold and Bank Certificate returns
 * using the user's active display currency consistently.
 */

import { STORAGE_KEYS } from '../config.js';
import { getLang, t } from '../i18n.js';
import { fetchGoldHistory, fetchSavingsRates } from '../services/marketData.js';
import { fmt, getCurrency, storage } from '../utils.js';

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

  rateInput?.addEventListener('change', () => {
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

  const usingDeposits = stats.netDeposits > 0;
  const capitalBase = usingDeposits ? stats.netDeposits : stats.totalCapitalDeployed;

  if (!capitalBase || capitalBase <= 0 || !stats.earliestDate) {
    lastContext = null;
    noDataEl.classList.remove('hidden');
    contentEl.classList.add('hidden');
    return;
  }

  lastContext = {
    capitalBase,
    netWorth: stats.netWorth,
    earliestDate: stats.earliestDate,
    usingDeposits,
  };

  noDataEl.classList.add('hidden');
  contentEl.classList.remove('hidden');

  document.getElementById('savingsPortfolioValue').textContent = fmt(stats.netWorth);
  const basisKey = usingDeposits ? 'savingsSince' : 'savingsSinceDeployed';
  document.getElementById('savingsPortfolioSub').textContent = t(basisKey, stats.earliestDate);

  computeComparison(lastContext, false);
}

async function computeComparison(ctx, forceRefresh) {
  const updatedEl = document.getElementById('savingsUpdatedAt');
  const goldValEl = document.getElementById('savingsGoldValue');
  const goldSubEl = document.getElementById('savingsGoldSub');
  const certValEl = document.getElementById('savingsCertValue');
  const certSubEl = document.getElementById('savingsCertSub');
  const rateInput = document.getElementById('savingsCertRateInput');

  const startMs = Date.parse(`${ctx.earliestDate}T00:00:00Z`);
  const daysSince = Math.max(1, Math.round((Date.now() - startMs) / 86400000));
  const yearsSince = daysSince / 365;
  const certRate = Math.max(0, parseFloat(rateInput?.value) || 0);
  const certValue = ctx.capitalBase * Math.pow(1 + certRate / 100, yearsSince);

  if (certValEl) certValEl.textContent = fmt(certValue);
  if (certSubEl) certSubEl.textContent = `${certRate.toFixed(1)}% p.a. · ${yearsSince.toFixed(2)}y`;

  // Render verdict immediately with certificate baseline so UI never waits on network
  renderVerdict(ctx.netWorth, null, certValue, certRate);

  let rates;
  try {
    rates = await fetchSavingsRates(forceRefresh);
  } catch {
    if (goldValEl) goldValEl.textContent = '—';
    if (goldSubEl) goldSubEl.textContent = t('savingsFetchError');
    return;
  }

  if (!rates.ok) {
    if (updatedEl) updatedEl.textContent = t('savingsFetchError');
    if (goldValEl) goldValEl.textContent = '—';
    const detail = rates.goldErrDetail || rates.fxErrDetail || '';
    if (goldSubEl) goldSubEl.textContent = `${t('savingsFetchError')}${detail ? ` (${detail})` : ''}`;
    return;
  }

  const timeLocale = getLang() === 'ar' ? 'ar-EG' : 'en-US';
  const timeStr = new Date(rates.fetchedAt).toLocaleTimeString(timeLocale, { hour: '2-digit', minute: '2-digit' });
  if (updatedEl) updatedEl.textContent = t('savingsUpdated', timeStr);

  const activeCurrency = getCurrency();
  const usdToActive = activeCurrency === 'USD' ? 1 : (rates.rates?.[activeCurrency] || null);
  if (!usdToActive) {
    if (goldValEl) goldValEl.textContent = '—';
    if (goldSubEl) goldSubEl.textContent = `${t('savingsFetchError')} (no FX for ${activeCurrency})`;
    return;
  }

  try {
    const points = await fetchGoldHistory();
    let closest = points[0];
    let closestDiff = Math.abs(Date.parse(`${points[0].d}T00:00:00Z`) - startMs);
    for (const p of points) {
      const diff = Math.abs(Date.parse(`${p.d}T00:00:00Z`) - startMs);
      if (diff < closestDiff) {
        closest = p;
        closestDiff = diff;
      }
    }

    const histGoldUsd = Number(closest?.c);
    if (!Number.isFinite(histGoldUsd) || histGoldUsd <= 0) {
      throw new Error('Invalid historical close');
    }

    // Capital in active currency -> USD -> troy oz -> today USD -> active currency
    const unitsOz = (ctx.capitalBase / usdToActive) / histGoldUsd;
    const goldValueToday = unitsOz * rates.goldUsdPerOz * usdToActive;

    if (goldValEl) goldValEl.textContent = fmt(goldValueToday);
    const oldest = points[0]?.d;
    const usedApprox = oldest && startMs < Date.parse(`${oldest}T00:00:00Z`);
    const fxSuffix = activeCurrency !== 'USD' && rates.rates?.EGP && activeCurrency === 'EGP'
      ? ` · ${t('savingsFxNote', rates.rates.EGP.toFixed(2))}`
      : '';
    if (goldSubEl) {
      goldSubEl.textContent = usedApprox
        ? `$${rates.goldUsdPerOz.toFixed(2)}/oz · ${t('savingsApproxSince', oldest)}${fxSuffix}`
        : `$${rates.goldUsdPerOz.toFixed(2)}/oz · ${yearsSince.toFixed(2)}y${fxSuffix}`;
    }
    renderVerdict(ctx.netWorth, goldValueToday, certValue, certRate);
  } catch (err) {
    if (goldValEl) goldValEl.textContent = '—';
    if (goldSubEl) goldSubEl.textContent = `${t('savingsFetchError')} (${err?.message || 'error'})`;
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
