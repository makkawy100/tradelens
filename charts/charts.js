(function () {
  "use strict";

  const THEME_KEY = "portfolio_theme";

  const state = {
    quotes: [],
    quoteMap: new Map(),
    charts: {},
    symbols: [],
    symbolMap: new Map(),
    activeSymbol: "COMI",
    visibleBars: 95,
    hoverIdx: null,
    marketFilter: "all",
    activeTool: "cross",
    viewMode: "desktop",
    indicators: {
      ema20: true,
      ema50: true,
      sma20: false,
      volume: true,
      lastLine: true,
    },
  };

  function getTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
    } catch (_e) {
      return "dark";
    }
  }

  function palette() {
    if (getTheme() === "light") {
      return {
        bg: "#ffffff",
        grid: "rgba(17, 22, 31, 0.06)",
        text: "#4f5968",
        axisText: "#4f5968",
        up: "#059669",
        down: "#dc2626",
        volUp: "rgba(5, 150, 105, 0.25)",
        volDown: "rgba(220, 38, 38, 0.25)",
        ema20: "#059669",
        ema50: "#d97706",
        sma20: "#2563eb",
        cross: "rgba(17, 22, 31, 0.28)",
        chipText: "#ffffff",
      };
    }
    return {
      bg: "#12151b",
      grid: "rgba(255, 255, 255, 0.05)",
      text: "#9aa3b2",
      axisText: "#9aa3b2",
      up: "#00d97e",
      down: "#ff5457",
      volUp: "rgba(0, 217, 126, 0.28)",
      volDown: "rgba(255, 84, 87, 0.28)",
      ema20: "#00d97e",
      ema50: "#ffb800",
      sma20: "#3b82f6",
      cross: "rgba(244, 246, 250, 0.26)",
      chipText: "#0a0b0d",
    };
  }

  function applyTheme(next) {
    const valid = next === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", valid);
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute("content", valid);
    try {
      localStorage.setItem(THEME_KEY, valid);
    } catch (_e) {
      // ignore storage errors
    }
    const btn = document.getElementById("themeToggle");
    if (btn) btn.textContent = valid === "dark" ? "Light" : "Dark";
    drawChart();
  }

  function fmt(n, d = 2) {
    const num = Number(n);
    if (!Number.isFinite(num)) return "—";
    return num.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function fmtPct(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return "—";
    return `${num > 0 ? "+" : ""}${num.toFixed(2)}%`;
  }

  function fmtVol(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return "—";
    if (num >= 1e6) return `${(num / 1e6).toFixed(2)}M`;
    if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
    return Math.round(num).toLocaleString("en-US");
  }

  function calcEMA(bars, period) {
    if (!bars.length) return [];
    const k = 2 / (period + 1);
    const out = new Array(bars.length).fill(null);
    let ema = bars[0].close;
    for (let i = 0; i < bars.length; i++) {
      ema = i === 0 ? bars[i].close : bars[i].close * k + ema * (1 - k);
      if (i >= period - 1) out[i] = ema;
    }
    return out;
  }

  function calcSMA(bars, period) {
    const out = new Array(bars.length).fill(null);
    let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= period) sum -= bars[i - period].close;
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function normalizeBars(raw) {
    if (!raw) return [];
    const list = Array.isArray(raw) ? raw : Array.isArray(raw.bars) ? raw.bars : Array.isArray(raw.candles) ? raw.candles : [];
    const out = [];
    for (const b of list) {
      if (!b || typeof b !== "object") continue;
      const open = Number(b.open ?? b.o);
      const high = Number(b.high ?? b.h);
      const low = Number(b.low ?? b.l);
      const close = Number(b.close ?? b.c);
      const volume = Number(b.volume ?? b.v ?? 0);
      if (![open, high, low, close].every(Number.isFinite) || close <= 0) continue;
      const time = b.time ?? b.date ?? b.t ?? b.label ?? "";
      out.push({ open, high, low, close, volume: Number.isFinite(volume) ? Math.max(0, volume) : 0, time: String(time) });
    }
    return out;
  }

  function getActiveBars() {
    const raw = state.charts[state.activeSymbol];
    const all = normalizeBars(raw);
    if (!all.length) return [];
    const count = Math.min(all.length, state.visibleBars);
    return all.slice(all.length - count);
  }

  function updateLegend(bars) {
    const sym = state.activeSymbol;
    const meta = state.symbolMap.get(sym);
    const quote = state.quoteMap.get(sym);

    document.getElementById("tbTicker").textContent = sym;
    document.getElementById("tbName").textContent = (meta && (meta.name_en || meta.name_ar)) || sym;
    document.getElementById("lgSym").textContent = sym;
    document.getElementById("lgMeta").textContent = meta && meta.type === "egx_stock" ? "EGX · 1D" : "1D";

    const badge = document.getElementById("lgTrend");
    const chg = quote ? Number(quote.change_pct) : null;
    if (Number.isFinite(chg)) {
      badge.textContent = fmtPct(chg);
      badge.className = "legend-badge " + (chg > 0 ? "up" : chg < 0 ? "down" : "");
    } else {
      badge.textContent = "—";
      badge.className = "legend-badge";
    }

    const ohlcEl = document.getElementById("lgOhlc");
    const indsEl = document.getElementById("lgInds");
    if (!bars.length) {
      ohlcEl.textContent = "O — · H — · L — · C —";
      indsEl.textContent = "";
      return;
    }

    const idx = state.hoverIdx !== null && state.hoverIdx >= 0 && state.hoverIdx < bars.length ? state.hoverIdx : bars.length - 1;
    const b = bars[idx];
    ohlcEl.textContent = `O ${fmt(b.open)} · H ${fmt(b.high)} · L ${fmt(b.low)} · C ${fmt(b.close)} · V ${fmtVol(b.volume)}`;

    const parts = [];
    if (state.indicators.ema20) {
      const e20 = calcEMA(bars, 20)[idx];
      if (Number.isFinite(e20)) parts.push(`EMA20 ${fmt(e20)}`);
    }
    if (state.indicators.ema50) {
      const e50 = calcEMA(bars, 50)[idx];
      if (Number.isFinite(e50)) parts.push(`EMA50 ${fmt(e50)}`);
    }
    if (state.indicators.sma20) {
      const s20 = calcSMA(bars, 20)[idx];
      if (Number.isFinite(s20)) parts.push(`SMA20 ${fmt(s20)}`);
    }
    indsEl.textContent = parts.join(" · ");
  }

  function formatAxisLabel(rawTime) {
    if (!rawTime) return "";
    const num = Number(rawTime);
    if (Number.isFinite(num) && num > 1e8) {
      const d = new Date(num > 1e11 ? num : num * 1000);
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    const m = String(rawTime).match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[2]}/${m[3]}`;
    return String(rawTime).slice(0, 10);
  }

  function drawChart() {
    const host = document.getElementById("chartHost");
    const canvas = document.getElementById("chartCanvas");
    const statusEl = document.getElementById("chartStatus");
    if (!host || !canvas) return;

    const W = host.clientWidth;
    const H = host.clientHeight;
    if (W < 20 || H < 20) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pal = palette();
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    const bars = getActiveBars();
    updateLegend(bars);

    if (!bars.length) {
      statusEl.hidden = false;
      statusEl.textContent = "No chart series available for this symbol.";
      return;
    }
    const frozenTail = bars.length >= 20 ? bars.slice(-20) : [];
    const isFrozen = frozenTail.length >= 20 && frozenTail.every((b) => b.close === frozenTail[0].close && b.volume === 0);
    if (isFrozen) {
      statusEl.hidden = false;
      statusEl.textContent = "Intraday series required for this symbol.";
      return;
    }
    statusEl.hidden = true;

    const rightPad = 68;
    const bottomPad = 28;
    const topPad = 14;
    const plotW = Math.max(10, W - rightPad);
    const plotH = Math.max(10, H - topPad - bottomPad);
    const volH = state.indicators.volume ? plotH * 0.18 : 0;
    const priceH = plotH - (volH ? volH + 10 : 0);

    let hi = -Infinity;
    let lo = Infinity;
    let maxVol = 0;
    for (const b of bars) {
      if (b.high > hi) hi = b.high;
      if (b.low < lo) lo = b.low;
      if (b.volume > maxVol) maxVol = b.volume;
    }
    if (hi === lo) {
      hi += 1;
      lo -= 1;
    }
    const pad = (hi - lo) * 0.08;
    hi += pad;
    lo -= pad;

    const yPrice = (v) => topPad + ((hi - v) / (hi - lo)) * priceH;
    const step = plotW / bars.length;
    const bodyW = Math.max(2, Math.min(14, step * 0.64));
    const xAt = (i) => i * step + step * 0.5;

    // Grid & Y Axis
    ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.lineWidth = 1;
    const rows = 5;
    for (let r = 0; r <= rows; r++) {
      const val = lo + ((hi - lo) * r) / rows;
      const y = Math.round(yPrice(val)) + 0.5;
      ctx.strokeStyle = pal.grid;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.fillStyle = pal.axisText;
      ctx.fillText(fmt(val), plotW + 8, y + 4);
    }

    // Vertical grid + X Axis
    const labelCount = Math.max(2, Math.floor(plotW / 110));
    const tickEvery = Math.max(1, Math.floor(bars.length / labelCount));
    ctx.textAlign = "center";
    for (let i = 0; i < bars.length; i += tickEvery) {
      const x = Math.round(xAt(i)) + 0.5;
      ctx.strokeStyle = pal.grid;
      ctx.beginPath();
      ctx.moveTo(x, topPad);
      ctx.lineTo(x, topPad + plotH);
      ctx.stroke();
      const lbl = formatAxisLabel(bars[i].time);
      if (lbl) {
        ctx.fillStyle = pal.axisText;
        ctx.fillText(lbl, x, H - 9);
      }
    }
    ctx.textAlign = "left";

    // Volume histogram
    if (state.indicators.volume && maxVol > 0) {
      const volBase = topPad + plotH;
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        const vh = (b.volume / maxVol) * volH;
        ctx.fillStyle = b.close >= b.open ? pal.volUp : pal.volDown;
        ctx.fillRect(xAt(i) - bodyW / 2, volBase - vh, bodyW, vh);
      }
    }

    // Candles
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const cx = xAt(i);
      const isUp = b.close >= b.open;
      const color = isUp ? pal.up : pal.down;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, yPrice(b.high));
      ctx.lineTo(cx, yPrice(b.low));
      ctx.stroke();

      const yOpen = yPrice(b.open);
      const yClose = yPrice(b.close);
      const top = Math.min(yOpen, yClose);
      const h = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillRect(cx - bodyW / 2, top, bodyW, h);
    }

    // Moving average lines
    const drawLine = (values, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < values.length; i++) {
        if (!Number.isFinite(values[i])) continue;
        const x = xAt(i);
        const y = yPrice(values[i]);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    };

    if (state.indicators.ema20) drawLine(calcEMA(bars, 20), pal.ema20);
    if (state.indicators.ema50) drawLine(calcEMA(bars, 50), pal.ema50);
    if (state.indicators.sma20) drawLine(calcSMA(bars, 20), pal.sma20);

    // Last price dashed line + axis pill
    const last = bars[bars.length - 1];
    if (state.indicators.lastLine && last) {
      const yl = yPrice(last.close);
      const isUp = last.close >= last.open;
      const c = isUp ? pal.up : pal.down;
      ctx.strokeStyle = c;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, yl);
      ctx.lineTo(plotW, yl);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = c;
      ctx.fillRect(plotW + 1, yl - 10, rightPad - 3, 20);
      ctx.fillStyle = pal.chipText;
      ctx.font = "bold 11px Inter, system-ui, sans-serif";
      ctx.fillText(fmt(last.close), plotW + 7, yl + 4);
    }

    // Hover crosshair
    if (state.hoverIdx !== null && state.hoverIdx >= 0 && state.hoverIdx < bars.length) {
      const hb = bars[state.hoverIdx];
      const hx = Math.round(xAt(state.hoverIdx)) + 0.5;
      const hy = Math.round(yPrice(hb.close)) + 0.5;
      ctx.strokeStyle = pal.cross;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, topPad);
      ctx.lineTo(hx, topPad + plotH);
      ctx.moveTo(0, hy);
      ctx.lineTo(plotW, hy);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function selectSymbol(sym) {
    const clean = String(sym || "").trim().toUpperCase();
    if (!clean) return;
    state.activeSymbol = clean;
    state.hoverIdx = null;
    try {
      history.replaceState(null, "", `#${encodeURIComponent(clean)}`);
    } catch (_e) {
      // ignore
    }
    renderWatchlist();
    drawChart();
    closeModals();
    const wl = document.getElementById("watchlistPanel");
    if (wl) wl.classList.remove("mobile-open");
    setMobActive("chart");
  }

  function renderWatchlist() {
    const listEl = document.getElementById("wlList");
    if (!listEl) return;
    const filter = (document.getElementById("wlFilter").value || "").trim().toLowerCase();
    listEl.textContent = "";

    const items = state.quotes.filter((q) => {
      if (!filter) return true;
      const meta = state.symbolMap.get(q.symbol);
      const hay = `${q.symbol} ${meta ? meta.name_en + " " + meta.name_ar : ""}`.toLowerCase();
      return hay.includes(filter);
    });

    for (const q of items) {
      const meta = state.symbolMap.get(q.symbol);
      const row = document.createElement("div");
      row.className = "wl-row" + (q.symbol === state.activeSymbol ? " active" : "");

      const left = document.createElement("div");
      const symEl = document.createElement("div");
      symEl.className = "wl-sym";
      symEl.textContent = q.symbol;
      const subEl = document.createElement("div");
      subEl.className = "wl-sub";
      subEl.textContent = (meta && (meta.name_en || meta.name_ar)) || "EGX";
      left.appendChild(symEl);
      left.appendChild(subEl);

      const priceEl = document.createElement("div");
      priceEl.className = "wl-price";
      priceEl.textContent = fmt(q.last_close);

      const chg = Number(q.change_pct);
      const chgEl = document.createElement("div");
      chgEl.className = "wl-chg " + (chg > 0 ? "up" : chg < 0 ? "down" : "flat");
      chgEl.textContent = fmtPct(chg);

      row.appendChild(left);
      row.appendChild(priceEl);
      row.appendChild(chgEl);
      row.addEventListener("click", () => selectSymbol(q.symbol));
      listEl.appendChild(row);
    }
  }

  function renderSearchResults() {
    const out = document.getElementById("searchResults");
    if (!out) return;
    const q = (document.getElementById("symbolSearchInput").value || "").trim().toLowerCase();
    out.textContent = "";

    const matches = state.symbols.filter((s) => {
      if (state.marketFilter === "watchlist" && !s.in_tradelens_watchlist) return false;
      if (state.marketFilter === "egx_stock" && s.type !== "egx_stock") return false;
      if (state.marketFilter === "index" && !String(s.type).includes("index")) return false;
      if (!q) return true;
      return `${s.ticker} ${s.name_en} ${s.name_ar} ${s.isin}`.toLowerCase().includes(q);
    }).slice(0, 80);

    for (const s of matches) {
      const row = document.createElement("div");
      row.className = "sr-row";
      const main = document.createElement("div");
      main.className = "sr-main";
      const t = document.createElement("div");
      t.className = "sr-sym";
      t.textContent = s.ticker;
      const n = document.createElement("div");
      n.className = "sr-name";
      n.textContent = s.name_en || s.name_ar || "";
      main.appendChild(t);
      main.appendChild(n);

      const badge = document.createElement("div");
      badge.className = "sr-meta";
      badge.textContent = state.charts[s.ticker] ? "Chart" : s.type === "egx_stock" ? "EGX" : s.type;

      row.appendChild(main);
      row.appendChild(badge);
      row.addEventListener("click", () => selectSymbol(s.ticker));
      out.appendChild(row);
    }
  }

  function openModal(id) {
    closeModals();
    const el = document.getElementById(id);
    if (el) el.hidden = false;
    if (id === "searchModal") {
      renderSearchResults();
      const input = document.getElementById("symbolSearchInput");
      if (input) input.focus();
    }
  }

  function closeModals() {
    document.querySelectorAll(".modal-backdrop").forEach((m) => {
      m.hidden = true;
    });
  }

  function setMobActive(key) {
    document.querySelectorAll(".mob-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mob === key);
    });
  }

  function bindEvents() {
    document.getElementById("themeToggle").addEventListener("click", () => {
      applyTheme(getTheme() === "dark" ? "light" : "dark");
    });

    document.getElementById("modeToggle").addEventListener("click", () => {
      state.viewMode = state.viewMode === "desktop" ? "mobile" : "desktop";
      const wrap = document.getElementById("terminalWrap");
      wrap.setAttribute("data-view-mode", state.viewMode);
      document.getElementById("modeToggle").textContent = state.viewMode === "desktop" ? "Mobile view" : "Desktop view";
      requestAnimationFrame(drawChart);
    });

    document.getElementById("searchBtn").addEventListener("click", () => openModal("searchModal"));
    document.getElementById("indicatorsBtn").addEventListener("click", () => openModal("indicatorsModal"));

    document.getElementById("watchlistBtn").addEventListener("click", () => {
      document.getElementById("watchlistPanel").classList.toggle("is-hidden");
      requestAnimationFrame(drawChart);
    });

    document.getElementById("wlCloseBtn").addEventListener("click", () => {
      const panel = document.getElementById("watchlistPanel");
      if (state.viewMode === "mobile" || window.innerWidth <= 900) {
        panel.classList.remove("mobile-open");
        setMobActive("chart");
      } else {
        panel.classList.add("is-hidden");
      }
      requestAnimationFrame(drawChart);
    });

    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", closeModals);
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) closeModals();
      });
    });

    document.querySelectorAll("[data-bars]").forEach((pill) => {
      pill.addEventListener("click", () => {
        document.querySelectorAll("[data-bars]").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.visibleBars = Number(pill.dataset.bars) || 95;
        state.hoverIdx = null;
        drawChart();
      });
    });

    document.querySelectorAll(".rail-btn[data-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".rail-btn[data-tool]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.activeTool = btn.dataset.tool;
      });
    });

    document.getElementById("resetChartBtn").addEventListener("click", () => {
      state.visibleBars = 95;
      state.hoverIdx = null;
      document.querySelectorAll("[data-bars]").forEach((p) => {
        p.classList.toggle("active", p.dataset.bars === "95");
      });
      drawChart();
    });

    document.querySelectorAll(".ind-row[data-ind]").forEach((row) => {
      row.addEventListener("click", () => {
        const key = row.dataset.ind;
        state.indicators[key] = !state.indicators[key];
        row.querySelector(".switch").classList.toggle("on", state.indicators[key]);
        drawChart();
      });
    });

    document.getElementById("wlFilter").addEventListener("input", renderWatchlist);
    document.getElementById("symbolSearchInput").addEventListener("input", renderSearchResults);

    document.querySelectorAll("#marketChips [data-mkt]").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll("#marketChips [data-mkt]").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        state.marketFilter = chip.dataset.mkt;
        renderSearchResults();
      });
    });

    document.querySelectorAll(".mob-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.mob;
        const wl = document.getElementById("watchlistPanel");
        if (key === "chart") {
          wl.classList.remove("mobile-open");
          closeModals();
          setMobActive("chart");
          requestAnimationFrame(drawChart);
        } else if (key === "watchlist") {
          closeModals();
          wl.classList.add("mobile-open");
          setMobActive("watchlist");
        } else if (key === "search") {
          wl.classList.remove("mobile-open");
          openModal("searchModal");
          setMobActive("search");
        } else if (key === "indicators") {
          wl.classList.remove("mobile-open");
          openModal("indicatorsModal");
          setMobActive("indicators");
        }
      });
    });

    const canvas = document.getElementById("chartCanvas");
    canvas.addEventListener("mousemove", (e) => {
      const bars = getActiveBars();
      if (!bars.length) return;
      const rect = canvas.getBoundingClientRect();
      const plotW = Math.max(10, rect.width - 68);
      const x = e.clientX - rect.left;
      if (x < 0 || x > plotW) {
        state.hoverIdx = null;
      } else {
        state.hoverIdx = Math.min(bars.length - 1, Math.max(0, Math.floor((x / plotW) * bars.length)));
      }
      drawChart();
    });
    canvas.addEventListener("mouseleave", () => {
      state.hoverIdx = null;
      drawChart();
    });

    window.addEventListener("resize", drawChart);
  }

  async function boot() {
    applyTheme(getTheme());
    bindEvents();

    const hashSym = decodeURIComponent((location.hash || "").replace(/^#/, "")).trim().toUpperCase();
    if (hashSym) state.activeSymbol = hashSym;

    try {
      const [sigRes, symRes] = await Promise.all([
        fetch("../signals/data.json", { cache: "no-store" }),
        fetch("../data/egx_symbols_unified.json", { cache: "no-store" }),
      ]);
      if (sigRes.ok) {
        const sigData = await sigRes.json();
        state.quotes = Array.isArray(sigData.quotes) ? sigData.quotes : [];
        state.charts = sigData.charts && typeof sigData.charts === "object" ? sigData.charts : {};
        for (const q of state.quotes) {
          if (q && q.symbol) state.quoteMap.set(String(q.symbol).toUpperCase(), q);
        }
      }
      if (symRes.ok) {
        const symData = await symRes.json();
        state.symbols = Array.isArray(symData.symbols) ? symData.symbols : [];
        for (const s of state.symbols) {
          if (s && s.ticker) state.symbolMap.set(String(s.ticker).toUpperCase(), s);
        }
      }
    } catch (_err) {
      // show empty state gracefully if fetch fails
    }

    if (!state.charts[state.activeSymbol] && state.quotes.length) {
      const fallback = state.quotes.find((q) => state.charts[q.symbol]);
      if (fallback) state.activeSymbol = fallback.symbol;
    }

    renderWatchlist();
    drawChart();
  }

  boot();
})();
