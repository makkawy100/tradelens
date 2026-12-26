/**
 * Universal brokerage CSV parser:
 * - RFC-4180 compliant (quoted fields, escaped quotes, UTF-8 BOM, `,` / `;` / `\t` auto-detect)
 * - Auto-skips preamble/metadata rows (Schwab, Fidelity, EFG Hermes, IBKR multi-section statements)
 * - Recognizes Egyptian brokers (Thndr, EFG Hermes, Mubasher, Tycoon, Ostoul, Beltone, Arabeya Online)
 *   AND global brokers (IBKR, Robinhood, Trading 212, Webull, Schwab, Fidelity, eToro)
 * - Exact allow-list + blocklist fee detection (no `Comment`/`Tax ID`/`Fee %` false positives)
 * - Prevents double-counting when summary `Total Fees` coexists with breakdown columns
 * - Supports UTF-8 + Windows-1256 (Arabic Excel) fallback decoding
 * - Skips Cancelled / Rejected / Pending / Expired orders when a Status column is present
 * - Infers missing total (`qty * price`) or missing price (`total / qty`), Debit/Credit, and Bonus/Split rows
 */

import { REQUIRED_FIELDS, STORAGE_KEYS } from './config.js';
import { parseDateFlexible, parseNumber, safeRandomId, storage } from './utils.js';

const FEE_EXACT_MATCHES = new Set([
  'fee', 'fees', 'totalfee', 'totalfees', 'commission', 'commissions', 'totalcommission',
  'commfee', 'feescomm', 'comm', 'tax', 'taxes', 'totaltax', 'totaltaxes',
  'stamptax', 'stampduty', 'stamp', 'mcdr', 'fra', 'egx', 'egxfee', 'egxfees',
  'charge', 'charges', 'totalcharge', 'totalcharges', 'conversionfee', 'regulatoryfee',
  'secfee', 'taffee', 'taf', 'exchangefee', 'clearingfee', 'brokerage', 'brokeragefee',
  'custodyfee', 'settlementfee', 'withholdingtax',
  'العمولة', 'عمولة', 'الرسوم', 'رسوم', 'ضريبة', 'الضريبة', 'دمغة', 'الدمغة',
  'اجماليالرسوم', 'إجماليالرسوم', 'مصاريف', 'المصاريف', 'عمولةالسمسرة',
]);

const FEE_SUMMARY_KEYS = new Set([
  'totalfee', 'totalfees', 'totalcharge', 'totalcharges', 'commfee', 'feescomm',
  'allfees', 'اجماليالرسوم', 'إجماليالرسوم',
]);

const FEE_BLOCKLIST_PATTERN = /(comment|account|commodity|community|recommend|commit|taxid|taxnum|currency|note|desc|memo|detail|percent|pct|rate|ratio|bps|netamount|netvalue|grossamount|price|qty|quantity|shares|balance|symbol|ticker)/i;
const RAW_FEE_PCT_PATTERN = /(%|٪|\b(pct|percent|percentage|rate|bps)\b)/i;

const STATUS_KEYS = ['status', 'orderstatus', 'state', 'الحالة'];
const SKIP_STATUS_PATTERN = /\b(cancel|canceled|cancelled|reject|rejected|expire|expired|pending|open|working|failed|void|declined)\b|ملغي|مرفوض|معلق/i;
const DEBIT_KEYS = ['debit', 'dr', 'outflow', 'paid', 'مدين'];
const CREDIT_KEYS = ['credit', 'cr', 'inflow', 'received', 'دائن'];
const KNOWN_HEADER_TOKENS = [
  'date', 'time', 'action', 'type', 'side', 'transcode', 'symbol', 'ticker', 'instrument', 'asset', 'stock', 'security', 'isin',
  'quantity', 'qty', 'shares', 'units', 'filled', 'price', 'tprice', 'avgprice', 'total', 'amount', 'proceeds', 'net', 'value',
  'fees', 'fee', 'commission', 'commfee', 'balance', 'التاريخ', 'العملية', 'الرمز', 'السهم', 'الكمية', 'السعر', 'الرسوم', 'العمولة', 'الاجمالي', 'الرصيد',
];

