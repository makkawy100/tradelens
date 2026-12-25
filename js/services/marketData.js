/**
 * Market data service:
 * - Live EGX stock prices via `/api/price` serverless proxy (preferred) with cached static fallbacks.
 * - Gold spot/history + USD FX rates for the Savings benchmark.
 */

import { API_BASE, PRICE_CACHE_MS, SAVINGS_CACHE_MS, STORAGE_KEYS } from '../config.js';
import { storage } from '../utils.js';

const priceCache = new Map();

async function fetchWithTimeout(url, timeoutMs = 5500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function extractTradingViewPrice(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const text = rawText.replace(/<[^>]+>/g, '\n');
  const patterns = [
    /current price of[^.]*?is\s+([\d,]+\.\d+)\s*EGP/i,
    /current price of[^.]*?is\s+([\d,]+\.\d+)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const price = parseFloat(m[1].replace(/,/g, ''));
      if (Number.isFinite(price) && price > 0) return price;
    }
  }
  return null;
}

export async function fetchLivePrice(symbol, { force = false } = {}) {
  const key = String(symbol || '').toUpperCase().trim();
  if (!key) return null;

  const cached = priceCache.get(key);
  if (!force && cached && (Date.now() - cached.fetchedAt) < PRICE_CACHE_MS) {
    return cached.price;
  }

  // 1) Prefer Cloudflare Worker proxy (live EGX JSON + zero CORS issues)
  if (location.protocol.startsWith('http')) {
    const endpoints = [`${API_BASE}/api/price?symbol=${encodeURIComponent(key)}`];
    if (location.hostname !== 'makkawy100.github.io') {
      endpoints.unshift(`/api/price?symbol=${encodeURIComponent(key)}`);
    }
    for (const ep of endpoints) {
      try {
        const res = await fetchWithTimeout(ep, 6500);
        if (res.ok) {
          const data = await res.json();
          if (Number.isFinite(data?.price) && data.price > 0) {
            priceCache.set(key, { price: data.price, fetchedAt: Date.now() });
            return data.price;
          }
        }
      } catch {
        // Try next endpoint / fallback
      }
    }
  }

  // 2) Static-host fallback proxies
  const tvUrl = `https://www.tradingview.com/symbols/EGX-${encodeURIComponent(key)}/`;
  const attempts = [
    { url: `https://api.allorigins.win/get?url=${encodeURIComponent(tvUrl)}`, json: true },
    { url: `https://corsproxy.io/?${encodeURIComponent(tvUrl)}`, json: false },
    { url: `https://r.jina.ai/${tvUrl}`, json: false },
  ];

  for (const attempt of attempts) {
    try {
      const res = await fetchWithTimeout(attempt.url, 5500);
      if (!res.ok) continue;
      const body = attempt.json ? (await res.json())?.contents : await res.text();
      const price = extractTradingViewPrice(body);
      if (price !== null) {
        priceCache.set(key, { price, fetchedAt: Date.now() });
        return price;
      }
    } catch {
      continue;
    }
  }

  return null;
}

export async function fetchSavingsRates(force = false) {
  if (!force) {
    const cached = storage.getJson(STORAGE_KEYS.savingsRatesCache, null);
    if (cached && cached.ok && (Date.now() - cached.fetchedAt) < SAVINGS_CACHE_MS) {
      return cached;
    }
  }

  let goldErrDetail = null;
  let fxErrDetail = null;

  const [goldRes, fxRes] = await Promise.allSettled([
    fetchWithTimeout('https://xaus.com/api/v1/spot?compact=1', 7000).then(async (r) => {
      const data = await r.json().catch(() => null);
      if (!r.ok) {
        goldErrDetail = `HTTP ${r.status}${data?.error ? `: ${data.error}` : ''}`;
        throw new Error(goldErrDetail);
      }
      return data;
    }),
    fetchWithTimeout('https://open.er-api.com/v6/latest/USD', 7000).then(async (r) => {
      const data = await r.json().catch(() => null);
      if (!r.ok) {
        fxErrDetail = `HTTP ${r.status}`;
        throw new Error(fxErrDetail);
      }
      return data;
    }),
  ]);

  let goldUsdPerOz = null;
  let fxRates = null;

  if (goldRes.status === 'fulfilled' && goldRes.value) {
    goldUsdPerOz = goldRes.value.spot_usd_oz || goldRes.value.xau?.price || null;
    if (!goldUsdPerOz) goldErrDetail = 'Unexpected spot format';
  } else if (!goldErrDetail) {
    goldErrDetail = goldRes.reason?.message || 'Network error';
  }

  if (fxRes.status === 'fulfilled' && fxRes.value?.rates) {
    fxRates = fxRes.value.rates;
  } else if (!fxErrDetail) {
    fxErrDetail = fxRes.reason?.message || 'Network error';
  }

  const result = {
    goldUsdPerOz,
    rates: fxRates,
    fetchedAt: Date.now(),
    ok: Boolean(goldUsdPerOz && fxRates),
    goldErrDetail,
    fxErrDetail,
  };

  if (result.ok) {
    storage.setJson(STORAGE_KEYS.savingsRatesCache, result);
  }
  return result;
}

export async function fetchGoldHistory() {
  const res = await fetchWithTimeout('https://xaus.com/api/v1/history', 8000);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}${data?.error ? `: ${data.error}` : ''}`);
  }
  const points = Array.isArray(data?.points) ? data.points : [];
  if (!points.length) throw new Error('Empty gold history');
  return points;
}
