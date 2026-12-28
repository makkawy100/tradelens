/* Static EGX signals page: renders external data.js (or data.json fallback) safely under strict CSP. */
(function () {
  "use strict";

  const TF_LABEL = { "1d": "يومي", "15m": "15 دقيقة", "1h": "ساعة" };
  const CAIRO_TZ = "Africa/Cairo";
  const MIXED_LTR_RE = /([A-Za-z][A-Za-z0-9._:/+-]*(?:\s+(?:[A-Za-z][A-Za-z0-9._:/+-]*|\d{1,2}:\d{2}))*|[+-]?\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?|\([+-]?\d+(?:[.,]\d+)?%?\)|[+-]?\d+(?:[.,]\d+)?%?(?:×)?)/g;

  let DATA = {};
  const state = {
    symbol: null,
    chart: null,
    candle: null,
    volume: null,
    ema20: null,
    ema50: null,
    priceLines: [],
    resizeObserver: null,
    lastRightOffset: 4,
    lastChartWidth: 0,
    isIntraday: false,
    search: "",
    trend: "all",
    sortKey: "symbol",
    sortDir: "asc",
  };

  function isObj(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  function isFiniteNum(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return false;
    return Number.isFinite(Number(v));
  }

  function fmt(n, minFrac, maxFrac) {
    if (!isFiniteNum(n)) return "—";
    const opts = {
      minimumFractionDigits: minFrac === undefined ? 2 : minFrac,
      maximumFractionDigits: maxFrac === undefined ? 4 : maxFrac,
    };
    return Number(n).toLocaleString("en-US", opts);
  }

  function fmtPct(n) {
    if (!isFiniteNum(n)) return "—";
    const num = Number(n);
    const sign = num > 0 ? "+" : "";
    return `${sign}${fmt(num, 2, 2)}%`;
  }

  function fmtVol(n) {
    if (!isFiniteNum(n)) return "—";
    const num = Number(n);
    if (num >= 1e6) return `${(num / 1e6).toFixed(2)}M`;
    if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
    return Math.round(num).toLocaleString("en-US");
  }

  function humanizeAge(minutes) {
    if (!isFiniteNum(minutes)) return "غير معروف";
    const m = Math.max(0, Math.round(Number(minutes)));
    if (m < 60) return `${m} دقيقة`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    if (h < 24) return `${h} ساعة` + (rm ? ` و${rm} دقيقة` : "");
    const d = Math.floor(h / 24);
    const rh = h % 24;
    return `${d} يوم` + (rh ? ` و${rh} ساعة` : "");
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function bidi(text, cls) {
    const node = document.createElement("bdi");
    node.dir = "ltr";
    if (cls) node.className = cls;
    node.textContent = text === undefined || text === null ? "—" : String(text);
    return node;
  }

  function appendMixedText(parent, text) {
    const s = text === undefined || text === null ? "" : String(text);
    if (!s) return;
    let last = 0;
    MIXED_LTR_RE.lastIndex = 0;
    let m;
    while ((m = MIXED_LTR_RE.exec(s)) !== null) {
      if (m.index > last) {
        parent.appendChild(document.createTextNode(s.slice(last, m.index)));
      }
      parent.appendChild(bidi(m[0]));
      last = m.index + m[0].length;
    }
    if (last < s.length) {
      parent.appendChild(document.createTextNode(s.slice(last)));
    }
  }

  function clearNode(node) {
    while (node && node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function safeDecodeHash() {
    try {
      const raw = window.location.hash || "";
      return decodeURIComponent(raw.startsWith("#") ? raw.slice(1) : raw).trim().toUpperCase();
    } catch (_err) {
      return "";
    }
  }

  function maybeShowBackLink() {
    const link = document.getElementById("back-to-tradelens");
    if (!link) return;
    const path = window.location.pathname || "";
    link.hidden = !/\/signals(\/|$)/.test(path);
  }

  function showError(message) {
    const panel = document.getElementById("error-panel");
    if (!panel) return;
    clearNode(panel);
    panel.appendChild(el("strong", null, "تنبيه: "));
    panel.appendChild(document.createTextNode(message));
    panel.hidden = false;
  }

  function hideError() {
    const panel = document.getElementById("error-panel");
    if (!panel) return;
    panel.hidden = true;
    clearNode(panel);
  }

  function createCairoFormatters() {
    let fullFmt = null;
    let dateFmt = null;
    let monthFmt = null;
    let timeFmt = null;
    try {
      fullFmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: CAIRO_TZ,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      dateFmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: CAIRO_TZ,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      monthFmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: CAIRO_TZ,
        year: "numeric",
        month: "2-digit",
      });
      timeFmt = new Intl.DateTimeFormat("en-GB", {
        timeZone: CAIRO_TZ,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    } catch (_err) {
      // Fallback handled below via UTC ISO slices.
    }

    function toDate(time) {
      if (isFiniteNum(time)) return new Date(Number(time) * 1000);
      if (isObj(time) && isFiniteNum(time.year) && isFiniteNum(time.month) && isFiniteNum(time.day)) {
        return new Date(Date.UTC(Number(time.year), Number(time.month) - 1, Number(time.day)));
      }
      if (typeof time === "string") {
        const parsed = new Date(time);
        if (!Number.isNaN(parsed.getTime())) return parsed;
      }
      return null;
    }

    function formatDate(d) {
      if (!d) return "";
      if (dateFmt) {
        const parts = dateFmt.formatToParts(d);
        const y = (parts.find((p) => p.type === "year") || {}).value;
        const m = (parts.find((p) => p.type === "month") || {}).value;
        const day = (parts.find((p) => p.type === "day") || {}).value;
        if (y && m && day) return `${y}-${m}-${day}`;
      }
      return d.toISOString().slice(0, 10);
    }

    function formatDateTime(d) {
      if (!d) return "";
      if (fullFmt) {
        const parts = fullFmt.formatToParts(d);
        const y = (parts.find((p) => p.type === "year") || {}).value;
        const m = (parts.find((p) => p.type === "month") || {}).value;
        const day = (parts.find((p) => p.type === "day") || {}).value;
        let hr = (parts.find((p) => p.type === "hour") || {}).value;
        const min = (parts.find((p) => p.type === "minute") || {}).value;
        if (hr === "24") hr = "00";
        if (y && m && day && hr && min) return `${y}-${m}-${day} ${hr}:${min}`;
      }
      return d.toISOString().slice(0, 16).replace("T", " ");
    }

    function formatTime(d) {
      if (!d) return "";
      if (timeFmt) {
        const s = timeFmt.format(d);
        return s.startsWith("24:") ? `00:${s.slice(3)}` : s;
      }
      return d.toISOString().slice(11, 16);
    }

    function formatTick(time, tickMarkType) {
      const d = toDate(time);
      if (!d) return "";
      // LightweightCharts TickMarkType: 0=Year, 1=Month, 2=DayOfMonth, 3=Time, 4=TimeWithSeconds
      if (tickMarkType === 0) {
        return formatDate(d).slice(0, 4);
      }
      if (tickMarkType === 1) {
        if (monthFmt) {
          const parts = monthFmt.formatToParts(d);
          const y = (parts.find((p) => p.type === "year") || {}).value;
          const m = (parts.find((p) => p.type === "month") || {}).value;
          if (y && m) return `${y}-${m}`;
        }
        return formatDate(d).slice(0, 7);
      }
      if (state.isIntraday && (tickMarkType === 3 || tickMarkType === 4)) {
        return formatTime(d);
      }
      return formatDate(d).slice(5);
    }

    function formatCrosshair(time) {
      const d = toDate(time);
      if (!d) return "";
      return state.isIntraday ? formatDateTime(d) : formatDate(d);
    }

    return { formatTick, formatCrosshair };
  }

  const cairoFmt = createCairoFormatters();

  function computeLiveEgxMarket() {
    try {
      const now = new Date();
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: CAIRO_TZ,
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(now);
      const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
      const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      const dow = dayMap[get("weekday")];
      const hour = Number(get("hour")) % 24;
      const minute = Number(get("minute"));
      const mins = hour * 60 + minute;
      const isTradingDay = dow >= 0 && dow <= 4; // Sun-Thu
      const isOpen = isTradingDay && mins >= 600 && mins < 870; // 10:00 - 14:30 Cairo
      if (isOpen) {
        return { is_open: true, label: "السوق مفتوح", detail: "يغلق 14:30 بتوقيت القاهرة" };
      }
      const nextNames = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
      let nextDow = dow;
      if (isTradingDay && mins < 600) {
        nextDow = dow;
      } else {
        nextDow = (dow + 1) % 7;
        while (nextDow === 5 || nextDow === 6) nextDow = (nextDow + 1) % 7;
      }
      return { is_open: false, label: "السوق مقفول", detail: `يفتح ${nextNames[nextDow]} 10:00 بتوقيت القاهرة` };
    } catch (_err) {
      return isObj(DATA.market) ? DATA.market : { is_open: false, label: "حالة السوق غير متاحة", detail: "" };
    }
  }

  function renderStatus() {
    const pills = document.getElementById("status-pills");
    clearNode(pills);
    const market = computeLiveEgxMarket();
    const sources = isObj(DATA.sources) ? DATA.sources : {};
    const daily = isObj(sources.daily) ? sources.daily : {};
    const intraday = isObj(sources.intraday) ? sources.intraday : {};
    const liveOverlay = isObj(sources.live_overlay) ? sources.live_overlay : {};
    const symbols = Array.isArray(DATA.symbols) ? DATA.symbols : [];
    const failed = Array.isArray(DATA.failed) ? DATA.failed : [];

    const marketPill = el("span", `pill ${market.is_open ? "open" : "closed"}`);
    const marketLabel = market.label || "حالة السوق غير متاحة";
    if (market.detail) {
      appendMixedText(marketPill, `${marketLabel} · ${market.detail}`);
    } else {
      marketPill.textContent = marketLabel;
    }
    pills.appendChild(marketPill);

    const dailyPill = el("span", "pill");
    appendMixedText(dailyPill, `يومي: ${daily.provider || "—"} · إغلاق`);
    pills.appendChild(dailyPill);

    if (liveOverlay.active) {
      const livePill = el("span", "pill delay");
      const liveProv = liveOverlay.provider === "tradingview" ? "TradingView Egypt" : (liveOverlay.provider || "TradingView Egypt");
      const ovCount = Array.isArray(liveOverlay.overlaid_symbols)
        ? liveOverlay.overlaid_symbols.length
        : (isFiniteNum(liveOverlay.overlaid_count) ? Number(liveOverlay.overlaid_count) : null);
      const countText = ovCount !== null ? ` · ${ovCount} سهم` : "";
      appendMixedText(livePill, `تغطية حية: ${liveProv}${countText}`);
      pills.appendChild(livePill);
    }

    if (intraday.available) {
      const intraPill = el("span", "pill delay");
      appendMixedText(
        intraPill,
        `15 دقيقة: ${intraday.provider || "—"} · متأخر ${isFiniteNum(intraday.delay_minutes) ? intraday.delay_minutes : "—"} دقيقة`
      );
      pills.appendChild(intraPill);
    } else {
      pills.appendChild(el("span", "pill muted", "15 دقيقة: مش متاح"));
    }

    pills.appendChild(el("span", "pill muted", `${symbols.length} سهم`));
    if (failed.length) {
      pills.appendChild(el("span", "pill delay", `تعذّر تحديث ${failed.length} سهم`));
    }

    const fresh = isObj(DATA.freshness) ? DATA.freshness : {};
    const delayTitle = document.getElementById("delay-title");
    delayTitle.textContent = intraday.available ? "البيانات متأخرة." : "بيانات إغلاق يومي.";

    const delayText = document.getElementById("delay-text");
    clearNode(delayText);
    const segments = [];
    segments.push(`آخر شمعة يومية: ${fresh.bar_time_label || "—"} (عمرها ${humanizeAge(fresh.bar_age_minutes)})`);
    if (liveOverlay.active) {
      const ovLabel = liveOverlay.provider === "tradingview" ? "TradingView Egypt" : (liveOverlay.provider || "TradingView Egypt");
      segments.push(`تغطية أسعار ومؤشرات حية لبعض الأسهم من ${ovLabel}`);
    }
    if (intraday.available) {
      segments.push(`إطار 15 دقيقة من ${intraday.provider || "مصدر خارجي"}`);
    } else if (intraday.reason) {
      segments.push("إطار 15 دقيقة غير متاح حالياً (لا يوجد مصدر بيانات مرخّص)");
    } else {
      segments.push("إطار 15 دقيقة غير متاح");
    }
    appendMixedText(delayText, " " + segments.join(" · "));

    const marketBar = document.getElementById("market-bar");
    marketBar.textContent = fresh.bar_time_label || "—";
    document.getElementById("market-age").textContent = `عمرها ${humanizeAge(fresh.bar_age_minutes)}`;

    const disclaimerEl = document.getElementById("disclaimer-text");
    if (disclaimerEl && DATA.disclaimer) {
      disclaimerEl.textContent = String(DATA.disclaimer);
    }

    const footerNote = document.getElementById("footer-note");
    if (footerNote && DATA.generated_at_label) {
      clearNode(footerNote);
      footerNote.appendChild(document.createTextNode("المصدر: "));
      footerNote.appendChild(bidi(daily.provider === "yahoo" || !daily.provider ? "Yahoo Finance" : daily.provider));
      footerNote.appendChild(document.createTextNode("، شموع إغلاق يومي. "));
      if (liveOverlay.active) {
        const ovLabel = liveOverlay.provider === "tradingview" ? "TradingView Egypt" : (liveOverlay.provider || "TradingView Egypt");
        footerNote.appendChild(document.createTextNode("تغطية الأسعار والمؤشرات الحية للأسهم المجمّدة أو المنقسمة أو المتباينة: "));
        footerNote.appendChild(bidi(ovLabel));
        if (liveOverlay.fetched_at_label || liveOverlay.updated_at_label) {
          footerNote.appendChild(document.createTextNode(" ("));
          footerNote.appendChild(bidi(String(liveOverlay.fetched_at_label || liveOverlay.updated_at_label)));
          footerNote.appendChild(document.createTextNode(")"));
        }
        footerNote.appendChild(document.createTextNode(". "));
      }
      if (intraday.available) {
        footerNote.appendChild(document.createTextNode("إطار 15 دقيقة من "));
        footerNote.appendChild(bidi(intraday.provider || "مصدر مرخّص"));
        footerNote.appendChild(document.createTextNode(" متأخر "));
        footerNote.appendChild(bidi(String(isFiniteNum(intraday.delay_minutes) ? intraday.delay_minutes : "—")));
        footerNote.appendChild(document.createTextNode(" دقيقة. "));
      } else {
        footerNote.appendChild(
          document.createTextNode("إطار 15 دقيقة غير متاح في النسخة الحالية لأن مفيش مصدر مجاني لبيانات 15 دقيقة بيسمح بالوصول الآلي. ")
        );
      }
      footerNote.appendChild(document.createTextNode("آخر تحديث للبيانات: "));
      const gen = bidi(String(DATA.generated_at_label));
      gen.id = "generated-at";
      footerNote.appendChild(gen);
      footerNote.appendChild(document.createTextNode("."));
      const genMs = Date.parse(DATA.generated_at || "");
      if (Number.isFinite(genMs) && Date.now() - genMs > 36 * 3600 * 1000) {
        const stale = document.createElement("strong");
        stale.textContent = " تنبيه: البيانات قديمة (أكثر من يوم ونصف) — لا تعتمد عليها قبل التحديث.";
        footerNote.appendChild(stale);
      }
    }
  }

  function renderSignals() {
    const container = document.getElementById("signals");
    clearNode(container);
    const meta = document.getElementById("signals-meta");
    const signals = Array.isArray(DATA.signals) ? DATA.signals : [];
    const timeframes = Array.isArray(DATA.timeframes) ? DATA.timeframes : [];
    const missing = timeframes.filter((t) => isObj(t) && !t.available);
    meta.textContent = `${signals.length} إشارة · ${
      missing.length
        ? "إطار ناقص: " + missing.map((m) => TF_LABEL[m.timeframe] || m.timeframe || "—").join("، ")
        : "كل الإطارات متاحة"
    }`;

    if (!signals.length) {
      const box = el("div", "empty");
      box.appendChild(el("div", null, "مفيش إشارة مكتملة الشروط على شمعة آخر جلسة."));
      const explain = el("div", null);
      appendMixedText(
        explain,
        "القاعدة: لازم قاعدتين فنيتين على الأقل (كسر نطاق بحجم، تقاطع EMA20/50، تقاطع MACD، خروج RSI من تشبع) يتفقوا على نفس الاتجاه. لو قاعدة واحدة بس اتطابقت، مفيش إشارة."
      );
      box.appendChild(explain);
      container.appendChild(box);
      return;
    }

    signals.forEach((signal) => {
      if (!isObj(signal)) return;
      const dir = signal.direction === "up" ? "up" : "down";
      const sym = String(signal.symbol || "—");
      const card = el("article", `card ${dir}`);
      if (state.symbol && sym === state.symbol) card.classList.add("is-selected");
      card.dataset.symbol = sym;
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", `عرض شارت ${sym} — إشارة ${dir === "up" ? "صعود" : "هبوط"}`);

      const head = el("div", "card-head");
      head.appendChild(bidi(sym, "sym"));
      head.appendChild(el("span", `dir ${dir}`, dir === "up" ? "صعود" : "هبوط"));
      card.appendChild(head);

      const barLine = el("div", "bar-line");
      appendMixedText(barLine, `${signal.timeframe || "—"} · الشمعة `);
      const bTime = el("b", null);
      bTime.appendChild(bidi(signal.bar_time_label || "—"));
      barLine.appendChild(bTime);
      barLine.appendChild(el("span", "age", ` · عمرها ${humanizeAge(signal.bar_age_minutes)}`));
      if (isFiniteNum(signal.delay_minutes)) {
        barLine.appendChild(el("span", null, ` · تأخير المصدر ${signal.delay_minutes} دقيقة`));
      }
      card.appendChild(barLine);

      const levels = el("div", "levels");
      [
        ["السعر", fmt(signal.price)],
        ["دخول", fmt(signal.entry)],
        ["وقف", fmt(signal.stop)],
        ["هدف 1", fmt(signal.target1)],
        ["هدف 2", fmt(signal.target2)],
        ["R:R", isFiniteNum(signal.risk_reward) ? fmt(signal.risk_reward, 2, 2) : "—"],
      ].forEach(([label, value]) => {
        const row = el("div");
        const labelEl = el("span", null);
        if (label === "R:R") {
          labelEl.appendChild(bidi(label));
        } else {
          labelEl.textContent = label;
        }
        row.appendChild(labelEl);
        row.appendChild(bidi(value));
        levels.appendChild(row);
      });
      card.appendChild(levels);

      const ruleList = Array.isArray(signal.rules) ? signal.rules : [];
      if (ruleList.length) {
        const rules = el("ul", "rules");
        ruleList.forEach((rule) => {
          const li = el("li", null);
          li.appendChild(document.createTextNode("• "));
          appendMixedText(li, isObj(rule) ? rule.detail || rule.name || "" : String(rule));
          rules.appendChild(li);
        });
        card.appendChild(rules);
      }

      const chips = el("div", "chips");
      const ind = isObj(signal.indicators) ? signal.indicators : {};
      if (isFiniteNum(ind.rsi14)) {
        const c = el("span", "chip");
        c.appendChild(bidi(`RSI ${Math.round(Number(ind.rsi14))}`));
        chips.appendChild(c);
      }
      if (isFiniteNum(ind.atr14)) {
        const c = el("span", "chip");
        c.appendChild(bidi(`ATR ${fmt(ind.atr14)}`));
        chips.appendChild(c);
      }
      if (isFiniteNum(ind.resistance_20)) {
        const c = el("span", "chip");
        c.appendChild(document.createTextNode("مقاومة "));
        c.appendChild(bidi(fmt(ind.resistance_20)));
        chips.appendChild(c);
      }
      if (isFiniteNum(ind.support_20)) {
        const c = el("span", "chip");
        c.appendChild(document.createTextNode("دعم "));
        c.appendChild(bidi(fmt(ind.support_20)));
        chips.appendChild(c);
      }
      if (isFiniteNum(signal.confirmations)) {
        chips.appendChild(el("span", "chip", `${signal.confirmations} تأكيد`));
      }
      if (signal.is_stale) {
        chips.appendChild(el("span", "chip warn", "شمعة قديمة"));
      }
      card.appendChild(chips);

      const activate = () => selectSymbol(sym, true);
      card.addEventListener("click", activate);
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          activate();
        }
      });
      container.appendChild(card);
    });
  }

  function getSortValue(row, key) {
    if (!isObj(row)) return null;
    const val = row[key];
    if (key === "symbol" || key === "trend" || key === "bar_time_label") {
      return val === null || val === undefined || val === "" ? null : String(val);
    }
    return isFiniteNum(val) ? Number(val) : null;
  }

  function getFilteredQuotes() {
    const quotes = Array.isArray(DATA.quotes) ? DATA.quotes.filter(isObj) : [];
    const q = state.search.trim().toLowerCase();
    const filtered = quotes.filter((row) => {
      if (state.trend !== "all" && row.trend !== state.trend) return false;
      if (q) {
        const sym = String(row.symbol || "").toLowerCase();
        const trend = String(row.trend || "").toLowerCase();
        if (!sym.includes(q) && !trend.includes(q)) return false;
      }
      return true;
    });

    const dir = state.sortDir === "desc" ? -1 : 1;
    const key = state.sortKey;
    filtered.sort((a, b) => {
      const va = getSortValue(a, key);
      const vb = getSortValue(b, key);
      if (va === null && vb === null) {
        return String(a.symbol || "").localeCompare(String(b.symbol || ""), "en");
      }
      if (va === null) return 1; // Always push nulls last
      if (vb === null) return -1;
      if (typeof va === "string" && typeof vb === "string") {
        const cmp = va.localeCompare(vb, key === "trend" ? "ar" : "en");
        return cmp !== 0 ? cmp * dir : String(a.symbol || "").localeCompare(String(b.symbol || ""), "en");
      }
      const cmp = va - vb;
      return cmp !== 0 ? cmp * dir : String(a.symbol || "").localeCompare(String(b.symbol || ""), "en");
    });
    return filtered;
  }

  function updateSortHeaders() {
    document.querySelectorAll("#quotes thead th").forEach((th) => {
      const btn = th.querySelector(".sort-btn");
      if (!btn) return;
      const key = btn.dataset.sort;
      const ind = btn.querySelector(".sort-indicator");
      if (key === state.sortKey) {
        th.setAttribute("aria-sort", state.sortDir === "asc" ? "ascending" : "descending");
        if (ind) ind.textContent = state.sortDir === "asc" ? "▲" : "▼";
      } else {
        th.setAttribute("aria-sort", "none");
        if (ind) ind.textContent = "";
      }
    });
  }

  function renderQuotes() {
    const tbody = document.querySelector("#quotes tbody");
    clearNode(tbody);
    const totalQuotes = Array.isArray(DATA.quotes) ? DATA.quotes.length : 0;
    const rows = getFilteredQuotes();
    const meta = document.getElementById("quotes-meta");
    if (rows.length !== totalQuotes) {
      meta.textContent = `${rows.length} من ${totalQuotes} سهم · مصدر يومي`;
    } else {
      meta.textContent = `${totalQuotes} سهم · مصدر يومي`;
    }
    updateSortHeaders();

    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = el(
        "td",
        "empty-cell",
        totalQuotes === 0 ? "لا توجد أسعار متاحة حاليًا." : "لا توجد أسهم مطابقة لخيارات البحث أو التصفية."
      );
      td.colSpan = 8;
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    rows.forEach((row) => {
      const sym = String(row.symbol || "—");
      const tr = document.createElement("tr");
      tr.className = "row";
      if (state.symbol && sym === state.symbol) {
        tr.classList.add("is-selected");
        tr.setAttribute("aria-current", "true");
      }
      tr.dataset.symbol = sym;
      tr.tabIndex = 0;

      const symCell = el("td", "sym-cell");
      const symWrap = el("span", "sym-wrap");
      symWrap.appendChild(bidi(sym));
      const dq = Array.isArray(row.data_quality) ? row.data_quality : [];
      const warnText = row.warning ? String(row.warning) : "";
      const isTv = row.price_source === "tradingview";
      if (dq.includes("stale_feed")) {
        const label = isTv ? "بيانات مجمّدة — سعر حي" : "بيانات مجمّدة";
        const b = el("span", "dq-badge dq-stale", label);
        const tip = warnText || (isTv ? "شموع Yahoo مجمّدة؛ السعر والمؤشرات محدثة من TradingView Egypt" : "شموع هذا السهم مجمّدة بدون تغير");
        b.title = tip;
        b.setAttribute("aria-label", tip);
        symWrap.appendChild(b);
      }
      if (dq.includes("possible_split")) {
        const b = el("span", "dq-badge dq-split", "انقسام محتمل");
        const tip = warnText || "قفزة سعرية كبيرة محتمل أن تكون انقسام أسهم غير معدّل";
        b.title = tip;
        b.setAttribute("aria-label", tip);
        symWrap.appendChild(b);
      }
      if (isTv && !dq.includes("stale_feed")) {
        const b = el("span", "dq-badge dq-live", "TV");
        const tip = warnText || "السعر والمؤشرات محدّثة من TradingView Egypt";
        b.title = tip;
        b.setAttribute("aria-label", tip);
        symWrap.appendChild(b);
      }
      symCell.appendChild(symWrap);
      tr.appendChild(symCell);

      const closeCell = el("td", "num");
      closeCell.appendChild(bidi(fmt(row.last_close)));
      tr.appendChild(closeCell);

      const change = row.change_pct;
      const changeCls = !isFiniteNum(change)
        ? "muted-text"
        : Number(change) > 0
          ? "up-text"
          : Number(change) < 0
            ? "down-text"
            : "muted-text";
      const changeCell = el("td", `num ${changeCls}`);
      changeCell.appendChild(bidi(fmtPct(change)));
      tr.appendChild(changeCell);

      const trendCls = row.trend === "صاعد" ? "up-text" : row.trend === "هابط" ? "down-text" : "muted-text";
      tr.appendChild(el("td", trendCls, row.trend || "—"));

      const rsiCell = el("td", "num");
      rsiCell.appendChild(bidi(isFiniteNum(row.rsi14) ? String(Math.round(Number(row.rsi14))) : "—"));
      tr.appendChild(rsiCell);

      const timeCell = el("td", "date-cell");
      timeCell.appendChild(bidi(row.bar_time_label || "—"));
      tr.appendChild(timeCell);

      tr.appendChild(el("td", "age-cell", humanizeAge(row.bar_age_minutes)));

      const delayCell = el("td", null);
      const delayLabel = isTv && isFiniteNum(row.delay_minutes) && Number(row.delay_minutes) > 0
        ? `تغطية ${row.delay_minutes} دقيقة`
        : row.interval === "1d"
          ? "إغلاق يومي"
          : isFiniteNum(row.delay_minutes)
            ? `${row.delay_minutes} دقيقة`
            : "—";
      delayCell.appendChild(el("span", `badge ${row.is_stale ? "stale" : ""}`, delayLabel));
      tr.appendChild(delayCell);

      const activate = () => selectSymbol(sym, true);
      tr.addEventListener("click", activate);
      tr.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          activate();
        }
      });
      tbody.appendChild(tr);
    });
  }

  function updateSelectionHighlights() {
    document.querySelectorAll("#signals .card").forEach((card) => {
      card.classList.toggle("is-selected", Boolean(state.symbol && card.dataset.symbol === state.symbol));
    });
    document.querySelectorAll("#quotes tbody tr.row").forEach((tr) => {
      const selected = Boolean(state.symbol && tr.dataset.symbol === state.symbol);
      tr.classList.toggle("is-selected", selected);
      if (selected) tr.setAttribute("aria-current", "true");
      else tr.removeAttribute("aria-current");
    });
  }

  function getAvailableSymbols() {
    const syms = Array.isArray(DATA.symbols) ? DATA.symbols : [];
    const charts = isObj(DATA.charts) ? DATA.charts : {};
    const out = syms.slice();
    Object.keys(charts).forEach((k) => {
      if (!out.includes(k)) out.push(k);
    });
    return out;
  }

  function renderOptions() {
    const select = document.getElementById("symbol-select");
    clearNode(select);
    const symbols = getAvailableSymbols();
    if (!symbols.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "لا توجد أسهم";
      select.appendChild(opt);
      select.disabled = true;
      state.symbol = null;
      return;
    }
    select.disabled = false;
    symbols.forEach((symbol) => {
      const option = document.createElement("option");
      option.value = symbol;
      option.textContent = symbol;
      select.appendChild(option);
    });
    const hash = safeDecodeHash();
    state.symbol = symbols.includes(hash) ? hash : symbols[0];
    select.value = state.symbol;
  }

  function showChartMessage(msg) {
    const box = document.getElementById("chart-empty");
    if (!box) return;
    box.textContent = msg;
    box.hidden = false;
  }

  function hideChartMessage() {
    const box = document.getElementById("chart-empty");
    if (!box) return;
    box.hidden = true;
    box.textContent = "";
  }

  function sanitizeBars(rawBars) {
    if (!Array.isArray(rawBars)) return [];
    const byTime = new Map();
    for (let i = 0; i < rawBars.length; i += 1) {
      const b = rawBars[i];
      if (!isObj(b)) continue;
      if (!isFiniteNum(b.time) || !isFiniteNum(b.open) || !isFiniteNum(b.high) || !isFiniteNum(b.low) || !isFiniteNum(b.close)) {
        continue;
      }
      const time = Number(b.time);
      const open = Number(b.open);
      const rawHigh = Number(b.high);
      const rawLow = Number(b.low);
      const close = Number(b.close);
      if (close <= 0) continue;
      const high = Math.max(open, rawHigh, rawLow, close);
      const low = Math.min(open, rawHigh, rawLow, close);
      const volume = isFiniteNum(b.volume) && Number(b.volume) >= 0 ? Number(b.volume) : null;
      byTime.set(time, { time, open, high, low, close, volume });
    }
    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  function sanitizeLine(rawPoints) {
    if (!Array.isArray(rawPoints)) return [];
    const byTime = new Map();
    for (let i = 0; i < rawPoints.length; i += 1) {
      const p = rawPoints[i];
      if (!isObj(p) || !isFiniteNum(p.time) || !isFiniteNum(p.value)) continue;
      const time = Number(p.time);
      byTime.set(time, { time, value: Number(p.value) });
    }
    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  function clearPriceLines() {
    if (!state.candle || !state.priceLines.length) {
      state.priceLines = [];
      return;
    }
    state.priceLines.forEach((pl) => {
      try {
        state.candle.removePriceLine(pl);
      } catch (_err) {
        // Ignore already-removed lines.
      }
    });
    state.priceLines = [];
  }

  function buildChart() {
    if (state.chart) return true;
    if (!window.LightweightCharts || typeof window.LightweightCharts.createChart !== "function") {
      showChartMessage("تعذّر تحميل مكتبة الشارت. يمكنك متابعة جدول الأسعار والإشارات أعلاه.");
      return false;
    }
    const container = document.getElementById("chart");
    clearNode(container);
    const width = container.clientWidth || container.parentElement.clientWidth || 320;
    const height = window.innerWidth <= 640 ? 300 : 380;
    const initialRightOffset = window.innerWidth <= 640 ? 12 : 4;
    state.lastRightOffset = initialRightOffset;
    state.lastChartWidth = width;
    const pal = getChartPalette();
    const chart = window.LightweightCharts.createChart(container, {
      layout: { background: { color: pal.bg }, textColor: pal.text },
      grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
      rightPriceScale: { borderColor: pal.border },
      timeScale: {
        borderColor: pal.border,
        timeVisible: state.isIntraday,
        secondsVisible: false,
        fixLeftEdge: true,
        rightOffset: initialRightOffset,
        tickMarkFormatter: cairoFmt.formatTick,
      },
      localization: {
        timeFormatter: cairoFmt.formatCrosshair,
      },
      crosshair: { mode: window.LightweightCharts.CrosshairMode.Normal },
      height,
      width,
    });

    state.volume = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    state.candle = chart.addCandlestickSeries({
      upColor: pal.up,
      downColor: pal.down,
      borderUpColor: pal.up,
      borderDownColor: pal.down,
      wickUpColor: pal.up,
      wickDownColor: pal.down,
    });
    state.candle.priceScale().applyOptions({
      scaleMargins: { top: 0.08, bottom: 0.24 },
    });

    state.ema20 = chart.addLineSeries({
      color: pal.accent,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    state.ema50 = chart.addLineSeries({
      color: pal.warn,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    state.chart = chart;

    if (typeof ResizeObserver === "function") {
      if (state.resizeObserver) state.resizeObserver.disconnect();
      state.resizeObserver = new ResizeObserver(() => {
        if (!state.chart) return;
        const w = container.clientWidth;
        if (w <= 0) return;
        const h = window.innerWidth <= 640 ? 300 : 380;
        const prevOffset = state.lastRightOffset || 4;
        const nextOffset = window.innerWidth <= 640 ? 12 : 4;
        const prevWidth = state.lastChartWidth || w;
        const crossedBreakpoint = (prevWidth <= 640) !== (w <= 640) || Math.abs(w - prevWidth) > prevWidth * 0.3;
        const ts = state.chart.timeScale();
        let nearEnd = true;
        try {
          if (typeof ts.scrollPosition === "function") {
            const sp = ts.scrollPosition();
            nearEnd = !Number.isFinite(sp) || sp <= prevOffset + 3;
          }
        } catch (_err) {
          nearEnd = true;
        }
        state.chart.applyOptions({
          width: w,
          height: h,
          timeScale: { rightOffset: nextOffset },
        });
        state.lastRightOffset = nextOffset;
        state.lastChartWidth = w;
        if (nearEnd) {
          try {
            if (crossedBreakpoint && typeof ts.fitContent === "function") {
              ts.fitContent();
            } else if (typeof ts.scrollToRealTime === "function") {
              ts.scrollToRealTime();
            }
          } catch (_err) {
            // Ignore resize edge cases.
          }
        }
      });
      state.resizeObserver.observe(container);
    }
    return true;
  }

  function destroyChart() {
    clearPriceLines();
    if (state.resizeObserver) {
      state.resizeObserver.disconnect();
      state.resizeObserver = null;
    }
    if (state.chart) {
      try {
        state.chart.remove();
      } catch (_err) {
        // Ignore teardown errors.
      }
      state.chart = null;
      state.candle = null;
      state.volume = null;
      state.ema20 = null;
      state.ema50 = null;
    }
  }

  function renderChartStats(symbol, chartData) {
    const stats = document.getElementById("chart-stats");
    if (!stats) return;
    clearNode(stats);
    if (!symbol) return;

    const quote = (Array.isArray(DATA.quotes) ? DATA.quotes : []).find((q) => isObj(q) && q.symbol === symbol) || {};
    const liveQ = isObj(chartData.live_quote) ? chartData.live_quote : null;
    const isTv = quote.price_source === "tradingview" || Boolean(liveQ);
    const close = isTv && isFiniteNum(liveQ && liveQ.last_close)
      ? liveQ.last_close
      : isTv && isFiniteNum(quote.last_close)
        ? quote.last_close
        : (isFiniteNum(chartData.last_close) ? chartData.last_close : quote.last_close);
    const change = isTv && isFiniteNum(liveQ && liveQ.change_pct)
      ? liveQ.change_pct
      : isTv && isFiniteNum(quote.change_pct)
        ? quote.change_pct
        : (isFiniteNum(chartData.change_pct) ? chartData.change_pct : quote.change_pct);
    const trend = (isTv && liveQ && liveQ.trend) || quote.trend || null;

    stats.appendChild(bidi(symbol, "stat-sym"));
    if (isFiniteNum(close)) {
      stats.appendChild(bidi(fmt(close), "stat-price"));
    }
    if (isFiniteNum(change)) {
      const cls = Number(change) > 0 ? "up-text" : Number(change) < 0 ? "down-text" : "muted-text";
      stats.appendChild(bidi(fmtPct(change), `stat-change ${cls}`));
    }
    if (trend) {
      const tCls = trend === "صاعد" ? "up" : trend === "هابط" ? "down" : "neutral";
      stats.appendChild(el("span", `dir ${tCls} stat-trend`, trend));
    }
    if (isTv) {
      const srcPill = el("span", "source-pill");
      srcPill.appendChild(bidi("TradingView"));
      srcPill.title = "السعر والمؤشرات المعروضة أعلاه من TradingView Egypt";
      stats.appendChild(srcPill);
    }
  }

  function renderChartWarning(symbol, chartData) {
    const box = document.getElementById("chart-warning");
    if (!box) return;
    clearNode(box);
    box.classList.remove("is-stale", "is-info");
    if (!symbol) {
      box.hidden = true;
      return;
    }
    const quote = (Array.isArray(DATA.quotes) ? DATA.quotes : []).find((q) => isObj(q) && q.symbol === symbol) || {};
    const chartWarn = chartData && chartData.chart_warning ? String(chartData.chart_warning) : "";
    const quoteWarn = quote.warning ? String(quote.warning) : "";
    const dq = Array.isArray(chartData && chartData.data_quality)
      ? chartData.data_quality
      : (Array.isArray(quote.data_quality) ? quote.data_quality : []);
    const message = chartWarn || quoteWarn;
    if (!message) {
      box.hidden = true;
      return;
    }
    const isStale = dq.includes("stale_feed");
    const isSplit = dq.includes("possible_split");
    if (isStale) box.classList.add("is-stale");
    else if (!isSplit) box.classList.add("is-info");

    const hasPrefix = /^(تنبيه|ملاحظة)\s*[:：]/.test(message.trim());
    if (hasPrefix) {
      const parts = message.trim().split(/([:：])/);
      const head = (parts[0] || "") + (parts[1] || "");
      const body = parts.slice(2).join("");
      box.appendChild(el("strong", null, head + " "));
      appendMixedText(box, body.trim());
    } else {
      box.appendChild(el("strong", null, isStale ? "تنبيه بيانات مجمّدة: " : isSplit ? "تنبيه جودة البيانات: " : "ملاحظة: "));
      appendMixedText(box, message);
    }
    box.hidden = false;
  }

  function drawChart() {
    const symbol = state.symbol;
    const charts = isObj(DATA.charts) ? DATA.charts : {};
    const chartData = symbol && isObj(charts[symbol]) ? charts[symbol] : null;
    const ageEl = document.getElementById("chart-age");
    const noteEl = document.getElementById("chart-note");

    if (!symbol || !chartData) {
      if (state.chart) {
        clearPriceLines();
        state.candle.setData([]);
        state.volume.setData([]);
        state.ema20.setData([]);
        state.ema50.setData([]);
      }
      renderChartStats(null, {});
      renderChartWarning(null, null);
      ageEl.textContent = "—";
      noteEl.textContent = symbol ? `لا توجد بيانات شارت متاحة للسهم ${symbol}.` : "لا توجد بيانات شارت متاحة حاليًا.";
      showChartMessage(noteEl.textContent);
      return;
    }

    const interval = String(chartData.interval || "1d");
    state.isIntraday = interval.endsWith("m") || interval.endsWith("h");
    renderChartStats(symbol, chartData);
    renderChartWarning(symbol, chartData);

    const bars = sanitizeBars(chartData.bars);
    const ema20 = sanitizeLine(chartData.ema20);
    const ema50 = sanitizeLine(chartData.ema50);

    ageEl.textContent = "";
    ageEl.appendChild(document.createTextNode("آخر شمعة "));
    ageEl.appendChild(bidi(chartData.bar_time_label || "—"));
    ageEl.appendChild(document.createTextNode(` · عمرها ${humanizeAge(chartData.bar_age_minutes)}`));

    clearNode(noteEl);
    noteEl.appendChild(bidi(symbol));
    noteEl.appendChild(document.createTextNode(` · ${TF_LABEL[interval] || interval} · `));
    noteEl.appendChild(bidi(chartData.source || "—"));
    noteEl.appendChild(document.createTextNode(` · ${bars.length} شمعة · `));
    const d20 = el("span", "legend-item");
    d20.appendChild(el("span", "legend-dot ema20"));
    d20.appendChild(bidi("EMA20"));
    noteEl.appendChild(d20);
    noteEl.appendChild(document.createTextNode(" · "));
    const d50 = el("span", "legend-item");
    d50.appendChild(el("span", "legend-dot ema50"));
    d50.appendChild(bidi("EMA50"));
    noteEl.appendChild(d50);
    noteEl.appendChild(document.createTextNode(" · "));
    const dv = el("span", "legend-item");
    dv.appendChild(el("span", "legend-dot vol"));
    const lastVol = bars.length && bars[bars.length - 1].volume !== null ? bars[bars.length - 1].volume : null;
    dv.appendChild(document.createTextNode("الحجم"));
    if (lastVol !== null) {
      dv.appendChild(document.createTextNode(" "));
      dv.appendChild(bidi(fmtVol(lastVol)));
    }
    noteEl.appendChild(dv);

    if (!buildChart()) return;

    state.chart.applyOptions({
      timeScale: { timeVisible: state.isIntraday },
    });

    if (!bars.length) {
      clearPriceLines();
      state.candle.setData([]);
      state.volume.setData([]);
      state.ema20.setData([]);
      state.ema50.setData([]);
      showChartMessage(`لا توجد شموع صالحة لعرض السهم ${symbol}.`);
      return;
    }

    hideChartMessage();
    state.candle.setData(
      bars.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }))
    );
    const volumeBars = bars
      .filter((b) => b.volume !== null)
      .map((b) => ({
        time: b.time,
        value: b.volume,
        color: b.close >= b.open ? "rgba(47, 191, 113, 0.28)" : "rgba(229, 72, 77, 0.28)",
      }));
    state.volume.setData(volumeBars);
    state.ema20.setData(ema20);
    state.ema50.setData(ema50);

    clearPriceLines();
    const signal = (Array.isArray(DATA.signals) ? DATA.signals : []).find(
      (s) => isObj(s) && s.symbol === symbol
    );
    if (signal) {
      const lineDefs = [
        [signal.entry, "#4a9eff", "دخول"],
        [signal.stop, "#e5484d", "وقف"],
        [signal.target1, "#2fbf71", "هدف 1"],
      ];
      lineDefs.forEach(([price, color, title]) => {
        if (!isFiniteNum(price)) return;
        const pl = state.candle.createPriceLine({
          price: Number(price),
          color,
          lineWidth: 1,
          lineStyle: window.LightweightCharts.LineStyle.Dashed,
          axisLabelVisible: true,
          title,
        });
        state.priceLines.push(pl);
      });
    }

    try {
      state.chart.timeScale().fitContent();
    } catch (_err) {
      // Single-bar or zero-width edge cases.
    }
  }

  function selectSymbol(symbol, scrollToChart) {
    if (!symbol) return;
    const symbols = getAvailableSymbols();
    if (!symbols.includes(symbol)) return;
    state.symbol = symbol;
    const select = document.getElementById("symbol-select");
    if (select) select.value = symbol;
    if (window.history && window.history.replaceState) {
      try {
        window.history.replaceState(null, "", `#${encodeURIComponent(symbol)}`);
      } catch (_err) {
        // Ignore on restricted history origins.
      }
    }
    updateSelectionHighlights();
    drawChart();
    if (scrollToChart) {
      const panel = document.getElementById("chart-panel");
      if (panel && typeof panel.scrollIntoView === "function") {
        panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  function bindControls() {
    document.getElementById("symbol-select").addEventListener("change", (event) => {
      selectSymbol(event.target.value, false);
    });

    document.getElementById("refresh").addEventListener("click", () => {
      window.location.reload();
    });

    const searchInput = document.getElementById("quotes-search");
    searchInput.addEventListener("input", () => {
      state.search = searchInput.value || "";
      renderQuotes();
    });

    document.querySelectorAll("#trend-filters .filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const trend = btn.dataset.trend || "all";
        state.trend = trend;
        document.querySelectorAll("#trend-filters .filter-btn").forEach((other) => {
          const active = other === btn;
          other.classList.toggle("active", active);
          other.setAttribute("aria-pressed", active ? "true" : "false");
        });
        renderQuotes();
      });
    });

    document.querySelectorAll("#quotes thead .sort-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sort;
        if (!key) return;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = key;
          state.sortDir = key === "symbol" || key === "trend" ? "asc" : "desc";
        }
        renderQuotes();
      });
    });

    window.addEventListener("hashchange", () => {
      const hash = safeDecodeHash();
      if (hash && getAvailableSymbols().includes(hash) && hash !== state.symbol) {
        selectSymbol(hash, false);
      }
    });

    window.addEventListener("pagehide", destroyChart);
  }

  function renderAll() {
    renderStatus();
    renderOptions();
    renderSignals();
    renderQuotes();
    drawChart();
  }

  const THEME_STORAGE_KEY = "portfolio_theme";

  function getActiveTheme() {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
    } catch (_err) {
      return "dark";
    }
  }

  function getChartPalette() {
    const isLight = getActiveTheme() === "light";
    if (isLight) {
      return {
        bg: "#ffffff",
        text: "#4f5968",
        grid: "rgba(17, 22, 31, 0.06)",
        border: "#e1e6ee",
        up: "#059669",
        down: "#dc2626",
        accent: "#059669",
        warn: "#d97706",
      };
    }
    return {
      bg: "#12151b",
      text: "#9aa3b2",
      grid: "rgba(255, 255, 255, 0.05)",
      border: "#222834",
      up: "#00d97e",
      down: "#ff5457",
      accent: "#00d97e",
      warn: "#ffb800",
    };
  }

  function applyTheme(next) {
    const valid = next === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", valid);
    const metaScheme = document.querySelector('meta[name="color-scheme"]');
    if (metaScheme) metaScheme.setAttribute("content", valid);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, valid);
    } catch (_err) {
      // ignore storage errors
    }
    const btn = document.getElementById("themeToggle");
    if (btn) {
      btn.textContent = valid === "dark" ? "☀️ المظهر الفاتح" : "🌙 المظهر الداكن";
    }
    if (state.chart) {
      const pal = getChartPalette();
      state.chart.applyOptions({
        layout: { background: { color: pal.bg }, textColor: pal.text },
        grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
        rightPriceScale: { borderColor: pal.border },
        timeScale: { borderColor: pal.border },
      });
      if (state.candle) {
        state.candle.applyOptions({
          upColor: pal.up,
          downColor: pal.down,
          borderUpColor: pal.up,
          borderDownColor: pal.down,
          wickUpColor: pal.up,
          wickDownColor: pal.down,
        });
      }
      if (state.ema20) state.ema20.applyOptions({ color: pal.accent });
      if (state.ema50) state.ema50.applyOptions({ color: pal.warn });
    }
  }

  function bindThemeToggle() {
    applyTheme(getActiveTheme());
    const btn = document.getElementById("themeToggle");
    if (!btn) return;
    btn.addEventListener("click", () => {
      applyTheme(getActiveTheme() === "dark" ? "light" : "dark");
    });
  }

  function formatNowCairo() {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: CAIRO_TZ,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(new Date());
      const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
      return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
    } catch (_e) {
      return "";
    }
  }

  function computeLiveEma(bars, period) {
    if (!bars.length) return null;
    const k = 2 / (period + 1);
    let ema = Number(bars[0].close);
    for (let i = 1; i < bars.length; i++) {
      ema = Number(bars[i].close) * k + ema * (1 - k);
    }
    return bars.length >= period ? ema : null;
  }

  function computeLiveRsi(bars, period) {
    if (bars.length <= period) return null;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = Number(bars[i].close) - Number(bars[i - 1].close);
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    for (let i = period + 1; i < bars.length; i++) {
      const diff = Number(bars[i].close) - Number(bars[i - 1].close);
      avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
      avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
    }
    return avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  async function overlayLiveData() {
    if (typeof window.fetch !== "function" || !isObj(DATA)) return;
    const quotes = Array.isArray(DATA.quotes) ? DATA.quotes : [];
    const symbols = quotes.map((q) => q && q.symbol).filter(Boolean);
    if (!symbols.length) return;
    const nowLabel = formatNowCairo();

    // 1. Batch-fetch live quotes via /api/prices (25 per batch)
    const chunks = [];
    for (let i = 0; i < symbols.length; i += 25) {
      chunks.push(symbols.slice(i, i + 25));
    }
    let updatedCount = 0;
    try {
      const results = await Promise.all(
        chunks.map((chunk) =>
          window.fetch(`/api/prices?symbols=${encodeURIComponent(chunk.join(","))}`)
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        )
      );
      const liveMap = new Map();
      for (const res of results) {
        const src = res && (res.quotes || res.prices);
        const list = Array.isArray(src) ? src : isObj(src) ? Object.values(src) : [];
        for (const item of list) {
          if (item && item.symbol && isFiniteNum(item.price)) {
            liveMap.set(String(item.symbol).toUpperCase(), item);
          }
        }
      }
      for (const q of quotes) {
        const hit = liveMap.get(String(q.symbol).toUpperCase());
        if (!hit) continue;
        q.last_close = Number(hit.price);
        if (isFiniteNum(hit.changePct)) q.change_pct = Number(hit.changePct);
        q.price_source = "live";
        if (nowLabel) q.bar_time_label = nowLabel;
        q.bar_age_minutes = 0;
        updatedCount += 1;
      }
    } catch (_err) {
      // keep snapshot data gracefully
    }

    // 2. Fetch live daily bars (merged with {ISIN}.CA 60m) for the active chart symbol
    try {
      const symRes = await window.fetch("../data/egx_symbols_unified.json", { cache: "no-store" });
      const symJson = symRes.ok ? await symRes.json() : null;
      const isinMap = new Map();
      if (symJson && Array.isArray(symJson.symbols)) {
        for (const s of symJson.symbols) {
          if (s && s.ticker && s.isin) isinMap.set(String(s.ticker).toUpperCase(), String(s.isin).toUpperCase());
        }
      }
      const activeSym = state.symbol || (quotes[0] && quotes[0].symbol) || "COMI";
      const qs = new URLSearchParams({ symbol: activeSym, interval: "1d", type: "egx_stock", v: "14" });
      if (isinMap.has(activeSym)) qs.set("isin", isinMap.get(activeSym));
      const chartRes = await window.fetch(`/api/chart?${qs.toString()}`);
      if (chartRes.ok) {
        const cj = await chartRes.json();
        if (cj && Array.isArray(cj.bars) && cj.bars.length) {
          if (!isObj(DATA.charts)) DATA.charts = {};
          const existing = isObj(DATA.charts[activeSym]) ? DATA.charts[activeSym] : {};
          const lastBar = cj.bars[cj.bars.length - 1];
          const rawTs = Number(lastBar.time);
          const barDate = Number.isFinite(rawTs) && rawTs > 1e8 ? new Date(rawTs > 1e11 ? rawTs : rawTs * 1000) : null;
          const dtLabel = barDate
            ? (() => {
                const parts = new Intl.DateTimeFormat("en-CA", {
                  timeZone: CAIRO_TZ,
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                }).formatToParts(barDate);
                const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
                return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
              })()
            : String(lastBar.time || "").slice(0, 16);
          const ageMins = barDate ? Math.max(0, Math.round((Date.now() - barDate.getTime()) / 60000)) : 0;
          const prevClose = cj.bars.length >= 2 ? Number(cj.bars[cj.bars.length - 2].close) : Number(lastBar.open);
          const liveChgPct = prevClose > 0 ? ((Number(lastBar.close) - prevClose) / prevClose) * 100 : 0;
          DATA.charts[activeSym] = {
            ...existing,
            bars: cj.bars,
            source: "yahoo+isin",
            last_close: Number(lastBar.close),
            change_pct: liveChgPct,
            bar_time_label: dtLabel || existing.bar_time_label,
            bar_age_minutes: ageMins,
          };
          if (isObj(DATA.freshness) && dtLabel) {
            DATA.freshness.bar_time_label = dtLabel;
            DATA.freshness.bar_age_minutes = ageMins;
          }
          const aq = quotes.find((x) => x.symbol === activeSym);
          if (aq) {
            aq.last_close = Number(lastBar.close);
            aq.change_pct = liveChgPct;
            const liveRsi = computeLiveRsi(cj.bars, 14);
            const liveEma20 = computeLiveEma(cj.bars, 20);
            const liveEma50 = computeLiveEma(cj.bars, 50);
            if (isFiniteNum(liveRsi)) aq.rsi14 = liveRsi;
            if (isFiniteNum(liveEma20)) aq.ema20 = liveEma20;
            if (isFiniteNum(liveEma50)) aq.ema50 = liveEma50;
            if (dtLabel) aq.bar_time_label = dtLabel;
            aq.bar_age_minutes = ageMins;
          }
          updatedCount += 1;
        }
      }
    } catch (_err) {
      // keep snapshot chart gracefully
    }

    if (updatedCount > 0) {
      const genEl = document.getElementById("generated-at");
      if (genEl && nowLabel) genEl.textContent = nowLabel;
      renderAll();
    }
  }

  function loadDataAndBoot() {
    bindThemeToggle();
    maybeShowBackLink();
    bindControls();

    if (isObj(window.__DATA__) && Object.keys(window.__DATA__).length > 0) {
      DATA = window.__DATA__;
      hideError();
      renderAll();
      overlayLiveData();
      return;
    }

    if (typeof window.fetch !== "function") {
      showError("تعذّر تحميل بيانات السوق (data.js مفقود).");
      renderAll();
      return;
    }

    showChartMessage("جارٍ تحميل البيانات...");
    window
      .fetch("./data.json", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (!isObj(json)) throw new Error("invalid payload");
        DATA = json;
        hideError();
        renderAll();
        overlayLiveData();
      })
      .catch(() => {
        DATA = {};
        showError("تعذّر تحميل بيانات السوق من data.js أو data.json. جرّب إعادة التحميل لاحقًا.");
        renderAll();
      });
  }

  loadDataAndBoot();
})();
