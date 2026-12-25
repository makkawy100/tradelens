/**
 * Cloudflare Pages Advanced Mode Worker (`_worker.js`).
 * Serves same-origin `/api/price`, `/api/ai`, and `/health` alongside static assets,
 * so the site runs entirely on `*.pages.dev` with zero personal domain references.
 */

const ALLOWED_MODELS = new Set([
  'openrouter/free',
  'nvidia/nemotron-3-super-120b-a12b:free',
  'google/gemma-4-31b-it:free',
  'openai/gpt-oss-120b:free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen3-next-80b-a3b-instruct:free',
]);

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

function extractTvPrice(html) {
  const text = String(html || '').replace(/<[^>]+>/g, '\n');
  const patterns = [
    /current price of[^.]*?is\s+([\d,]+\.\d+)\s*EGP/i,
    /current price of[^.]*?is\s+([\d,]+\.\d+)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const p = parseFloat(m[1].replace(/,/g, ''));
      if (Number.isFinite(p) && p > 0) return p;
    }
  }
  return null;
}

async function fetchYahooEgx(symbol) {
  const yahooSymbol = symbol.includes('.') ? symbol : `${symbol}.CA`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=1d&interval=1d`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeLens/2.0)', Accept: 'application/json' },
    cf: { cacheTtl: 180, cacheEverything: true },
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const meta = data?.chart?.result?.[0]?.meta;
  const price = Number(meta?.regularMarketPrice);
  if (!Number.isFinite(price) || price <= 0) return null;
  return { symbol, price, currency: meta.currency || 'EGP', source: 'yahoo', fetchedAt: Date.now() };
}

async function fetchTradingViewEgx(symbol) {
  const target = `https://www.tradingview.com/symbols/EGX-${encodeURIComponent(symbol)}/`;
  const res = await fetch(target, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeLens/2.0)', Accept: 'text/html' },
    cf: { cacheTtl: 180, cacheEverything: true },
  });
  if (!res.ok) return null;
  const html = await res.text();
  const price = extractTvPrice(html);
  if (price === null) return null;
  return { symbol, price, currency: 'EGP', source: 'tradingview', fetchedAt: Date.now() };
}

async function handlePrice(url) {
  const symbol = (url.searchParams.get('symbol') || '').trim().toUpperCase();
  if (!/^[A-Z0-9._-]{1,12}$/.test(symbol)) {
    return json({ error: 'Invalid ticker symbol.' }, 400);
  }
  try {
    const y = await fetchYahooEgx(symbol);
    if (y) return json(y, 200, 180);
    const tv = await fetchTradingViewEgx(symbol);
    if (tv) return json(tv, 200, 180);
    return json({ error: 'Price not found for symbol.' }, 404);
  } catch (err) {
    console.error(JSON.stringify({ event: 'price_error', symbol, message: err?.message }));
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
  try {
    payload = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const messages = Array.isArray(payload?.messages) ? payload.messages : null;
  if (!messages || !messages.length || messages.length > 10) {
    return json({ error: 'Invalid messages array.' }, 400);
  }
  const clean = messages
    .filter((m) => m && ['user', 'system', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }));
  if (!clean.length) return json({ error: 'No valid messages.' }, 400);

  const requested = Array.isArray(payload?.models) ? payload.models : [];
  const models = requested.filter((id) => typeof id === 'string' && ALLOWED_MODELS.has(id));
  if (!models.length) models.push(...ALLOWED_MODELS);

  const errors = [];
  for (const model of models) {
    try {
      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': url.origin,
          'X-Title': 'TradeLens',
        },
        body: JSON.stringify({ model, messages: clean, max_tokens: 900 }),
      });
      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        errors.push(`${model}: ${data?.error?.message || `HTTP ${upstream.status}`}`);
        continue;
      }
      const content = data?.choices?.[0]?.message?.content?.trim();
      if (!content) {
        errors.push(`${model}: empty response`);
        continue;
      }
      return json({ content, model });
    } catch (err) {
      errors.push(`${model}: ${err?.message || 'network error'}`);
    }
  }
  console.error(JSON.stringify({ event: 'ai_error', errors }));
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
