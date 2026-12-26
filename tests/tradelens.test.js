import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';

// Minimal localStorage stub for browser-first modules
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};

const { parseCSV, autoMapHeaders, buildTransactions } = await import('../js/csv.js');
const { analyzePortfolio, computeTWRSeries, computeMWRSeries } = await import('../js/engine.js');
const { translations } = await import('../js/i18n.js');
const { extractJsonObject } = await import('../js/services/ai.js');
const { computeHabitStats } = await import('../js/pages/habits.js');
const {
  convertAmount,
  escapeCsvCell,
  escapeHtml,
  fmt,
  parseDateFlexible,
  parseNumber,
  setBaseCurrency,
  setCurrency,
  setFxRates,
} = await import('../js/utils.js');
const workerMod = (await import('../_worker.js')).default;

describe('i18n parity', () => {
  it('has identical EN and AR translation keys', () => {
    const en = Object.keys(translations.en).sort();
    const ar = Object.keys(translations.ar).sort();
    assert.deepEqual(en, ar);
  });
});

describe('utils & FX conversion', () => {
  it('parses standard, accounting negative, European decimal, and Arabic-Indic numbers', () => {
    assert.equal(parseNumber('1,234.56'), 1234.56);
    assert.equal(parseNumber('($1,234.56)'), -1234.56);
    assert.equal(parseNumber('1.234,56'), 1234.56);
    assert.equal(parseNumber('80,50'), 80.5);
    assert.equal(parseNumber('١٢٣٤٫٥٦'), 1234.56);
  });

  it('parses flexible dates including compact YYYYMMDD and Arabic-Indic digits', () => {
    assert.equal(parseDateFlexible('20250115')?.iso, '2025-01-15');
    assert.equal(parseDateFlexible('05/02/2025', 'dmy')?.iso, '2025-02-05');
    assert.equal(parseDateFlexible('05/02/2025', 'mdy')?.iso, '2025-05-02');
    assert.equal(parseDateFlexible('١٥/٠٣/٢٠٢٥', 'dmy')?.iso, '2025-03-15');
  });

  it('converts currencies when FX rates are loaded', () => {
    setBaseCurrency('EGP');
    setCurrency('USD');
    setFxRates({ USD: 1, EGP: 50, EUR: 0.9 });
    assert.equal(convertAmount(5000, 'EGP', 'USD'), 100);
    assert.equal(fmt(5000), '$100.00');
    setCurrency('EGP');
    assert.equal(fmt(5000), 'EGP\u00a05,000.00');
  });

  it('guards HTML XSS and CSV formula injection', () => {
    assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  });
});

describe('CSV fee parsing hardening', () => {
  it('ignores non-fee columns like Comment, Account, and Tax ID', () => {
    const csv = 'Date,Action,Symbol,Quantity,Price,Fees,Total,Comment,Account,Tax ID\n2025-01-01,Buy,COMI,100,80,10,8010,Order 12345,99999,88888';
    const parsed = parseCSV(csv);
    const tx = buildTransactions(parsed.rows, autoMapHeaders(parsed.headers), parsed.headers, parsed.rawHeaderLabels).transactions;
    assert.equal(tx[0].fees, 10);
  });

  it('ignores Fee % percentage columns', () => {
    const csv = 'Date,Action,Symbol,Quantity,Price,Fee %,Fees,Total\n2025-01-01,Buy,COMI,100,80,0.5%,40,8040';
    const parsed = parseCSV(csv);
    const tx = buildTransactions(parsed.rows, autoMapHeaders(parsed.headers), parsed.headers, parsed.rawHeaderLabels).transactions;
    assert.equal(tx[0].fees, 40);
  });

  it('does not double-count Total Fees alongside Commission + Tax', () => {
    const csv = 'Date,Action,Symbol,Quantity,Price,Commission,Tax,Total Fees,Total\n2025-01-01,Buy,COMI,100,80,10,5,15,8015';
    const parsed = parseCSV(csv);
    const tx = buildTransactions(parsed.rows, autoMapHeaders(parsed.headers), parsed.headers, parsed.rawHeaderLabels).transactions;
    assert.equal(tx[0].fees, 15);
  });

  it('keeps sample-statement.csv FIFO results exact', () => {
    const csv = fs.readFileSync(new URL('../sample-statement.csv', import.meta.url), 'utf8');
    const parsed = parseCSV(csv);
    const built = buildTransactions(parsed.rows, autoMapHeaders(parsed.headers), parsed.headers, parsed.rawHeaderLabels);
    const stats = analyzePortfolio(built.transactions, { hasBalanceColumn: built.hasBalanceColumn });
    assert.equal(stats.netWorth.toFixed(2), '127124.15');
    assert.equal(stats.totalRealizedPnl.toFixed(2), '12124.15');
    assert.equal(stats.totalFees.toFixed(2), '1111.61');
    assert.equal(stats.cycles.length, 5);
    assert.equal(stats.cashFlows.length, 3);
    assert.equal(stats.warnings.length, 0);
  });
});