export function decodeCsvBuffer(arrayBuffer) {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(arrayBuffer);
  if (utf8.includes('\uFFFD')) {
    try {
      const win1256 = new TextDecoder('windows-1256').decode(arrayBuffer);
      const uBad = (utf8.match(/\uFFFD/g) || []).length;
      const wBad = (win1256.match(/\uFFFD/g) || []).length;
      if (wBad < uBad) return { text: win1256, encoding: 'windows-1256' };
    } catch {
      // runtime may lack windows-1256 decoder; fall back to UTF-8
    }
  }
  return { text: utf8, encoding: 'utf-8' };
}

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

function stripDupSuffix(key) {
  return String(key || '').replace(/_\d+$/, '');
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

  const ibkrRecords = extractIbkrTradesSection(records);
  if (ibkrRecords) {
    records = ibkrRecords;
  }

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
  total: /(qty|quantity|shares|units|count|time|date|status|currency|fee|tax|comm)/i,
  price: /(currency|total|net|gross|date|time|qty|quantity)/i,
  qty: /(price|amount|value|cost|date|time|totalvalue|currency)/i,
  symbol: /(currency|date|time|status)/i,
  fees: /(comment|account|commodity|community|recommend|commit|taxid|pct|percent|rate|ratio)/i,
};

const US_DATE_HEADER_HINTS = ['transcode', 'activitydate', 'rundate', 'processdate', 'settledate', 'feescomm'];

function detectDateOrder(rows, dateCol, headers = []) {
  // US brokers (Robinhood/Schwab/Fidelity) write MM/DD/YYYY; when every date
  // is ambiguous (both parts <= 12) the header signature is the only signal.
  const usHint = headers.some((h) => US_DATE_HEADER_HINTS.includes(stripDupSuffix(h)));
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
  if (usHint && !sawFirstGt12) return 'mdy';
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
  if (rows.length) {
    const hasPos = rows.some((r) => parseNumber(r[mapping.qty]) > 0);
    const hasNeg = rows.some((r) => parseNumber(r[mapping.qty]) < 0);
    if (hasPos || hasNeg) return true;
  }
  return false;
}

function isFeeColumnHeader(normalizedKey, rawLabel) {
  const base = stripDupSuffix(normalizedKey);
  if (RAW_FEE_PCT_PATTERN.test(String(rawLabel || ''))) return false;
  if (FEE_BLOCKLIST_PATTERN.test(base) || FEE_BLOCKLIST_PATTERN.test(String(rawLabel || ''))) return false;
  if (FEE_EXACT_MATCHES.has(base)) return true;
  // Allow broker-qualified tokens like "egx_stamp_tax" or "trading_fee" only by word boundary on raw label
  const rawTokens = String(rawLabel || '')
    .toLowerCase()
    .split(/[^a-z0-9\u0600-\u06ff]+/)
    .filter(Boolean);
  return rawTokens.some((tok) => (
    tok === 'fee' || tok === 'fees' || tok === 'commission' || tok === 'commissions'
    || tok === 'tax' || tok === 'taxes' || tok === 'stamp' || tok === 'mcdr'
    || tok === 'fra' || tok === 'charge' || tok === 'charges' || tok === 'brokerage'
    || tok === 'العمولة' || tok === 'الرسوم' || tok === 'ضريبة' || tok === 'دمغة'
  ));
}

function detectFeeColumns(headers, mappedFee, rawHeaderLabels = []) {
  const summaryCols = [];
  const componentCols = [];

  headers.forEach((h, idx) => {
    const raw = rawHeaderLabels[idx] ?? h;
    const isMapped = mappedFee && h === mappedFee;
    const matches = isMapped
      ? !RAW_FEE_PCT_PATTERN.test(String(raw))
      : isFeeColumnHeader(h, raw);
    if (!matches) return;

    const base = stripDupSuffix(h);
    if (FEE_SUMMARY_KEYS.has(base)) summaryCols.push(h);
    else componentCols.push(h);
  });

  // Preserve mapped fee column even if it fell under summaryCols
  const all = [...new Set([...summaryCols, ...componentCols])];
  return { summaryCols, componentCols, all };
}

