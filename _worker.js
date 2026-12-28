/**
 * Cloudflare Pages Advanced Mode Worker (`_worker.js`) — single source of truth for API routes.
 * Paired with `_routes.json` so static assets never consume Worker invocations.
 *
 * Routes:
 *   GET  /health                     -> service & AI configuration status
 *   GET  /api/price?symbol=COMI      -> single quote (EGX/US, edge-cached 60s)
 *   GET  /api/prices?symbols=A,B,C   -> batched quotes (up to 25 symbols, single TV scan per market)
 *   GET  /api/rates                  -> gold spot (xaus -> gold-api fallback) + USD FX (edge-cached 15m)
 *   GET  /api/rates?history=1        -> gold history (xaus -> Yahoo GC=F fallback, edge-cached 6h)
 *   POST /api/ai                     -> same-origin rate-limited OpenRouter proxy with strict limits & timeouts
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
const MAX_AI_BODY_BYTES = 32768;
const MAX_SYMBOLS_BATCH = 25;
const AI_RATE_LIMIT_MAX = 15;
const AI_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const AI_TOTAL_BUDGET_MS = 25000;
const SYMBOL_RE = /^[A-Z0-9._:-]{1,16}$/;

// Best-effort per-isolate sliding window rate limiter (complement with Cloudflare WAF rules in prod)
const aiRateBuckets = new Map();

function securityHeaders(maxAge = 0) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };
}

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: securityHeaders(maxAge),
  });
}

function getEdgeCache() {
  try {
    return typeof caches !== 'undefined' && caches.default ? caches.default : null;
  } catch {
    return null;
  }
}

async function withEdgeCache(request, ctx, ttlSeconds, producer) {
  const cache = getEdgeCache();
  const cacheKey = new Request(request.url, { method: 'GET' });
  if (cache) {
    const hit = await cache.match(cacheKey).catch(() => null);
    if (hit) return hit;
  }
  const response = await producer();
  if (cache && response.ok && ttlSeconds > 0 && ctx?.waitUntil) {
    const toStore = response.clone();
    ctx.waitUntil(cache.put(cacheKey, toStore).catch(() => {}));
  }
  return response;
}

function cleanSymbol(raw) {
  const upper = String(raw || '').trim().toUpperCase();
  if (!SYMBOL_RE.test(upper)) return null;
  const cleaned = upper.replace(/^[A-Z]+:/, '').replace(/\.(CA|EGX)$/, '');
  return cleaned || null;
}

function parseTvQuote(row, market, fallbackSym) {
  const price = Number(row?.[1]);
  if (!Number.isFinite(price) || price <= 0) return null;
  const defaultCurrency = market === 'egypt' ? 'EGP' : 'USD';
  return {
    symbol: String(row[0] || fallbackSym).toUpperCase(),
    price,
    changePct: Number.isFinite(Number(row[2])) ? Number(row[2]) : null,
    currency: String(row[3] || defaultCurrency).toUpperCase(),
    updateMode: String(row[4] || 'unknown'),
    source: `tradingview-${market}`,
    fetchedAt: Date.now(),
  };
}

async function fetchTradingViewBatch(market, tickers) {
  if (!tickers.length) return [];
  const res = await fetch(`https://scanner.tradingview.com/${market}/scan`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (compatible; TradeLens/3.0)',
      Origin: 'https://www.tradingview.com',
      Referer: 'https://www.tradingview.com/',
    },
    body: JSON.stringify({
      symbols: { tickers, query: { types: [] } },
      columns: ['name', 'close', 'change', 'currency', 'update_mode'],
    }),
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  const rows = Array.isArray(data?.data) ? data.data : [];
  const out = [];
  for (const item of rows) {
    const rawSym = String(item?.s || '').split(':')[1] || '';
    const quote = parseTvQuote(item?.d, market, rawSym);
    if (quote) out.push(quote);
  }
  return out;
}

async function fetchYahooFresh(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeLens/3.0)', Accept: 'application/json' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const meta = data?.chart?.result?.[0]?.meta;
  const price = Number(meta?.regularMarketPrice);
  const marketTimeMs = Number(meta?.regularMarketTime) * 1000;
  const maxStaleMs = 14 * 86400 * 1000;
  if (!Number.isFinite(price) || price <= 0) return null;
  if (!Number.isFinite(marketTimeMs) || (Date.now() - marketTimeMs) > maxStaleMs) return null;
  const prevClose = Number(meta?.chartPreviousClose || meta?.previousClose);
  const changePct = Number.isFinite(prevClose) && prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : null;
  return {
    symbol: symbol.toUpperCase(),
    price,
    changePct,
    currency: String(meta.currency || 'USD').toUpperCase(),
    marketTime: new Date(marketTimeMs).toISOString(),
    updateMode: 'yahoo',
    source: 'yahoo',
    fetchedAt: Date.now(),
  };
}

async function lookupQuotes(symbols, marketHint = 'auto') {
  const quotes = Object.create(null);
  const unique = [...new Set(symbols)];
  if (!unique.length) return quotes;

  const missingForUs = [];

  if (marketHint === 'egx' || marketHint === 'auto') {
    const egxTickers = unique.map((s) => `EGX:${s}`);
    const egxRows = await fetchTradingViewBatch('egypt', egxTickers).catch(() => []);
    for (const q of egxRows) {
      quotes[q.symbol] = q;
    }
    for (const s of unique) {
      if (!quotes[s]) missingForUs.push(s);
    }
  } else {
    missingForUs.push(...unique);
  }

  if (missingForUs.length && (marketHint === 'us' || marketHint === 'auto')) {
    const usTickers = missingForUs.flatMap((s) => [`NASDAQ:${s}`, `NYSE:${s}`, `AMEX:${s}`]);
    const usRows = await fetchTradingViewBatch('america', usTickers).catch(() => []);
    for (const q of usRows) {
      if (!quotes[q.symbol]) quotes[q.symbol] = q;
    }

    const stillMissing = missingForUs.filter((s) => !quotes[s]);
    if (stillMissing.length) {
      const yahooResults = await Promise.allSettled(stillMissing.slice(0, 8).map((s) => fetchYahooFresh(s)));
      for (const r of yahooResults) {
        if (r.status === 'fulfilled' && r.value && !quotes[r.value.symbol]) {
          quotes[r.value.symbol] = r.value;
        }
      }
    }
  }

  return quotes;
}

async function handlePrice(request, url, ctx) {
  const cleanSym = cleanSymbol(url.searchParams.get('symbol'));
  if (!cleanSym) return json({ error: 'Invalid ticker symbol.' }, 400);
  const marketHint = (url.searchParams.get('market') || 'auto').toLowerCase();

  return withEdgeCache(request, ctx, 60, async () => {
    try {
      const quotes = await lookupQuotes([cleanSym], marketHint);
      const quote = quotes[cleanSym];
      if (!quote) return json({ error: 'Live price not found for symbol.' }, 404);
      return json(quote, 200, 60);
    } catch (err) {
      console.error(JSON.stringify({ event: 'price_error', symbol: cleanSym, message: err?.message }));
      return json({ error: 'Price lookup failed.' }, 502);
    }
  });
}

async function handlePricesBatch(request, url, ctx) {
  const rawList = (url.searchParams.get('symbols') || '').split(',').map((s) => cleanSymbol(s)).filter(Boolean);
  const unique = [...new Set(rawList)].slice(0, MAX_SYMBOLS_BATCH);
  if (!unique.length) return json({ error: 'No valid symbols supplied.' }, 400);
  const marketHint = (url.searchParams.get('market') || 'auto').toLowerCase();

  return withEdgeCache(request, ctx, 60, async () => {
    try {
      const quotes = await lookupQuotes(unique, marketHint);
      return json({ quotes, requested: unique.length, found: Object.keys(quotes).length, fetchedAt: Date.now() }, 200, 60);
    } catch (err) {
      console.error(JSON.stringify({ event: 'prices_batch_error', count: unique.length, message: err?.message }));
      return json({ error: 'Batch price lookup failed.' }, 502);
    }
  });
}

async function fetchGoldSpotWithFallback() {
  // Primary: xaus.com
  try {
    const res = await fetch('https://xaus.com/api/v1/spot?compact=1', { signal: AbortSignal.timeout(4500) });
    if (res.ok) {
      const d = await res.json().catch(() => null);
      const price = Number(d?.spot_usd_oz || d?.xau?.price);
      if (Number.isFinite(price) && price > 0) {
        return { goldUsdPerOz: price, goldSource: 'xaus.com' };
      }
    }
  } catch { /* fall through */ }

  // Fallback: gold-api.com
  try {
    const res = await fetch('https://api.gold-api.com/price/XAU', { signal: AbortSignal.timeout(4500) });
    if (res.ok) {
      const d = await res.json().catch(() => null);
      const price = Number(d?.price);
      if (Number.isFinite(price) && price > 0) {
        return { goldUsdPerOz: price, goldSource: 'gold-api.com' };
      }
    }
  } catch { /* fall through */ }

  return { goldUsdPerOz: null, goldSource: null };
}

