/**
 * Market data service (zero third-party CORS scrapers):
 * - Batched live EGX/US quotes via `/api/prices` (single TradingView scan per market) with `/api/price` fallback
 * - Preserves full quote metadata: `{ price, currency, changePct, updateMode, source, fetchedAt }`
 * - Gold spot/history + USD FX rates via `/api/rates` (with direct JSON fallback for static-only hosts)
 */

import { API_BASE, FX_CACHE_MS, GOLD_HISTORY_CACHE_MS, PRICE_CACHE_MS, SAVINGS_CACHE_MS, STORAGE_KEYS } from '../config.js';
import { setFxRates, storage } from '../utils.js';

const priceCache = new Map();

async function fetchWithTimeout(url, timeoutMs = 6000) {
  return fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
}

function normalizeQuote(data, fallbackSym) {
  const price = Number(data?.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  return {
    symbol: String(data.symbol || fallbackSym).toUpperCase(),
    price,
    currency: String(data.currency || (data.source === 'tradingview-egypt' ? 'EGP' : 'USD')).toUpperCase(),
    changePct: Number.isFinite(Number(data.changePct)) ? Number(data.changePct) : null,
    updateMode: String(data.updateMode || 'unknown'),
    source: String(data.source || 'api'),
    fetchedAt: Number(data.fetchedAt) || Date.now(),
  };
}

export async function fetchLiveQuotesBatch(symbols, { force = false } = {}) {
  const result = Object.create(null);
  const unique = [...new Set((symbols || []).map((s) => String(s || '').toUpperCase().trim()).filter(Boolean))];
  if (!unique.length) return result;

  const toFetch = [];
  const now = Date.now();
  for (const sym of unique) {
    const cached = priceCache.get(sym);
    if (!force && cached && (now - cached.fetchedAt) < PRICE_CACHE_MS) {
      result[sym] = cached.quote;
    } else {
      toFetch.push(sym);
    }
  }
  if (!toFetch.length) return result;

  if (!location.protocol.startsWith('http')) {
    toFetch.forEach((s) => { result[s] = null; });
    return result;
  }

  // 1) Preferred: batched `/api/prices`
  let batchWorked = false;
  try {
    const url = `${API_BASE}/api/prices?symbols=${encodeURIComponent(toFetch.join(','))}`;
    const res = await fetchWithTimeout(url, 8000);
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.quotes && typeof data.quotes === 'object') {
        batchWorked = true;
        for (const sym of toFetch) {
          const quote = normalizeQuote(data.quotes[sym], sym);
          priceCache.set(sym, { quote, fetchedAt: now });
          result[sym] = quote;
        }
      }
    }
  } catch {
    // Fall back to individual `/api/price`
  }

  if (batchWorked) return result;

  // 2) Compatibility fallback: per-symbol `/api/price`
  await Promise.allSettled(toFetch.map(async (sym) => {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/api/price?symbol=${encodeURIComponent(sym)}`, 6500);
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const quote = normalizeQuote(data, sym);
        priceCache.set(sym, { quote, fetchedAt: Date.now() });
        result[sym] = quote;
        return;
      }
    } catch {
      // leave null
    }
    priceCache.set(sym, { quote: null, fetchedAt: Date.now() });
    result[sym] = null;
  }));

  return result;
}

export async function fetchLivePrice(symbol, opts = {}) {
  const key = String(symbol || '').toUpperCase().trim();
  if (!key) return null;
  const map = await fetchLiveQuotesBatch([key], opts);
  return map[key] || null;
}

async function fetchDirectGoldSpot() {
  try {
    const r = await fetchWithTimeout('https://xaus.com/api/v1/spot?compact=1', 5500);
    if (r.ok) {
      const d = await r.json().catch(() => null);
      const price = Number(d?.spot_usd_oz || d?.xau?.price);
      if (Number.isFinite(price) && price > 0) return { goldUsdPerOz: price, goldSource: 'xaus.com' };
    }
  } catch { /* fallback below */ }

  try {
    const r = await fetchWithTimeout('https://api.gold-api.com/price/XAU', 5500);
    if (r.ok) {
      const d = await r.json().catch(() => null);
      const price = Number(d?.price);
      if (Number.isFinite(price) && price > 0) return { goldUsdPerOz: price, goldSource: 'gold-api.com' };
    }
  } catch { /* both failed */ }

  return { goldUsdPerOz: null, goldSource: null };
}

export async function ensureFxRates() {
  const cached = storage.getJson(STORAGE_KEYS.fxCache, null);
  if (cached?.rates && (Date.now() - (cached.fetchedAt || 0)) < FX_CACHE_MS) {
    setFxRates(cached.rates);
    return cached.rates;
  }
  const ratesObj = await fetchSavingsRates(false);
  return ratesObj?.rates || cached?.rates || null;
}

export async function fetchSavingsRates(force = false) {
  if (!force) {
    const cached = storage.getJson(STORAGE_KEYS.savingsRatesCache, null);
    if (cached && cached.ok && (Date.now() - cached.fetchedAt) < SAVINGS_CACHE_MS) {
      if (cached.rates) setFxRates(cached.rates);
      return cached;
    }
  }

  // 1) Prefer same-origin `/api/rates` (edge-cached + server fallback)
  if (location.protocol.startsWith('http')) {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/api/rates`, 7500);
      if (res.ok) {
        const raw = await res.json().catch(() => null);
        // Accept both worker shapes: {goldUsdPerOz, rates} and
        // {gold:{usdPerOz,source}, fx:{rates}} (live deployment).
        const d = raw ? {
          goldUsdPerOz: raw.goldUsdPerOz ?? raw.gold?.usdPerOz ?? null,
          goldSource: raw.goldSource ?? raw.gold?.source ?? null,
          rates: raw.rates ?? raw.fx?.rates ?? null,
          fetchedAt: raw.fetchedAt,
        } : null;
        if (d && (d.goldUsdPerOz || d.rates)) {
          if (d.rates) setFxRates(d.rates);
          const result = {
            goldUsdPerOz: d.goldUsdPerOz || null,
            goldSource: d.goldSource || null,
            rates: d.rates || null,
            fetchedAt: d.fetchedAt || Date.now(),
            ok: Boolean(d.goldUsdPerOz && d.rates),
            goldErrDetail: d.goldUsdPerOz ? null : 'Unavailable',
            fxErrDetail: d.rates ? null : 'Unavailable',
          };
          if (result.ok) storage.setJson(STORAGE_KEYS.savingsRatesCache, result);
          return result;
        }
      }
    } catch {
      // Static host fallback below
    }
  }

  // 2) Direct JSON fallback for static-only hosts (GitHub Pages)
  let fxErrDetail = null;
  const [gold, fxRes] = await Promise.all([
    fetchDirectGoldSpot(),
    fetchWithTimeout('https://open.er-api.com/v6/latest/USD', 6500)
      .then(async (r) => {
        if (!r.ok) {
          fxErrDetail = `HTTP ${r.status}`;
          return null;
        }
        return r.json().catch(() => null);
      })
      .catch((err) => {
        fxErrDetail = err?.message || 'Network error';
        return null;
      }),
  ]);

  const fxRates = fxRes?.rates || null;
  if (fxRates) setFxRates(fxRates);

  const result = {
    goldUsdPerOz: gold.goldUsdPerOz,
    goldSource: gold.goldSource,
    rates: fxRates,
    fetchedAt: Date.now(),
    ok: Boolean(gold.goldUsdPerOz && fxRates),
    goldErrDetail: gold.goldUsdPerOz ? null : 'Gold spot unavailable',
    fxErrDetail,
  };
  if (result.ok) storage.setJson(STORAGE_KEYS.savingsRatesCache, result);
  return result;
}

