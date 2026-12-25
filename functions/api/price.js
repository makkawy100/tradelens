/**
 * Cloudflare Pages Function: GET /api/price?symbol=COMI
 * Uses TradingView Scanner API for fresh live EGX/US JSON quotes (Yahoo `.CA` is frozen since 2024).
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

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const raw = (url.searchParams.get('symbol') || '').trim().toUpperCase();
  if (!/^[A-Z0-9._:-]{1,16}$/.test(raw)) {
    return json({ error: 'Invalid ticker symbol.' }, 400);
  }
  const cleanSym = raw.replace(/^[A-Z]+:/, '').replace(/\.(CA|EGX)$/, '');
  try {
    const egx = await fetchTradingViewScanner('egypt', `EGX:${cleanSym}`);
    if (egx) return json(egx, 200, 60);
    for (const ex of ['NASDAQ', 'NYSE', 'AMEX']) {
      const us = await fetchTradingViewScanner('america', `${ex}:${cleanSym}`);
      if (us) return json(us, 200, 60);
    }
    return json({ error: 'Live price not found for symbol.' }, 404);
  } catch (err) {
    return json({ error: err?.message || 'Price lookup failed.' }, 502);
  }
}
