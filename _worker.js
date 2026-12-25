/**
 * Cloudflare Pages Advanced Mode Worker (`_worker.js`).
 * Uses TradingView Scanner API for fresh EGX prices (Yahoo `.CA` is frozen since 2024!),
 * with freshness-checked global fallback for US/international tickers.
 */

const ALLOWED_MODELS = [
  'openrouter/free',
  'google/gemma-4-26b-a4b-it:free',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3.5-super-vl:free',
];
const ALLOWED_SET = new Set(ALLOWED_MODELS);

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

async function fetchTradingViewScanner(market, ticker) {
  const res = await fetch(`https://scanner.tradingview.com/${market}/scan`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (compatible; TradeLens/2.0)',
      Origin: 'https://www.tradingview.com',
      Referer: 'https://www.tradingview.com/',
    },
    body: JSON.stringify({
      symbols: { tickers: [ticker], query: { types: [] } },
      columns: ['name', 'close', 'change', 'currency', 'update_mode'],
    }),
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const row = data?.data?.[0]?.d;
  const price = Number(row?.[1]);
  if (!Number.isFinite(price) || price <= 0) return null;
  return {
    symbol: String(row[0] || ticker.split(':')[1] || ticker),
    price,
    changePct: Number.isFinite(Number(row[2])) ? Number(row[2]) : null,
    currency: String(row[3] || 'EGP'),
    updateMode: String(row[4] || 'unknown'),
    source: `tradingview-${market}`,
    fetchedAt: Date.now(),
  };
}

async function fetchYahooFresh(symbol) {
  // Only accept Yahoo quotes whose regularMarketTime is within the last 14 days
  // (prevents stale frozen feeds such as Yahoo `.CA` stuck in July 2024).
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeLens/2.0)', Accept: 'application/json' },
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const meta = data?.chart?.result?.[0]?.meta;
  const price = Number(meta?.regularMarketPrice);
  const marketTimeMs = Number(meta?.regularMarketTime) * 1000;
  const maxStaleMs = 14 * 86400 * 1000;
  if (!Number.isFinite(price) || price <= 0) return null;
  if (!Number.isFinite(marketTimeMs) || (Date.now() - marketTimeMs) > maxStaleMs) return null;
  return {
    symbol,
    price,
    currency: meta.currency || 'USD',
    marketTime: new Date(marketTimeMs).toISOString(),
    source: 'yahoo',
    fetchedAt: Date.now(),
  };
}

async function handlePrice(url) {
  const raw = (url.searchParams.get('symbol') || '').trim().toUpperCase();
  if (!/^[A-Z0-9._:-]{1,16}$/.test(raw)) {
    return json({ error: 'Invalid ticker symbol.' }, 400);
  }
  const cleanSym = raw.replace(/^[A-Z]+:/, '').replace(/\.(CA|EGX)$/, '');
  const marketHint = (url.searchParams.get('market') || 'auto').toLowerCase();

  try {
    // 1) Try EGX via TradingView Scanner API (fresh live JSON, ~15m delayed streaming)
    if (marketHint === 'egx' || marketHint === 'auto') {
      const egx = await fetchTradingViewScanner('egypt', `EGX:${cleanSym}`);
      if (egx) return json(egx, 200, 60);
    }

    // 2) Try US exchanges (NASDAQ / NYSE / AMEX) via TradingView Scanner API
    if (marketHint === 'us' || marketHint === 'auto') {
      for (const ex of ['NASDAQ', 'NYSE', 'AMEX']) {
        const us = await fetchTradingViewScanner('america', `${ex}:${cleanSym}`);
        if (us) return json(us, 200, 60);
      }
      // 3) Fallback to Yahoo Finance ONLY if regularMarketTime is fresh (< 14 days old)
      const yahoo = await fetchYahooFresh(cleanSym);
      if (yahoo) return json(yahoo, 200, 60);
    }

    return json({ error: 'Live price not found for symbol.' }, 404);
  } catch (err) {
    console.error(JSON.stringify({ event: 'price_error', symbol: raw, message: err?.message }));
    return json({ error: 'Price lookup failed.' }, 502);
  }
}

async function handleAi(request, env, url) {
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return json({ code: 'NOT_CONFIGURED', error: 'AI service is not configured.' }, 503);
  }
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 32768) return json({ error: 'Payload too large.' }, 413);

  let payload;
  try { payload = await request.json(); } catch { return json({ error: 'Invalid JSON body.' }, 400); }

  const messages = Array.isArray(payload?.messages) ? payload.messages : null;
  if (!messages || !messages.length || messages.length > 10) return json({ error: 'Invalid messages array.' }, 400);

  const clean = messages
    .filter((m) => m && ['user', 'system', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }));
  if (!clean.length) return json({ error: 'No valid messages.' }, 400);

  const requested = Array.isArray(payload?.models) ? payload.models : [];
  const candidates = [];
  for (const id of [...requested, ...ALLOWED_MODELS]) {
    if (typeof id === 'string' && ALLOWED_SET.has(id) && !candidates.includes(id)) candidates.push(id);
  }
  if (!candidates.includes('openrouter/free')) candidates.unshift('openrouter/free');
  candidates.push('openrouter/free');

  let sawRateLimit = false;
  const errors = [];
  for (const model of candidates) {
    try {
      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': url.origin,
          'X-Title': 'TradeLens',
        },
        body: JSON.stringify({ model, messages: clean, max_tokens: 2000 }),
      });
      if (upstream.status === 429) sawRateLimit = true;
      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        errors.push(`${model}: ${data?.error?.message || `HTTP ${upstream.status}`}`);
        continue;
      }
      const msg = data?.choices?.[0]?.message;
      const content = (typeof msg?.content === 'string' ? msg.content : '').trim();
      if (content) return json({ content, model: data?.model || model });
      errors.push(`${model}: empty content`);
    } catch (err) {
      errors.push(`${model}: ${err?.message || 'network error'}`);
    }
  }
  console.error(JSON.stringify({ event: 'ai_error', sawRateLimit, errors }));
  if (sawRateLimit) {
    return json({ error: 'AI free-tier rate limit reached. Please wait a minute and try again.' }, 429);
  }
  return json({ error: 'AI service temporarily unavailable. Please try again.' }, 502);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health' && request.method === 'GET') {
      return json({ ok: true, service: 'tradelens-app', aiConfigured: Boolean(env.OPENROUTER_API_KEY) });
    }
    if (url.pathname === '/api/price' && request.method === 'GET') {
      return handlePrice(url);
    }
    if (url.pathname === '/api/ai' && request.method === 'POST') {
      return handleAi(request, env, url);
    }
    return env.ASSETS.fetch(request);
  },
};
