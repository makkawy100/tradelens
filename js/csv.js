/**
 * Universal brokerage CSV parser:
 * - RFC-4180 compliant (quoted fields, escaped quotes, UTF-8 BOM, `,` / `;` / `\t` auto-detect)
 * - Auto-skips preamble/metadata rows (Schwab, Fidelity, EFG Hermes, IBKR multi-section statements)
 * - Recognizes Egyptian brokers (Thndr, EFG Hermes, Mubasher, Tycoon, Ostoul, Beltone, Arabeya Online)
 *   AND global brokers (IBKR, Robinhood, Trading 212, Webull, Schwab, Fidelity, eToro)
 * - Sums multiple fee/commission/tax columns automatically
 * - Skips Cancelled / Rejected / Pending / Expired orders when a Status column is present
 * - Infers missing total (`qty * price`) or missing price (`total / qty`)
 * - Supports Debit / Credit columns and signed quantities
 */

import { REQUIRED_FIELDS, STORAGE_KEYS } from './config.js';
import { parseDateFlexible, parseNumber, storage } from './utils.js';

const EXTRA_FEE_KEYWORDS = ['commission', 'comm', 'fee', 'fees', 'tax', 'taxes', 'stamp', 'mcdr', 'fra', 'egx', 'charge', 'charges', 'conversionfee', 'العمولة', 'الرسوم', 'ضريبة', 'دمغة'];
const STATUS_KEYS = ['status', 'orderstatus', 'state', 'الحالة'];
const SKIP_STATUS_PATTERN = /\b(cancel|canceled|cancelled|reject|rejected|expire|expired|pending|open|working|failed|void|declined)\b|ملغي|مرفوض|معلق/i;
const DEBIT_KEYS = ['debit', 'dr', 'outflow', 'paid', 'مدين'];
const CREDIT_KEYS = ['credit', 'cr', 'inflow', 'received', 'دائن'];
const KNOWN_HEADER_TOKENS = [
  'date', 'time', 'action', 'type', 'side', 'transcode', 'symbol', 'ticker', 'instrument', 'asset', 'stock', 'security', 'isin',
  'quantity', 'qty', 'shares', 'units', 'filled', 'price', 'tprice', 'avgprice', 'total', 'amount', 'proceeds', 'net', 'value',
  'fees', 'fee', 'commission', 'commfee', 'balance', 'التاريخ', 'العملية', 'الرمز', 'السهم', 'الكمية', 'السعر', 'الرسوم', 'العمولة', 'الاجمالي', 'الرصيد',
];

function detectDelimiter(lines) {
  const candidates = [',', ';', '\t'];
  const sample = lines.slice(0, 12).join('\n');
  let best = ',';
  let bestScore = -1;
  for (const delim of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < sample.length; i++) {
      const ch = sample[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delim && !inQuotes) count++;
    }
    if (count > bestScore) {
      bestScore = count;
      best = delim;
    }
  }
  return best;
}

function parseRecords(text, delimiter) {
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] !== '\n') {
        row.push(field.trim());
        if (row.some((c) => c !== '')) records.push(row);
        row = [];
        field = '';
      }
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) records.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) records.push(row);
  return records;
}

function normalizeHeader(h, idx, seen) {
  let base = String(h || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, '');
  if (!base) base = `col${idx}`;
  if (seen[base] !== undefined) {
    seen[base] += 1;
    base = `${base}_${seen[base]}`;
  } else {
    seen[base] = 0;
  }
  return base;
}

function scoreHeaderRow(cells) {
  if (cells.length < 3) return 0;
  let score = 0;
  cells.forEach((cell) => {
    const norm = String(cell || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, '');
    if (!norm) return;
    if (KNOWN_HEADER_TOKENS.includes(norm)) score += 3;
    else if (KNOWN_HEADER_TOKENS.some((tok) => tok.length >= 4 && norm.includes(tok))) score += 1;
  });
  return score;
}

function extractIbkrTradesSection(records) {
  // Interactive Brokers multi-section Activity Statement: find Trades,Header,... and Trades,Data,Order,...
  const headerIdx = records.findIndex((r) => r[0] === 'Trades' && r[1] === 'Header' && r.length >= 8);
  if (headerIdx === -1) return null;
  const header = records[headerIdx].slice(2);
  const dataRows = records
    .slice(headerIdx + 1)
    .filter((r) => r[0] === 'Trades' && r[1] === 'Data' && r[2] === 'Order')
    .map((r) => r.slice(2));
  if (!dataRows.length) return null;
  return [header, ...dataRows];
}

