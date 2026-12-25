/**
 * Cloudflare Pages Function: GET /api/price?symbol=COMI
 * Server-side EGX price proxy (eliminates flaky public CORS proxies in production).
 */

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

function extractPrice(rawHtml) {
  const text = String(rawHtml || '').replace(/<[^>]+>/g, '\n');
  const patterns = [
    /current price of[^.]*?is\s+([\d,]+\.\d+)\s*EGP/i,
    /current price of[^.]*?is\s+([\d,]+\.\d+)/i,
  ];
  for (const re of patterns) {
    const match = text.match(re);
    if (match) {
      const price = parseFloat(match[1].replace(/,/g, ''));
      if (Number.isFinite(price) && price > 0) return price;
    }
  }
  return null;
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const symbol = (url.searchParams.get('symbol') || '').trim().toUpperCase();

  if (!/^[A-Z0-9._-]{1,12}$/.test(symbol)) {
    return json({ error: 'Invalid ticker symbol.' }, 400);
  }

  try {
    const target = `https://www.tradingview.com/symbols/EGX-${encodeURIComponent(symbol)}/`;
    const res = await fetch(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TradeLens/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      cf: { cacheTtl: 180, cacheEverything: true },
    });

    if (!res.ok) {
      return json({ error: `Upstream HTTP ${res.status}` }, 502);
    }

    const html = await res.text();
    const price = extractPrice(html);
    if (price === null) {
      return json({ error: 'Price not found for symbol.' }, 404);
    }

    return json({ symbol, price, currency: 'EGP', fetchedAt: Date.now() }, 200, 180);
  } catch (err) {
    return json({ error: err?.message || 'Upstream fetch failed.' }, 502);
  }
}