async function fetchGoldHistoryWithFallback() {
  // Primary: xaus.com daily history
  try {
    const res = await fetch('https://xaus.com/api/v1/history', { signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const d = await res.json().catch(() => null);
      const pts = Array.isArray(d?.points) ? d.points.filter((p) => p?.d && Number.isFinite(Number(p?.c)) && Number(p.c) > 0) : [];
      if (pts.length > 10) return { points: pts.map((p) => ({ d: p.d, c: Number(p.c) })), source: 'xaus.com' };
    }
  } catch { /* fall through */ }

  // Fallback: Yahoo Finance COMEX Gold Futures (GC=F) 5y weekly
  try {
    const res = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?range=5y&interval=1wk', {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeLens/3.0)', Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const d = await res.json().catch(() => null);
      const result = d?.chart?.result?.[0];
      const ts = result?.timestamp || [];
      const closes = result?.indicators?.quote?.[0]?.close || [];
      const pts = [];
      for (let i = 0; i < ts.length; i++) {
        const c = Number(closes[i]);
        if (Number.isFinite(ts[i]) && Number.isFinite(c) && c > 0) {
          pts.push({ d: new Date(ts[i] * 1000).toISOString().slice(0, 10), c });
        }
      }
      if (pts.length > 10) return { points: pts, source: 'yahoo-gc-f' };
    }
  } catch { /* fall through */ }

  return { points: [], source: null };
}