export function parseCSV(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  if (!text.trim()) throw new Error('Empty file');

  const rawLines = text.split(/\r?\n/).filter((l) => l.trim());
  const delimiter = detectDelimiter(rawLines);
  let records = parseRecords(text, delimiter);
  if (records.length < 2) throw new Error('Empty file');

  // Detect IBKR Activity Statement multi-section format
  const ibkrRecords = extractIbkrTradesSection(records);
  if (ibkrRecords) {
    records = ibkrRecords;
  }

  // Locate actual header row (skipping broker preamble/metadata lines)
  let headerIdx = 0;
  let bestScore = scoreHeaderRow(records[0]);
  const scanLimit = Math.min(records.length - 1, 20);
  for (let i = 1; i < scanLimit; i++) {
    const s = scoreHeaderRow(records[i]);
    if (s > bestScore) {
      bestScore = s;
      headerIdx = i;
    }
  }

  const rawHeaderLabels = records[headerIdx];
  const seen = Object.create(null);
  const headers = rawHeaderLabels.map((h, idx) => normalizeHeader(h, idx, seen));

  const rows = [];
  for (let i = headerIdx + 1; i < records.length; i++) {
    const cells = records[i];
    // Skip summary/total footer rows commonly appended by broker exports
    const first = String(cells[0] || '').trim().toLowerCase();
    if (/^(total|totals|summary|disclaimer|notes?|end of|الإجمالي|المجموع)\b/.test(first) && cells.length <= rawHeaderLabels.length) {
      if (!parseDateFlexible(cells[0])) continue;
    }
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    rows.push(obj);
  }

  return { headers, rows, rawHeaderLabels };
}

function findHeaderKey(headers, candidates, excludePattern = null) {
  const pool = excludePattern ? headers.filter((h) => !excludePattern.test(h)) : headers;
  for (const c of candidates) {
    if (pool.includes(c)) return c;
  }
  for (const c of candidates) {
    if (c.length < 3) continue;
    const hit = pool.find((h) => h.includes(c));
    if (hit) return hit;
  }
  return null;
}

const EXCLUDE_PATTERNS = {
  total: /(qty|quantity|shares|units|count|time|date|status|currency)/i,
  price: /(currency|total|net|gross|date|time|qty|quantity)/i,
  qty: /(price|amount|value|cost|date|time|totalvalue|currency)/i,
  symbol: /(currency|date|time|status)/i,
};

function detectDateOrder(rows, dateCol) {
  let sawFirstGt12 = false;
  let sawSecondGt12 = false;
  for (const r of rows) {
    const s = String(r[dateCol] || '').trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    const m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/);
    if (!m) continue;
    if (+m[1] > 12) sawFirstGt12 = true;
    if (+m[2] > 12) sawSecondGt12 = true;
  }
  if (sawSecondGt12 && !sawFirstGt12) return 'mdy';
  return 'dmy';
}

export function autoMapHeaders(headers) {
  const mapping = {};
  const saved = storage.getJson(STORAGE_KEYS.mapping, null);

  REQUIRED_FIELDS.forEach((field) => {
    if (saved && saved[field.key] && headers.includes(saved[field.key])) {
      mapping[field.key] = saved[field.key];
    } else {
      mapping[field.key] = findHeaderKey(headers, field.candidates, EXCLUDE_PATTERNS[field.key] || null);
    }
  });
  return mapping;
}

export function hasRequiredMapping(mapping, rows = []) {
  const hasCore = Boolean(mapping.date && mapping.symbol && mapping.qty && (mapping.price || mapping.total));
  if (!hasCore) return false;
  if (mapping.action) return true;
  // Allow action-less CSVs (e.g., Interactive Brokers) when signed quantities (+/-) encode buy/sell
  if (rows.length) {
    const hasPos = rows.some((r) => parseNumber(r[mapping.qty]) > 0);
    const hasNeg = rows.some((r) => parseNumber(r[mapping.qty]) < 0);
    if (hasPos || hasNeg) return true;
  }
  return false;
}