function parseFeeCell(rawVal) {
  const str = String(rawVal ?? '').trim();
  if (!str || /[%٪]\s*$/.test(str)) return 0;
  return Math.abs(parseNumber(str));
}

function rowFees(row, feeInfo) {
  const compSum = feeInfo.componentCols.reduce((sum, col) => sum + parseFeeCell(row[col]), 0);
  if (!feeInfo.summaryCols.length) return compSum;
  const summarySum = feeInfo.summaryCols.reduce((sum, col) => sum + parseFeeCell(row[col]), 0);
  // Avoid double-counting when summary column (e.g. "Total Fees") coexists with "Commission" + "Tax"
  if (summarySum > 0 && summarySum >= compSum - 0.05) return summarySum;
  if (compSum > 0 && summarySum > 0) return Math.max(summarySum, compSum);
  return summarySum || compSum;
}

export function buildTransactions(rows, mapping, headers = [], rawHeaderLabels = []) {
  const hasBalanceColumn = Boolean(mapping.balance);
  const effectiveHeaders = headers.length ? headers : Object.keys(rows[0] || {});
  const feeInfo = detectFeeColumns(effectiveHeaders, mapping.fees, rawHeaderLabels);
  const statusCol = findHeaderKey(effectiveHeaders, STATUS_KEYS);
  const debitCol = !mapping.total ? findHeaderKey(effectiveHeaders, DEBIT_KEYS) : null;
  const creditCol = !mapping.total ? findHeaderKey(effectiveHeaders, CREDIT_KEYS) : null;
  const dateOrder = detectDateOrder(rows, mapping.date, effectiveHeaders);

  const transactions = [];
  let skippedRows = 0;
  let skippedCancelled = 0;

  rows.forEach((r, idx) => {
    if (statusCol && SKIP_STATUS_PATTERN.test(String(r[statusCol] || ''))) {
      skippedCancelled += 1;
      return;
    }

    const rawDate = r[mapping.date] || '';
    const parsedDate = parseDateFlexible(rawDate, dateOrder);
    if (!parsedDate) {
      skippedRows += 1;
      return;
    }

    let action = (mapping.action ? String(r[mapping.action] || '') : '').trim();
    const rawQty = parseNumber(r[mapping.qty]);
    const quantity = Math.abs(rawQty);

    if (!action || /^(trade|order|equity)$/i.test(action)) {
      if (rawQty > 0) action = 'Buy';
      else if (rawQty < 0) action = 'Sell';
      else {
        skippedRows += 1;
        return;
      }
    }

    const aNorm = action.toLowerCase();
    if (['b', 'bot', 'bto', 'you bought', 'market buy', 'limit buy', 'open position', 'buy to open'].includes(aNorm)) action = 'Buy';
    else if (['s', 'sld', 'stc', 'you sold', 'market sell', 'limit sell', 'close position', 'sell to close'].includes(aNorm)) action = 'Sell';

    let symbol = (mapping.symbol ? String(r[mapping.symbol] || '') : '').trim().toUpperCase();
    symbol = symbol.replace(/^[A-Z]+:/, '').replace(/\/(USD|EGP|EUR|GBP)$/, '').replace(/\.(CA|EGX)$/, '');

    let price = mapping.price ? Math.abs(parseNumber(r[mapping.price])) : 0;
    const fees = rowFees(r, feeInfo);

    let total = 0;
    if (mapping.total) {
      total = Math.abs(parseNumber(r[mapping.total]));
    } else if (debitCol || creditCol) {
      const dr = debitCol ? Math.abs(parseNumber(r[debitCol])) : 0;
      const cr = creditCol ? Math.abs(parseNumber(r[creditCol])) : 0;
      total = Math.max(dr, cr);
    }

    if (total <= 0 && price > 0 && quantity > 0) {
      total = quantity * price;
    }
    if (price <= 0 && total > 0 && quantity > 0) {
      price = total / quantity;
    }

    const balance = hasBalanceColumn ? parseNumber(r[mapping.balance]) : null;

    transactions.push({
      id: safeRandomId(),
      originalIndex: idx,
      source: 'csv',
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
  return {
    transactions,
    hasBalanceColumn,
    dateOrder,
    feeColsUsed: feeInfo.all,
    skippedRows,
    skippedCancelled,
  };
}