async function fetchFxRates() {
  const res = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  const d = await res.json().catch(() => null);
  return d?.rates && typeof d.rates === 'object' ? d.rates : null;
}

async function handleRates(request, url, ctx) {
  const wantHistory = url.searchParams.get('history') === '1';
  if (wantHistory) {
    return withEdgeCache(request, ctx, 21600, async () => {
      try {
        const hist = await fetchGoldHistoryWithFallback();
        if (!hist.points.length) return json({ error: 'Gold history unavailable.' }, 502);
        return json({ ...hist, fetchedAt: Date.now() }, 200, 21600);
      } catch (err) {
        console.error(JSON.stringify({ event: 'rates_history_error', message: err?.message }));
        return json({ error: 'Gold history lookup failed.' }, 502);
      }
    });
  }

  return withEdgeCache(request, ctx, 900, async () => {
    try {
      const [gold, rates] = await Promise.all([
        fetchGoldSpotWithFallback(),
        fetchFxRates().catch(() => null),
      ]);
      const ok = Boolean(gold.goldUsdPerOz || rates);
      if (!ok) return json({ error: 'Rates unavailable.' }, 502);
      return json({
        goldUsdPerOz: gold.goldUsdPerOz,
        goldSource: gold.goldSource,
        rates,
        ok: Boolean(gold.goldUsdPerOz && rates),
        fetchedAt: Date.now(),
      }, 200, 900);
    } catch (err) {
      console.error(JSON.stringify({ event: 'rates_error', message: err?.message }));
      return json({ error: 'Rates lookup failed.' }, 502);
    }
  });
}