function detectFeeColumns(headers, mappedFee) {
  if (mappedFee) {
    // Include additional broker tax/commission columns alongside the primary fee column (e.g. EFG Hermes / Fidelity)
    const extras = headers.filter((h) => h !== mappedFee && EXTRA_FEE_KEYWORDS.some((kw) => h.includes(kw)) && !h.includes('fee%') && !h.includes('rate') && !h.includes('net') && !h.includes('gross'));
    return [mappedFee, ...extras];
  }
  return headers.filter((h) => EXTRA_FEE_KEYWORDS.some((kw) => h.includes(kw)) && !h.includes('fee%') && !h.includes('rate') && !h.includes('net') && !h.includes('gross'));
}

export function buildTransactions(rows, mapping, headers = []) {
  const hasBalanceColumn = Boolean(mapping.balance);
  const effectiveHeaders = headers.length ? headers : Object.keys(rows[0] || {});
  const feeCols = detectFeeColumns(effectiveHeaders, mapping.fees);
  const statusCol = findHeaderKey(effectiveHeaders, STATUS_KEYS);
  const debitCol = !mapping.total ? findHeaderKey(effectiveHeaders, DEBIT_KEYS) : null;
  const creditCol = !mapping.total ? findHeaderKey(effectiveHeaders, CREDIT_KEYS) : null;
  const dateOrder = detectDateOrder(rows, mapping.date);

  const transactions = [];

  rows.forEach((r, idx) => {
    // Skip cancelled / rejected / pending orders
    if (statusCol && SKIP_STATUS_PATTERN.test(String(r[statusCol] || ''))) return;

    const rawDate = r[mapping.date] || '';
    const parsedDate = parseDateFlexible(rawDate, dateOrder);
    if (!parsedDate) return;

    let action = (mapping.action ? String(r[mapping.action] || '') : '').trim();
    const rawQty = parseNumber(r[mapping.qty]);
    const quantity = Math.abs(rawQty);

    // Infer Buy/Sell when Action is absent or generic "Trade"/"Order" (IBKR signed quantities)
    if (!action || /^(trade|order|equity)$/i.test(action)) {
      if (rawQty > 0) action = 'Buy';
      else if (rawQty < 0) action = 'Sell';
      else return;
    }

    // Normalize common broker short codes ("B"/"S"/"BOT"/"SLD")
    const aNorm = action.toLowerCase();
    if (aNorm === 'b' || aNorm === 'bot' || aNorm === 'you bought') action = 'Buy';
    else if (aNorm === 's' || aNorm === 'sld' || aNorm === 'you sold') action = 'Sell';

    // Clean ticker symbol (e.g. "AAPL/USD" -> "AAPL", "COMI.CA" -> "COMI", "EGX:COMI" -> "COMI")
    let symbol = (mapping.symbol ? String(r[mapping.symbol] || '') : '').trim().toUpperCase();
    symbol = symbol.replace(/^[A-Z]+:/, '').replace(/\/(USD|EGP|EUR|GBP)$/, '').replace(/\.(CA|EGX)$/, '');

    let price = mapping.price ? Math.abs(parseNumber(r[mapping.price])) : 0;

    // Sum all detected fee/tax/commission columns
    let fees = 0;
    feeCols.forEach((col) => {
      fees += Math.abs(parseNumber(r[col]));
    });

    let total = 0;
    if (mapping.total) {
      total = Math.abs(parseNumber(r[mapping.total]));
    } else if (debitCol || creditCol) {
      const dr = debitCol ? Math.abs(parseNumber(r[debitCol])) : 0;
      const cr = creditCol ? Math.abs(parseNumber(r[creditCol])) : 0;
      total = Math.max(dr, cr);
    }

    // Infer missing total or missing price cleanly
    if (total <= 0 && price > 0 && quantity > 0) {
      total = quantity * price;
    }
    if (price <= 0 && total > 0 && quantity > 0) {
      price = total / quantity;
    }

    const balance = hasBalanceColumn ? parseNumber(r[mapping.balance]) : null;

    transactions.push({
      originalIndex: idx,
      date: parsedDate.iso,
      timestamp: parsedDate.ts,
      action,
      symbol,
      quantity,
      price,
      fees,
      total,
      balance,
    });
  });

  transactions.sort((a, b) => a.timestamp - b.timestamp || a.originalIndex - b.originalIndex);
  return { transactions, hasBalanceColumn };
}
