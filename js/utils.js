/**
 * Shared safe utilities: escaping, storage, currency formatting, flexible date parsing, animations.
 */

import { CURRENCIES, DEFAULT_CURRENCY, STORAGE_KEYS } from './config.js';
import { getLang } from './i18n.js';

const ESC_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

export function slugId(value) {
  return String(value ?? '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export const storage = {
  get(key, fallback = null) {
    try {
      const val = localStorage.getItem(key);
      return val === null ? fallback : val;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore storage errors in private/restricted modes
    }
  },
  getJson(key, fallback = null) {
    const raw = storage.get(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  setJson(key, obj) {
    try {
      return storage.set(key, JSON.stringify(obj));
    } catch {
      return false;
    }
  },
};

let activeCurrency = CURRENCIES.includes(storage.get(STORAGE_KEYS.currency))
  ? storage.get(STORAGE_KEYS.currency)
  : DEFAULT_CURRENCY;

export function getCurrency() {
  return activeCurrency;
}

export function setCurrency(code) {
  if (!CURRENCIES.includes(code)) return;
  activeCurrency = code;
  storage.set(STORAGE_KEYS.currency, code);
}

export function fmt(val, currencyOverride) {
  const num = Number.isFinite(val) ? val : 0;
  const code = currencyOverride || activeCurrency;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${code} ${num.toFixed(2)}`;
  }
}

export function fmtPct(val, withSign = true) {
  if (!Number.isFinite(val)) return '—';
  const sign = withSign && val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

/**
 * Parses numeric strings from global brokerages:
 * - Standard: "1,234.56", "-42.5", "$100.00", "EGP 5,200.75", "100.50 LE"
 * - Accounting negatives: "($1,234.56)" -> -1234.56
 * - European decimals: "1.234,56" or "80,50" -> 1234.56 / 80.50
 * - Arabic-Indic digits: "١٢٣٤٫٥٦" -> 1234.56
 */
export function parseNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  let str = String(raw).trim();
  if (!str || str === '-' || str === '--' || str === 'N/A') return 0;

  // Convert Arabic-Indic digits & decimal/thousands separators
  str = str
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');

  // Accounting parentheses denote negative value: (1,234.56) -> -1,234.56
  let negative = false;
  if (/^\(.*\)$/.test(str)) {
    negative = true;
    str = str.slice(1, -1).trim();
  }

  // Strip currency codes, symbols, and whitespace
  const cleaned = str
    .replace(/\b(EGP|USD|EUR|GBP|SAR|AED|KWD|QAR|LE|L\.E\.|ج\.م|جم)\b/gi, '')
    .replace(/[$€£¥٪%\s]/g, '');

  let normalized = cleaned;
  if (/^\-?\d{1,3}(\.\d{3})+,\d+$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^\-?\d+,\d{1,4}$/.test(cleaned) && !cleaned.includes('.')) {
    normalized = cleaned.replace(',', '.');
  } else {
    normalized = cleaned.replace(/,/g, '');
  }

  const n = parseFloat(normalized.replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(n)) return 0;
  return negative ? -Math.abs(n) : n;
}

/**
 * Parses ISO (YYYY-MM-DD), DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, MM/DD/YYYY (when obvious),
 * compact YYYYMMDD, and datetime strings reliably across brokers.
 */
export function parseDateFlexible(raw, dateOrder = 'dmy') {
  if (!raw) return null;
  let str = String(raw).trim().replace(/^"|"$/g, '');
  if (!str) return null;

  // Convert Arabic-Indic digits so Egyptian Arabic statements parse seamlessly
  str = str.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

  // Compact YYYYMMDD (e.g. IBKR exports)
  let m = str.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) {
    const [, y, mo, d] = m;
    const year = +y, month = +mo, day = +d;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        ts: Date.UTC(year, month - 1, day),
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD (with optional time, comma or T separator)
  m = str.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})(?:[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const [, y, mo, d, hh = '0', mm = '0', ss = '0'] = m;
    const year = +y, month = +mo, day = +d;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        ts: Date.UTC(year, month - 1, day, +hh, +mm, +ss),
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
  }

  // DD/MM/YYYY or MM/DD/YYYY using file-wide detected dateOrder (prevents buy/sell swaps!)
  m = str.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})(?:[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    let [, p1, p2, y, hh = '0', mm = '0', ss = '0'] = m;
    let day = dateOrder === 'mdy' ? +p2 : +p1;
    let month = dateOrder === 'mdy' ? +p1 : +p2;
    const year = y.length === 2 ? (2000 + +y) : +y;
    if (month > 12 && day <= 12) [day, month] = [month, day];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        ts: Date.UTC(year, month - 1, day, +hh, +mm, +ss),
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
  }

  // Fallback native parser ("Jan 5, 2025", "05-Jan-2025", RFC dates)
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getUTCFullYear();
    const month = parsed.getUTCMonth() + 1;
    const day = parsed.getUTCDate();
    return {
      ts: parsed.getTime(),
      iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    };
  }
  return null;
}

export function getCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function formatDisplayDate(dateOrMs, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const locale = getLang() === 'ar' ? 'ar-EG' : 'en-US';
  return new Date(dateOrMs).toLocaleDateString(locale, options);
}

const activeAnimations = new WeakMap();

export function cancelValueAnimation(el) {
  if (!el) return;
  const rafId = activeAnimations.get(el);
  if (rafId) {
    cancelAnimationFrame(rafId);
    activeAnimations.delete(el);
  }
}

export function animateValue(el, end, { duration = 650, isCurrency = false } = {}) {
  if (!el) return;
  cancelValueAnimation(el);

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const renderFinal = () => {
    el.textContent = isCurrency ? fmt(end) : String(Math.round(end));
  };
  if (reduced || !Number.isFinite(end)) {
    renderFinal();
    return;
  }

  const startTime = performance.now();
  const step = (now) => {
    const progress = Math.min((now - startTime) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 4);
    const val = eased * end;
    el.textContent = isCurrency ? fmt(val) : String(Math.round(val));
    if (progress < 1) {
      activeAnimations.set(el, requestAnimationFrame(step));
    } else {
      activeAnimations.delete(el);
      renderFinal();
    }
  };
  activeAnimations.set(el, requestAnimationFrame(step));
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
