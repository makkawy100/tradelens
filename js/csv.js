/**
 * RFC-4180 compliant CSV parser with UTF-8 BOM stripping, delimiter auto-detection,
 * smart header normalization (Latin + Arabic), and saved mapping restoration.
 */

import { REQUIRED_FIELDS, STORAGE_KEYS } from './config.js';
import { parseDateFlexible, parseNumber, storage } from './utils.js';

function detectDelimiter(sampleLine) {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < sampleLine.length; i++) {
      const ch = sampleLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delim && !inQuotes) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

export function parseCSV(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  if (!text.trim()) throw new Error('Empty file');

  const firstNewline = text.indexOf('\n');
  const firstLine = firstNewline === -1 ? text : text.slice(0, firstNewline);
  const delimiter = detectDelimiter(firstLine);

  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      // handled on \n or standalone CR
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

  if (records.length < 2) throw new Error('Empty file');

  const rawHeaderLabels = records[0];
  const seen = Object.create(null);
  const headers = rawHeaderLabels.map((h, idx) => {
    let base = h.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, '');
    if (!base) base = `col${idx}`;
    if (seen[base] !== undefined) {
      seen[base] += 1;
      base = `${base}_${seen[base]}`;
    } else {
      seen[base] = 0;
    }
    return base;
  });

  const rows = [];
  for (let i = 1; i < records.length; i++) {
    const cells = records[i];
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    rows.push(obj);
  }

  return { headers, rows, rawHeaderLabels };
}

function findHeaderKey(headers, candidates) {
  for (const c of candidates) {
    if (headers.includes(c)) return c;
  }
  for (const c of candidates) {
    const hit = headers.find((h) => h.includes(c));
    if (hit) return hit;
  }
  return null;
}

export function autoMapHeaders(headers) {
  const mapping = {};
  const saved = storage.getJson(STORAGE_KEYS.mapping, null);

  REQUIRED_FIELDS.forEach((field) => {
    if (saved && saved[field.key] && headers.includes(saved[field.key])) {
      mapping[field.key] = saved[field.key];
    } else {
      mapping[field.key] = findHeaderKey(headers, field.candidates);
    }
  });
  return mapping;
}

export function hasRequiredMapping(mapping) {
  return REQUIRED_FIELDS.filter((f) => f.required).every((f) => Boolean(mapping[f.key]));
}

export function buildTransactions(rows, mapping) {
  const hasBalanceColumn = Boolean(mapping.balance);
  const transactions = [];

  rows.forEach((r, idx) => {
    const rawDate = r[mapping.date] || '';
    const action = (r[mapping.action] || '').trim();
    if (!rawDate || !action) return;

    const parsedDate = parseDateFlexible(rawDate);
    if (!parsedDate) return;

    const symbol = (r[mapping.symbol] || '').trim().toUpperCase();
    const quantity = Math.abs(parseNumber(r[mapping.qty]));
    const price = Math.abs(parseNumber(r[mapping.price]));
    const fees = mapping.fees ? Math.abs(parseNumber(r[mapping.fees])) : 0;
    const total = Math.abs(parseNumber(r[mapping.total]));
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