function isSameOriginAiRequest(request, url) {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (originUrl.host !== url.host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function checkAiRateLimit(ip) {
  const now = Date.now();
  // Prune stale buckets periodically
  if (aiRateBuckets.size > 500) {
    for (const [k, list] of aiRateBuckets) {
      const kept = list.filter((t) => now - t < AI_RATE_LIMIT_WINDOW_MS);
      if (kept.length) aiRateBuckets.set(k, kept);
      else aiRateBuckets.delete(k);
    }
  }
  const key = ip || 'unknown';
  const prev = (aiRateBuckets.get(key) || []).filter((t) => now - t < AI_RATE_LIMIT_WINDOW_MS);
  if (prev.length >= AI_RATE_LIMIT_MAX) {
    aiRateBuckets.set(key, prev);
    return false;
  }
  prev.push(now);
  aiRateBuckets.set(key, prev);
  return true;
}

async function readJsonWithByteLimit(request, maxBytes) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > maxBytes) return { error: 'Payload too large.', status: 413 };
  if (!request.body) return { error: 'Empty body.', status: 400 };

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { error: 'Payload too large.', status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { error: 'Failed to read request body.', status: 400 };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(merged);
    return { data: JSON.parse(text) };
  } catch {
    return { error: 'Invalid JSON body.', status: 400 };
  }
}