describe('FIFO engine upgrades', () => {
  it('tracks dividends, bonus shares/splits, intraday trades, and unmatched sells', () => {
    const txs = [
      { id: '1', originalIndex: 0, date: '2025-01-01', timestamp: Date.parse('2025-01-01'), action: 'Deposit', symbol: '', quantity: 0, price: 0, fees: 0, total: 10000, balance: null },
      { id: '2', originalIndex: 1, date: '2025-01-02', timestamp: Date.parse('2025-01-02'), action: 'Buy', symbol: 'COMI', quantity: 100, price: 50, fees: 0, total: 5000, balance: null },
      { id: '3', originalIndex: 2, date: '2025-01-03', timestamp: Date.parse('2025-01-03'), action: 'Bonus Share', symbol: 'COMI', quantity: 25, price: 0, fees: 0, total: 0, balance: null },
      { id: '4', originalIndex: 3, date: '2025-01-04', timestamp: Date.parse('2025-01-04'), action: 'Dividend', symbol: 'COMI', quantity: 0, price: 0, fees: 0, total: 200, balance: null },
      { id: '5', originalIndex: 4, date: '2025-01-04', timestamp: Date.parse('2025-01-04'), action: 'Sell', symbol: 'COMI', quantity: 125, price: 48, fees: 0, total: 6000, balance: null },
      { id: '6', originalIndex: 5, date: '2025-01-05', timestamp: Date.parse('2025-01-05'), action: 'Buy', symbol: 'SWDY', quantity: 10, price: 100, fees: 0, total: 1000, balance: null },
      { id: '7', originalIndex: 6, date: '2025-01-05', timestamp: Date.parse('2025-01-05'), action: 'Sell', symbol: 'SWDY', quantity: 15, price: 110, fees: 0, total: 1650, balance: null },
    ];
    const stats = analyzePortfolio(txs, { hasBalanceColumn: false });
    assert.equal(stats.assets.COMI.bonusQty, 25);
    assert.equal(stats.assets.COMI.openQty, 0);
    assert.equal(stats.assets.COMI.pnl.toFixed(2), '1000.00'); // 6000 proceeds - 5000 original cost!
    assert.equal(stats.totalDividends, 200);
    assert.equal(stats.totalReturn.toFixed(2), '1300.00'); // 1000 COMI + 100 SWDY + 200 div
    const intraday = stats.cycles.find((c) => c.symbol === 'SWDY');
    assert.equal(intraday.holdingDays, 0);
    assert.equal(stats.warnings.length, 1);
    assert.equal(stats.warnings[0].symbol, 'SWDY');
    assert.equal(stats.warnings[0].qty, 5);
  });

  it('computes TWR and downsampled MWR series cleanly', () => {
    const labels = ['2025-01-01', '2025-02-01', '2025-03-01'];
    const wealth = [1000, 1100, 1210];
    const dep = [1000, 1000, 1000];
    const wd = [0, 0, 0];
    const twr = computeTWRSeries(labels, wealth, dep, wd);
    assert.ok(Math.abs(twr[2] - 21) < 0.01);
    const mwr = computeMWRSeries(labels, wealth, dep, wd);
    assert.equal(mwr.length, 3);
    assert.ok(mwr[2] > 0);
  });
});

