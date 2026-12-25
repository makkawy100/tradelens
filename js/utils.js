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

export function parseNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const cleaned = String(raw).trim().replace(/[$€£\s]/g, '');
  // Handle European decimals like "1.234,56" safely
  let normalized = cleaned;
  if (/^\-?\d{1,3}(\.\d{3})+,\d+$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^\-?\d+,\d{1,2}$/.test(cleaned) && !cleaned.includes('.')) {
    normalized = cleaned.replace(',', '.');
  } else {
    normalized = cleaned.replace(/,/g, '');
  }
  const n = parseFloat(normalized.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Parses ISO (YYYY-MM-DD), DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, MM/DD/YYYY (when obvious),
 * and datetime strings reliably without locale surprises.
 */
export function parseDateFlexible(raw) {
  if (!raw) return null;
  const str = String(raw).trim();
  if (!str) return null;

  // YYYY-MM-DD or YYYY/MM/DD (with optional time)
  let m = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const [, y, mo, d, hh = '0', mm = '0', ss = '0'] = m;
    const year = +y, month = +mo, day = +d;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const ts = Date.UTC(year, month - 1, day, +hh, +mm, +ss);
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { ts, iso };
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (defaults to DD/MM for EGX/international brokers; swaps only if second > 12)
  m = str.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    let [, p1, p2, y, hh = '0', mm = '0', ss = '0'] = m;
    let day = +p1, month = +p2;
    const year = +y;
    if (month > 12 && day <= 12) {
      [day, month] = [month, day];
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const ts = Date.UTC(year, month - 1, day, +hh, +mm, +ss);
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { ts, iso };
    }
  }

  // Fallback to native parser (handles "Jan 5, 2025", RFC strings, etc.)
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getUTCFullYear();
    const month = parsed.getUTCMonth() + 1;
    const day = parsed.getUTCDate();
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { ts: parsed.getTime(), iso };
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

// Track active animation frames per element to eliminate race overwrites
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