async function handleAi(request, env, url) {
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return json({ code: 'NOT_CONFIGURED', error: 'AI service is not configured.' }, 503);
  }
  if (!isSameOriginAiRequest(request, url)) {
    console.warn(JSON.stringify({ event: 'ai_origin_blocked', origin: request.headers.get('origin') || '' }));
    return json({ error: 'Cross-origin AI requests are not allowed.' }, 403);
  }

  const clientIp = request.headers.get('cf-connecting-ip') || 'local';
  if (!checkAiRateLimit(clientIp)) {
    return json({ error: 'Too many AI requests. Please wait a minute and try again.' }, 429);
  }

  const bodyResult = await readJsonWithByteLimit(request, MAX_AI_BODY_BYTES);
  if (bodyResult.error) return json({ error: bodyResult.error }, bodyResult.status);
  const payload = bodyResult.data;

  const messages = Array.isArray(payload?.messages) ? payload.messages : null;
  if (!messages || !messages.length || messages.length > 14) {
    return json({ error: 'Invalid messages array.' }, 400);
  }

  const clean = messages
    .filter((m) => m && ['user', 'system', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }));
  if (!clean.length) return json({ error: 'No valid messages.' }, 400);

  const requestedRaw = Array.isArray(payload?.models) ? payload.models : [];
  const requested = requestedRaw.map((id) => (id === 'auto' ? 'openrouter/free' : id));
  const candidates = [];
  for (const id of [...requested, ...ALLOWED_MODELS]) {
    if (typeof id === 'string' && ALLOWED_SET.has(id) && !candidates.includes(id)) candidates.push(id);
  }
  // Ensure auto router is tried at least once without duplicating back-to-back calls
  if (candidates[0] !== 'openrouter/free' && candidates[candidates.length - 1] !== 'openrouter/free') {
    candidates.push('openrouter/free');
  }

  const deadline = Date.now() + AI_TOTAL_BUDGET_MS;
  let sawRateLimit = false;
  const errors = [];

  for (const model of candidates.slice(0, 4)) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 1500) break;

    try {
      const reqBody = {
        model,
        messages: clean,
        max_tokens: payload?.jsonMode === true ? 1200 : 2000,
      };
      if (payload?.jsonMode === true) {
        reqBody.response_format = { type: 'json_object' };
      }

      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': url.origin,
          'X-Title': 'TradeLens',
        },
        body: JSON.stringify(reqBody),
        signal: AbortSignal.timeout(Math.min(12000, remainingMs)),
      });
      if (upstream.status === 429) sawRateLimit = true;
      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        // Retry the SAME model without response_format if it rejects json_object
        // (many free models 400 on it; skipping to the next model burned the
        // whole budget and made Deep Analyze fail while plain chat worked).
        if (payload?.jsonMode && upstream.status === 400 && reqBody.response_format) {
          delete reqBody.response_format;
          try {
            const retry = await fetch('https://openrouter.ai/api/v1/chat/completions', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': url.origin,
                'X-Title': 'TradeLens',
              },
              body: JSON.stringify(reqBody),
              signal: AbortSignal.timeout(Math.max(1500, Math.min(12000, deadline - Date.now()))),
            });
            const retryData = await retry.json().catch(() => null);
            const retryContent = (typeof retryData?.choices?.[0]?.message?.content === 'string'
              ? retryData.choices[0].message.content : '').trim();
            if (retry.ok && retryContent) return json({ content: retryContent, model: retryData?.model || model });
            errors.push(`${model}: json retry HTTP ${retry.status}`);
          } catch (retryErr) {
            errors.push(`${model}: json retry ${retryErr?.name === 'TimeoutError' ? 'timeout' : 'network error'}`);
          }
          continue;
        }
        errors.push(`${model}: ${data?.error?.message || `HTTP ${upstream.status}`}`);
        continue;
      }
      const msg = data?.choices?.[0]?.message;
      const content = (typeof msg?.content === 'string' ? msg.content : '').trim();
      if (content) return json({ content, model: data?.model || model });
      errors.push(`${model}: empty content`);
    } catch (err) {
      errors.push(`${model}: ${err?.name === 'TimeoutError' ? 'timeout' : (err?.message || 'network error')}`);
    }
  }

  console.error(JSON.stringify({ event: 'ai_error', sawRateLimit, errors }));
  if (sawRateLimit) {
    return json({ error: 'AI free-tier rate limit reached. Please wait a minute and try again.' }, 429);
  }
  return json({ error: 'AI service temporarily unavailable. Please try again.' }, 502);
}

const CHART_SYMBOL_RE = /^[\^A-Z0-9.=_-]{1,20}$/;
const ALLOWED_INTERVALS = new Set(['1m', '5m', '15m', '30m', '60m', '4h', '1d', '1wk', '1mo']);
const ALLOWED_RANGES = new Set(['5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y']);

function parseYahooBars(data) {
  const result = data?.chart?.result?.[0];
  if (!result) return { bars: [], currency: null, symbol: null };
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
  const quote = result.indicators?.quote?.[0] || {};
  const opens = Array.isArray(quote.open) ? quote.open : [];
  const highs = Array.isArray(quote.high) ? quote.high : [];
  const lows = Array.isArray(quote.low) ? quote.low : [];
  const closes = Array.isArray(quote.close) ? quote.close : [];
  const volumes = Array.isArray(quote.volume) ? quote.volume : [];
  const bars = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = Number(timestamps[i]);
    const o = Number(opens[i]);
    const h = Number(highs[i]);
    const l = Number(lows[i]);
    const c = Number(closes[i]);
    const v = Number(volumes[i] ?? 0);
    if (![t, o, h, l, c].every(Number.isFinite) || c <= 0) continue;
    const clampedHigh = Math.max(o, h, l, c);
    const clampedLow = Math.min(o, h, l, c);
    bars.push({
      time: t,
      open: o,
      high: clampedHigh,
      low: clampedLow,
      close: c,
      volume: Number.isFinite(v) && v > 0 ? v : 0,
    });
  }
  return {
    bars,
    currency: result.meta?.currency || null,
    symbol: result.meta?.symbol || null,
  };
}