describe('AI JSON extractor & Habits streaks', () => {
  it('extracts JSON wrapped in markdown fences and extra text', () => {
    const parsed = extractJsonObject('Here is my answer:\n```json\n{"harsh_truth":"ok","pattern_detected":"p","actionable_advice":"a"}\n```\nNote: {ignored}');
    assert.equal(parsed.harsh_truth, 'ok');
    assert.equal(parsed.actionable_advice, 'a');
  });

  it('calculates strictly consecutive calendar-day streaks anchored at today/yesterday', () => {
    const s1 = computeHabitStats([
      { date: '2026-12-25', status: 'yes' },
      { date: '2026-12-24', status: 'yes' },
      { date: '2026-12-22', status: 'yes' }, // gap on 23rd!
    ], '2026-12-25');
    assert.equal(s1.streak, 2);

    const s2 = computeHabitStats([
      { date: '2026-12-20', status: 'yes' },
      { date: '2026-12-19', status: 'yes' },
    ], '2026-12-25');
    assert.equal(s2.streak, 0);
  });
});

describe('Cloudflare Worker security & routing', () => {
  it('returns /health with security headers', async () => {
    const res = await workerMod.fetch(new Request('https://tradelens-app.pages.dev/health'), { OPENROUTER_API_KEY: 'test' }, {});
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.aiConfigured, true);
  });

  it('blocks cross-origin POST /api/ai requests', async () => {
    const req = new Request('https://tradelens-app.pages.dev/api/ai', {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    });
    const res = await workerMod.fetch(req, { OPENROUTER_API_KEY: 'test' }, {});
    assert.equal(res.status, 403);
  });

  it('rejects oversized chunked payloads without content-length header', async () => {
    const big = 'a'.repeat(40000);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ messages: [{ role: 'user', content: big }] })));
        controller.close();
      },
    });
    const req = new Request('https://tradelens-app.pages.dev/api/ai', {
      method: 'POST',
      headers: { Origin: 'https://tradelens-app.pages.dev', 'Content-Type': 'application/json' },
      body: stream,
      duplex: 'half',
    });
    const res = await workerMod.fetch(req, { OPENROUTER_API_KEY: 'test' }, {});
    assert.equal(res.status, 413);
  });
});