/** Normalise gold history points from either shape: {d,c} or {date,price}. */
export function normalizeGoldPoints(rawPoints) {
  if (!Array.isArray(rawPoints)) return [];
  return rawPoints
    .map((p) => ({ d: String(p?.d ?? p?.date ?? '').slice(0, 10), c: Number(p?.c ?? p?.price ?? p?.close) }))
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.d) && Number.isFinite(p.c) && p.c > 0)
    .sort((a, b) => a.d.localeCompare(b.d));
}

export async function fetchGoldHistory(force = false) {
  if (!force) {
    const cached = storage.getJson(STORAGE_KEYS.goldHistoryCache, null);
    if (cached?.points?.length && (Date.now() - cached.fetchedAt) < GOLD_HISTORY_CACHE_MS) {
      return cached;
    }
  }

  if (location.protocol.startsWith('http')) {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/api/rates?history=1`, 8500);
      if (res.ok) {
        const d = await res.json().catch(() => null);
        const points = normalizeGoldPoints(d?.points);
        if (points.length > 5) {
          const payload = { points, source: d.source || 'api', fetchedAt: Date.now() };
          storage.setJson(STORAGE_KEYS.goldHistoryCache, payload);
          return payload;
        }
      }
    } catch {
      // Static fallback below
    }
  }

  const res = await fetchWithTimeout('https://xaus.com/api/v1/history', 8000);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}${data?.error ? `: ${data.error}` : ''}`);
  }
  const points = normalizeGoldPoints(data?.points);
  if (!points.length) throw new Error('Empty gold history');
  const payload = { points, source: 'xaus.com', fetchedAt: Date.now() };
  storage.setJson(STORAGE_KEYS.goldHistoryCache, payload);
  return payload;
}