function isFrozenCloseSeries(bars, windowSize = 20) {
  if (!Array.isArray(bars) || bars.length < windowSize) return false;
  const tail = bars.slice(-windowSize);
  const first = tail[0].close;
  return tail.every((b) => b.close === first && b.volume === 0);
}

function aggregateHourlyToDaily(hourlyBars) {
  const byDay = new Map();
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
  for (const b of hourlyBars) {
    const dayKey = fmt.format(new Date(b.time * 1000));
    const existing = byDay.get(dayKey);
    if (!existing) {
      byDay.set(dayKey, { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
    } else {
      existing.high = Math.max(existing.high, b.high);
      existing.low = Math.min(existing.low, b.low);
      existing.close = b.close;
      existing.volume += b.volume;
    }
  }
  return Array.from(byDay.values());
}

function aggregateHourlyTo4h(hourlyBars) {
  const buckets = new Map();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  for (const b of hourlyBars) {
    const parts = fmt.formatToParts(new Date(b.time * 1000));
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || '00';
    const hourBlock = Math.floor((Number(get('hour')) % 24) / 4) * 4;
    const key = `${get('year')}-${get('month')}-${get('day')}-${String(hourBlock).padStart(2, '0')}`;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
    } else {
      existing.high = Math.max(existing.high, b.high);
      existing.low = Math.min(existing.low, b.low);
      existing.close = b.close;
      existing.volume += b.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

async function fetchYahooChart(yahooSymbol, interval, range) {
  const endpoint = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
  const res = await fetch(endpoint, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) return { bars: [], currency: null, symbol: yahooSymbol, status: res.status };
  const data = await res.json().catch(() => null);
  return parseYahooBars(data);
}

async function handleChart(request, url, ctx) {
  const rawSym = String(url.searchParams.get('symbol') || '').trim().toUpperCase();
  const rawIsin = String(url.searchParams.get('isin') || '').trim().toUpperCase();
  const type = String(url.searchParams.get('type') || 'egx_stock').trim().toLowerCase();
  const intervalReq = String(url.searchParams.get('interval') || '1d').trim();
  const rangeReq = String(url.searchParams.get('range') || '').trim();

  if (!CHART_SYMBOL_RE.test(rawSym)) {
    return json({ error: 'Invalid symbol.' }, 400);
  }
  const interval = ALLOWED_INTERVALS.has(intervalReq) ? intervalReq : '1d';
  const defaultRangeMap = {
    '1m': '5d',
    '5m': '5d',
    '15m': '1mo',
    '30m': '1mo',
    '60m': '3mo',
    '4h': '6mo',
    '1d': '1y',
    '1wk': '5y',
    '1mo': '10y',
  };
  const range = ALLOWED_RANGES.has(rangeReq) ? rangeReq : (defaultRangeMap[interval] || '1y');
  const isIntraday = interval === '1m' || interval === '5m' || interval === '15m' || interval === '30m' || interval === '60m' || interval === '4h';
  const cacheTtl = isIntraday ? 60 : 180;

  return withEdgeCache(request, ctx, cacheTtl, async () => {
    const isEgxStock = type === 'egx_stock' && !rawSym.startsWith('^') && !rawSym.includes('=') && !rawSym.includes('-');
    const cleanTicker = rawSym.replace(/\.CA$/i, '');
    const tickerYahoo = isEgxStock ? `${cleanTicker}.CA` : rawSym;
    const isinYahoo = isEgxStock && rawIsin && /^[A-Z0-9]{10,14}$/.test(rawIsin) ? `${rawIsin}.CA` : null;

    let parsed = { bars: [], currency: isEgxStock ? 'EGP' : null, symbol: tickerYahoo };
    let usedSymbol = tickerYahoo;
    let rebuiltDaily = false;

    if (interval === '4h') {
      const targetSym = isEgxStock && isinYahoo ? isinYahoo : tickerYahoo;
      usedSymbol = targetSym;
      const hourly = await fetchYahooChart(targetSym, '60m', range);
      if (hourly.bars.length > 0) {
        parsed = {
          bars: aggregateHourlyTo4h(hourly.bars),
          currency: hourly.currency || parsed.currency,
          symbol: targetSym,
        };
        rebuiltDaily = true;
      }
    } else if (isEgxStock && isIntraday && isinYahoo) {
      usedSymbol = isinYahoo;
      parsed = await fetchYahooChart(isinYahoo, interval, range);
    } else {
      parsed = await fetchYahooChart(tickerYahoo, interval, range);
      const isBrokenDaily = (interval === '1d' || interval === '1wk' || interval === '1mo') && (
        parsed.bars.length <= 2 || (isEgxStock && isFrozenCloseSeries(parsed.bars, 20))
      );
      if (isBrokenDaily && (isinYahoo || rawSym.startsWith('^'))) {
        const hourlySym = isinYahoo || rawSym;
        const hourly = await fetchYahooChart(hourlySym, '60m', isinYahoo ? '1y' : '3mo');
        if (hourly.bars.length > 0) {
          parsed = {
            bars: aggregateHourlyToDaily(hourly.bars),
            currency: hourly.currency || parsed.currency,
            symbol: hourlySym,
          };
          usedSymbol = hourlySym;
          rebuiltDaily = true;
        }
      } else if (isEgxStock && (interval === '1d' || interval === '1wk') && isinYahoo) {
        // {TICKER}.CA daily lags behind today's session; merge fresh {ISIN}.CA 60m bars
        const hourly = await fetchYahooChart(isinYahoo, '60m', '5d');
        if (hourly.bars.length > 0) {
          const freshDays = aggregateHourlyToDaily(hourly.bars);
          const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
          const byDay = new Map();
          for (const b of parsed.bars) {
            byDay.set(dayFmt.format(new Date(b.time * 1000)), b);
          }
          for (const fb of freshDays) {
            const key = dayFmt.format(new Date(fb.time * 1000));
            const existing = byDay.get(key);
            if (!existing || fb.time >= existing.time) {
              byDay.set(key, fb);
            }
          }
          parsed.bars = Array.from(byDay.values()).sort((a, b) => a.time - b.time);
          rebuiltDaily = true;
        }
      }
    }

    if (!parsed.bars.length) {
      return json({ error: 'No chart data available.', symbol: rawSym, interval, range }, 404, 60);
    }

    return json({
      symbol: rawSym,
      yahooSymbol: usedSymbol,
      interval,
      range,
      currency: parsed.currency || (isEgxStock ? 'EGP' : 'USD'),
      rebuiltDaily,
      bars: parsed.bars,
      fetchedAt: Date.now(),
    }, 200, cacheTtl);
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/health' && request.method === 'GET') {
      return json({ ok: true, service: 'tradelens-app', aiConfigured: Boolean(env.OPENROUTER_API_KEY), version: 3 });
    }
    if (url.pathname === '/api/price' && request.method === 'GET') {
      return handlePrice(request, url, ctx);
    }
    if (url.pathname === '/api/prices' && request.method === 'GET') {
      return handlePricesBatch(request, url, ctx);
    }
    if (url.pathname === '/api/chart' && request.method === 'GET') {
      return handleChart(request, url, ctx);
    }
    if (url.pathname === '/api/rates' && request.method === 'GET') {
      return handleRates(request, url, ctx);
    }
    if (url.pathname === '/api/ai' && request.method === 'POST') {
      return handleAi(request, env, url);
    }
    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'Not found.' }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};