describe('QA fixes 2026-12-26', () => {
  it('parses US broker dates as MDY and normalises action codes', () => {
    const robinhood = [
      'Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount',
      '01/08/2025,01/08/2025,01/09/2025,COMI,Buy,BTO,400,80.50,-32320.75',
      '02/10/2025,02/10/2025,02/11/2025,COMI,Sell,STC,400,95.00,37886',
    ].join('\n');
    const { headers, rows, rawHeaderLabels } = parseCSV(robinhood);
    const { transactions } = buildTransactions(rows, autoMapHeaders(headers), headers, rawHeaderLabels);
    assert.equal(transactions[0].date, '2025-01-08');
    assert.equal(transactions[0].action, 'Buy');
    assert.equal(transactions[1].date, '2025-02-10');
    assert.equal(transactions[1].action, 'Sell');
  });

  it('keeps Egyptian DMY dates and normalises Market/Open actions', () => {
    const thndr = 'Date,Type,Symbol,Quantity,Price,Commission,Total Amount,Balance\n08/01/2025,Buy,COMI,400,80.50,120.75,32320.75,67679.25';
    const a = parseCSV(thndr);
    const t1 = buildTransactions(a.rows, autoMapHeaders(a.headers), a.headers, a.rawHeaderLabels).transactions;
    assert.equal(t1[0].date, '2025-01-08');
    const t212 = 'Action,Time,Ticker,No. of shares,Price / share,Total\nMarket buy,2025-01-08 10:00:00,COMI,400,80.50,32320.75\nMarket sell,2025-02-10 10:00:00,COMI,400,95.00,37886';
    const b = parseCSV(t212);
    const t2 = buildTransactions(b.rows, autoMapHeaders(b.headers), b.headers, b.rawHeaderLabels).transactions;
    assert.deepEqual(t2.map((x) => x.action), ['Buy', 'Sell']);
  });

  it('normalises gold history points from both API shapes', async () => {
    const { normalizeGoldPoints } = await import('../js/services/marketData.js');
    const pts = normalizeGoldPoints([
      { date: '2025-01-06', price: 2650 },
      { d: '2025-01-01', c: 2600 },
      { date: 'bad', price: 1 },
    ]);
    assert.deepEqual(pts, [{ d: '2025-01-01', c: 2600 }, { d: '2025-01-06', c: 2650 }]);
  });
});

describe('Antigravity review fixes 2026-12-26', () => {
  it('exports negative numbers as numbers, still guards formulas', () => {
    assert.equal(escapeCsvCell('-1318.50'), '-1318.50');
    assert.equal(escapeCsvCell('-8.01'), '-8.01');
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell('-2+3'), "'-2+3");
  });

  it('strips markdown from AI chat replies', async () => {
    const { stripMarkdown } = await import('../js/services/ai.js');
    assert.equal(stripMarkdown('Best: **SWDY**\nTotal: `155,251.89`'), 'Best: SWDY\nTotal: 155,251.89');
  });

  it('AI equity context uses cash + market value, not total gain', async () => {
    const { computeEquity, buildChatMessages } = await import('../js/services/ai.js');
    const stats = {
      filterMode: 'ALL', cash: 70713.39, netDeposits: 115000,
      totalRealizedPnl: 12124.15, totalDividends: 0, totalFees: 1111.61,
      winRate: 80, profitFactor: 10.2, expectancy: 2424.83,
      maxDrawdown: 0, maxDrawdownPct: 0, avgHoldingDays: 30,
      assets: { COMI: { sym: 'COMI', pnl: 0, dividends: 0, fees: 0, openQty: 100, openCost: 56410.76 } },
    };
    const quotes = { COMI: { price: 845.385, currency: 'EGP' } };
    const eq = computeEquity(stats, quotes);
    assert.ok(Math.abs(eq.total - 155251.89) < 0.01, String(eq.total));
    assert.ok(Math.abs(eq.upnl - 28127.74) < 0.01);
    const sys = buildChatMessages(stats, [], 'total equity?', { liveQuotes: quotes })[0].content;
    assert.match(sys, /Total Equity \(cash \+ market value/);
    assert.match(sys, /155,251\.89|EGP 155/);
  });

  it('filtered valuation includes unrealised and realised, closed-only not zero', async () => {
    const { computePortfolioValuation } = await import('../js/ui/render.js');
    const stats = {
      filterMode: 'INCLUDE', cash: 0, totalRealizedPnl: 2826.75,
      assets: { ETEL: { sym: 'ETEL', openQty: 0, openCost: 0 } },
    };
    assert.equal(computePortfolioValuation(stats, {}).total, 2826.75);
    const open = {
      filterMode: 'INCLUDE', cash: 0, totalRealizedPnl: 0,
      assets: { COMI: { sym: 'COMI', openQty: 100, openCost: 23588.13 } },
    };
    const v = computePortfolioValuation(open, { COMI: { price: 319.375, currency: 'EGP' } });
    assert.ok(Math.abs(v.total - 31937.5) < 0.01);
  });
});
