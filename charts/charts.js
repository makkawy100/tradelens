(function () {
  "use strict";

  const THEME_KEY = "portfolio_theme";
  const DRAWINGS_KEY = "tradelens_chart_drawings_v1";

  const state = {
    quotes: [],
    quoteMap: new Map(),
    staticCharts: {},
    liveCache: new Map(),
    symbols: [],
    symbolMap: new Map(),
    activeSymbol: "COMI",
    interval: "1d",
    visibleCount: 90,
    endOffset: 0,
    hoverIdx: null,
    loading: false,
    loadError: "",
    marketFilter: "all",
    wlTab: "active",
    activeTool: "cross",
    pendingPoint: null,
    isPanning: false,
    panStartX: 0,
    panStartOffset: 0,
    drawings: {},
    indicators: {
      ema20: true,
      ema50: true,
      sma20: false,
      rsi14: true,
      volume: true,
      lastLine: true,
    },
  };

  try {
    const savedDrawings = JSON.parse(localStorage.getItem(DRAWINGS_KEY) || "{}");
    if (savedDrawings && typeof savedDrawings === "object") state.drawings = savedDrawings;
  } catch (_e) {
    state.drawings = {};
  }

  function saveDrawings() {
    try {
      localStorage.setItem(DRAWINGS_KEY, JSON.stringify(state.drawings));
    } catch (_e) {
      // ignore storage errors
    }
  }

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
        axisText: "#4f5968",
        up: "#059669",
        down: "#dc2626",
        volUp: "rgba(5, 150, 105, 0.25)",
        volDown: "rgba(220, 38, 38, 0.25)",
        ema20: "#059669",
        ema50: "#d97706",
        sma20: "#2563eb",
        draw: "#2563eb",
        drawSoft: "rgba(37, 99, 235, 0.12)",
        cross: "rgba(17, 22, 31, 0.28)",
        chipText: "#ffffff",
      };
    }
    return {
      bg: "#12151b",
      grid: "rgba(255, 255, 255, 0.05)",
      axisText: "#9aa3b2",
      up: "#00d97e",
      down: "#ff5457",
      volUp: "rgba(0, 217, 126, 0.28)",
      volDown: "rgba(255, 84, 87, 0.28)",
      ema20: "#00d97e",
      ema50: "#ffb800",
      sma20: "#3b82f6",
      draw: "#3b82f6",
      drawSoft: "rgba(59, 130, 246, 0.14)",
      cross: "rgba(244, 246, 250, 0.28)",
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
      // ignore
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

  function calcRSI(bars, period = 14) {
    const out = new Array(bars.length).fill(null);
    if (bars.length <= period) return out;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = bars[i].close - bars[i - 1].close;
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = period + 1; i < bars.length; i++) {
      const diff = bars[i].close - bars[i - 1].close;
      avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
      avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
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
      out.push({
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) && volume > 0 ? volume : 0,
        time: b.time ?? b.date ?? b.t ?? b.label ?? "",
      });
    }
    return out;
  }

  function isFrozenSeries(bars) {
    if (!bars || bars.length < 20) return false;
    const tail = bars.slice(-20);
    return tail.every((b) => b.close === tail[0].close && b.volume === 0);
  }

  function intervalLabel(iv) {
    if (iv === "15m") return "15m";
    if (iv === "60m") return "1H";
    if (iv === "1wk") return "1W";
    return "1D";
  }

  function cacheKey(sym, iv) {
    return `${sym}|${iv}`;
  }

  function getAllBars() {
    const key = cacheKey(state.activeSymbol, state.interval);
    const live = state.liveCache.get(key);
    if (live && live.length) return live;
    if (state.interval === "1d") {
      const staticBars = normalizeBars(state.staticCharts[state.activeSymbol]);
      if (staticBars.length && !isFrozenSeries(staticBars)) return staticBars;
    }
    return [];
  }

  function getWindowInfo(allBars) {
    const total = allBars.length;
    if (!total) return { start: 0, end: 0, bars: [] };
    const count = Math.min(total, Math.max(15, state.visibleCount));
    const maxOffset = Math.max(0, total - count);
    const offset = Math.min(maxOffset, Math.max(0, state.endOffset));
    state.endOffset = offset;
    const end = total - offset;
    const start = Math.max(0, end - count);
    return { start, end, bars: allBars.slice(start, end) };
  }

  function getChartGeometry(W, H) {
    const rightPad = W <= 500 ? 60 : 72;
    const bottomPad = 26;
    const topPad = 12;
    const plotW = Math.max(20, W - rightPad);
    const plotH = Math.max(20, H - topPad - bottomPad);
    const volH = state.indicators.volume ? plotH * 0.17 : 0;
    const priceH = plotH - (volH ? volH + 8 : 0);
    return { rightPad, bottomPad, topPad, plotW, plotH, volH, priceH };
  }

  function computeScale(bars) {
    let hi = -Infinity;
    let lo = Infinity;
    let maxVol = 0;
    for (const b of bars) {
      if (b.high > hi) hi = b.high;
      if (b.low < lo) lo = b.low;
      if (b.volume > maxVol) maxVol = b.volume;
    }
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) return { hi: 1, lo: 0, maxVol: 0 };
    if (hi === lo) {
      hi += 1;
      lo -= 1;
    }
    const pad = (hi - lo) * 0.09;
    return { hi: hi + pad, lo: lo - pad, maxVol };
  }

  function formatAxisLabel(rawTime) {
    if (rawTime === null || rawTime === undefined || rawTime === "") return "";
    const num = Number(rawTime);
    if (Number.isFinite(num) && num > 1e8) {
      const d = new Date(num > 1e11 ? num : num * 1000);
      if (state.interval === "15m" || state.interval === "60m") {
        return d.toLocaleString("en-US", {
          timeZone: "Africa/Cairo",
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
      }
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    const m = String(rawTime).match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[2]}/${m[3]}`;
    return String(rawTime).slice(0, 10);
  }

  function updateLegend(allBars, win) {
    const sym = state.activeSymbol;
    const meta = state.symbolMap.get(sym);
    const quote = state.quoteMap.get(sym);
    const bars = win.bars;

    document.getElementById("tbTicker").textContent = sym;
    document.getElementById("tbName").textContent = (meta && (meta.name_en || meta.name_ar)) || sym;
    document.getElementById("lgSym").textContent = sym;
    const mktLabel = meta && meta.type === "egx_stock" ? "EGX" : meta && meta.type ? meta.type.replace(/_/g, " ").toUpperCase() : "MKT";
    document.getElementById("lgMeta").textContent = `${mktLabel} · ${intervalLabel(state.interval)}`;

    const badge = document.getElementById("lgTrend");
    let chg = quote && state.interval === "1d" ? Number(quote.change_pct) : null;
    if (!Number.isFinite(chg) && bars.length >= 2) {
      const prev = bars[bars.length - 2].close;
      if (prev > 0) chg = ((bars[bars.length - 1].close - prev) / prev) * 100;
    }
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

    const relIdx = state.hoverIdx !== null && state.hoverIdx >= 0 && state.hoverIdx < bars.length ? state.hoverIdx : bars.length - 1;
    const absIdx = win.start + relIdx;
    const b = bars[relIdx];
    ohlcEl.textContent = `O ${fmt(b.open)} · H ${fmt(b.high)} · L ${fmt(b.low)} · C ${fmt(b.close)} · V ${fmtVol(b.volume)}`;

    const parts = [];
    if (state.indicators.ema20) {
      const v = calcEMA(allBars, 20)[absIdx];
      if (Number.isFinite(v)) parts.push(`EMA20 ${fmt(v)}`);
    }
    if (state.indicators.ema50) {
      const v = calcEMA(allBars, 50)[absIdx];
      if (Number.isFinite(v)) parts.push(`EMA50 ${fmt(v)}`);
    }
    if (state.indicators.sma20) {
      const v = calcSMA(allBars, 20)[absIdx];
      if (Number.isFinite(v)) parts.push(`SMA20 ${fmt(v)}`);
    }
    if (state.indicators.rsi14) {
      const v = calcRSI(allBars, 14)[absIdx];
      if (Number.isFinite(v)) parts.push(`RSI ${fmt(v, 1)}`);
    }
    indsEl.textContent = parts.join(" · ");
  }

  function getSymbolDrawings() {
    return Array.isArray(state.drawings[state.activeSymbol]) ? state.drawings[state.activeSymbol] : [];
  }

  function drawOverlays(ctx, geom, scale, win, pal) {
    const list = getSymbolDrawings();
    if (!list.length) return;
    const { topPad, plotW, priceH, rightPad } = geom;
    const step = plotW / Math.max(1, win.bars.length);
    const xOfAbs = (absIdx) => (absIdx - win.start + 0.5) * step;
    const yOfPrice = (p) => topPad + ((scale.hi - p) / (scale.hi - scale.lo)) * priceH;

    for (const d of list) {
      if (d.type === "hline") {
        const y = yOfPrice(d.price);
        if (y < topPad - 10 || y > topPad + priceH + 10) continue;
        ctx.strokeStyle = pal.draw;
        ctx.lineWidth = 1.3;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = pal.draw;
        ctx.fillRect(plotW + 1, y - 9, rightPad - 3, 18);
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 10.5px Inter, system-ui, sans-serif";
        ctx.fillText(fmt(d.price), plotW + 6, y + 3.5);
      } else if (d.type === "trend") {
        const x1 = xOfAbs(d.i1);
        const y1 = yOfPrice(d.p1);
        const x2 = xOfAbs(d.i2);
        const y2 = yOfPrice(d.p2);
        ctx.strokeStyle = pal.draw;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.fillStyle = pal.draw;
        ctx.beginPath();
        ctx.arc(x1, y1, 3.5, 0, Math.PI * 2);
        ctx.arc(x2, y2, 3.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.type === "rect") {
        const x1 = xOfAbs(d.i1);
        const y1 = yOfPrice(d.p1);
        const x2 = xOfAbs(d.i2);
        const y2 = yOfPrice(d.p2);
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.max(2, Math.abs(x2 - x1));
        const rh = Math.max(2, Math.abs(y2 - y1));
        ctx.fillStyle = pal.drawSoft;
        ctx.strokeStyle = pal.draw;
        ctx.lineWidth = 1.2;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);
        const pct = d.p1 > 0 ? ((d.p2 - d.p1) / d.p1) * 100 : 0;
        ctx.fillStyle = pal.draw;
        ctx.font = "bold 11px Inter, system-ui, sans-serif";
        ctx.fillText(fmtPct(pct), rx + 6, ry + 14);
      } else if (d.type === "fib") {
        const levels = [0, 0.236, 0.382, 0.5, 0.618, 1];
        const minX = Math.min(xOfAbs(d.i1), xOfAbs(d.i2));
        const maxX = Math.max(xOfAbs(d.i1), xOfAbs(d.i2), minX + 120);
        const diff = d.p2 - d.p1;
        ctx.font = "10.5px Inter, system-ui, sans-serif";
        for (const lv of levels) {
          const price = d.p1 + diff * lv;
          const y = yOfPrice(price);
          ctx.strokeStyle = lv === 0.5 || lv === 0.618 ? "#ffb800" : pal.draw;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.max(0, minX), y);
          ctx.lineTo(Math.min(plotW, maxX), y);
          ctx.stroke();
          ctx.fillStyle = lv === 0.5 || lv === 0.618 ? "#ffb800" : pal.draw;
          ctx.fillText(`${(lv * 100).toFixed(1)}% (${fmt(price)})`, Math.max(4, minX + 4), y - 3);
        }
      }
    }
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

    const allBars = getAllBars();
    const win = getWindowInfo(allBars);
    const bars = win.bars;
    updateLegend(allBars, win);

    if (state.loading && !bars.length) {
      statusEl.hidden = false;
      statusEl.textContent = "Loading chart data...";
      return;
    }
    if (!bars.length) {
      statusEl.hidden = false;
      statusEl.textContent = state.loadError || "No chart data available for this symbol and timeframe.";
      return;
    }
    statusEl.hidden = true;

    const geom = getChartGeometry(W, H);
    const { topPad, plotW, plotH, volH, priceH, rightPad } = geom;
    const scale = computeScale(bars);
    const yPrice = (v) => topPad + ((scale.hi - v) / (scale.hi - scale.lo)) * priceH;
    const step = plotW / bars.length;
    const bodyW = Math.max(2, Math.min(14, step * 0.64));
    const xAt = (i) => i * step + step * 0.5;

    // Grid & Y Axis
    ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.lineWidth = 1;
    for (let r = 0; r <= 5; r++) {
      const val = scale.lo + ((scale.hi - scale.lo) * r) / 5;
      const y = Math.round(yPrice(val)) + 0.5;
      ctx.strokeStyle = pal.grid;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.fillStyle = pal.axisText;
      ctx.fillText(fmt(val), plotW + 6, y + 4);
    }

    // X Axis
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
        ctx.fillText(lbl, x, H - 8);
      }
    }
    ctx.textAlign = "left";

    // Volume histogram
    if (state.indicators.volume && scale.maxVol > 0) {
      const volBase = topPad + plotH;
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        const vh = (b.volume / scale.maxVol) * volH;
        ctx.fillStyle = b.close >= b.open ? pal.volUp : pal.volDown;
        ctx.fillRect(xAt(i) - bodyW / 2, volBase - vh, bodyW, vh);
      }
    }

    // Candles
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const cx = xAt(i);
      const color = b.close >= b.open ? pal.up : pal.down;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, yPrice(b.high));
      ctx.lineTo(cx, yPrice(b.low));
      ctx.stroke();
      const yO = yPrice(b.open);
      const yC = yPrice(b.close);
      ctx.fillRect(cx - bodyW / 2, Math.min(yO, yC), bodyW, Math.max(1.5, Math.abs(yC - yO)));
    }

    // Indicators
    const drawMA = (arr, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < bars.length; i++) {
        const v = arr[win.start + i];
        if (!Number.isFinite(v)) continue;
        const x = xAt(i);
        const y = yPrice(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    };
    if (state.indicators.ema20) drawMA(calcEMA(allBars, 20), pal.ema20);
    if (state.indicators.ema50) drawMA(calcEMA(allBars, 50), pal.ema50);
    if (state.indicators.sma20) drawMA(calcSMA(allBars, 20), pal.sma20);

    // User drawings
    drawOverlays(ctx, geom, scale, win, pal);

    // Last price line
    const last = bars[bars.length - 1];
    if (state.indicators.lastLine && last) {
      const yl = yPrice(last.close);
      const c = last.close >= last.open ? pal.up : pal.down;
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
      ctx.font = "bold 10.5px Inter, system-ui, sans-serif";
      ctx.fillText(fmt(last.close), plotW + 6, yl + 4);
    }

    // Crosshair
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

  async function fetchLiveBars(sym, interval) {
    const key = cacheKey(sym, interval);
    if (state.liveCache.has(key)) {
      state.loadError = "";
      drawChart();
      return;
    }
    const meta = state.symbolMap.get(sym);
    const params = new URLSearchParams({
      symbol: sym,
      interval,
      type: (meta && meta.type) || "egx_stock",
    });
    if (meta && meta.isin) params.set("isin", meta.isin);

    state.loading = true;
    state.loadError = "";
    drawChart();
    try {
      const res = await fetch(`/api/chart?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const bars = normalizeBars(data);
      if (bars.length) {
        state.liveCache.set(key, bars);
      } else {
        state.loadError = "No chart data available for this symbol and timeframe.";
      }
    } catch (_e) {
      if (!getAllBars().length) {
        state.loadError = "No chart data available for this symbol and timeframe.";
      }
    } finally {
      state.loading = false;
      drawChart();
    }
  }

  function selectSymbol(sym) {
    const clean = String(sym || "").trim().toUpperCase();
    if (!clean) return;
    state.activeSymbol = clean;
    state.endOffset = 0;
    state.hoverIdx = null;
    state.pendingPoint = null;
    try {
      history.replaceState(null, "", `#${encodeURIComponent(clean)}`);
    } catch (_e) {
      // ignore
    }
    renderWatchlist();
    drawChart();
    fetchLiveBars(clean, state.interval);
    closeModals();
    const wl = document.getElementById("watchlistPanel");
    if (wl) wl.classList.remove("mobile-open");
    setMobActive("chart");
  }

  function setIntervalTf(iv) {
    state.interval = iv;
    state.endOffset = 0;
    state.hoverIdx = null;
    state.pendingPoint = null;
    document.querySelectorAll("[data-interval]").forEach((p) => {
      p.classList.toggle("active", p.dataset.interval === iv);
    });
    drawChart();
    fetchLiveBars(state.activeSymbol, iv);
  }

  function getWatchlistItems() {
    const tab = state.wlTab;
    if (tab === "active") {
      return state.quotes.map((q) => {
        const meta = state.symbolMap.get(q.symbol);
        return {
          ticker: q.symbol,
          name: (meta && (meta.name_en || meta.name_ar)) || "EGX",
          price: q.last_close,
          changePct: q.change_pct,
        };
      });
    }
    return state.symbols
      .filter((s) => {
        if (tab === "egx") return s.type === "egx_stock" && (s.yahoo_intraday || s.yahoo_daily);
        if (tab === "global") return s.type !== "egx_stock" && s.type !== "egx_index_candidate";
        return s.type !== "egx_index_candidate";
      })
      .map((s) => {
        const q = state.quoteMap.get(s.ticker);
        return {
          ticker: s.ticker,
          name: s.name_en || s.name_ar || s.type,
          price: q ? q.last_close : null,
          changePct: q ? q.change_pct : null,
        };
      });
  }

  function renderWatchlist() {
    const listEl = document.getElementById("wlList");
    if (!listEl) return;
    const filter = (document.getElementById("wlFilter").value || "").trim().toLowerCase();
    listEl.textContent = "";

    const items = getWatchlistItems().filter((it) => {
      if (!filter) return true;
      return `${it.ticker} ${it.name}`.toLowerCase().includes(filter);
    });

    for (const it of items) {
      const row = document.createElement("div");
      row.className = "wl-row" + (it.ticker === state.activeSymbol ? " active" : "");

      const left = document.createElement("div");
      const symEl = document.createElement("div");
      symEl.className = "wl-sym";
      symEl.textContent = it.ticker;
      const subEl = document.createElement("div");
      subEl.className = "wl-sub";
      subEl.textContent = it.name;
      left.appendChild(symEl);
      left.appendChild(subEl);

      const priceEl = document.createElement("div");
      priceEl.className = "wl-price";
      priceEl.textContent = it.price !== null ? fmt(it.price) : "—";

      const chg = it.changePct !== null ? Number(it.changePct) : NaN;
      const chgEl = document.createElement("div");
      chgEl.className = "wl-chg " + (chg > 0 ? "up" : chg < 0 ? "down" : "flat");
      chgEl.textContent = Number.isFinite(chg) ? fmtPct(chg) : "—";

      row.appendChild(left);
      row.appendChild(priceEl);
      row.appendChild(chgEl);
      row.addEventListener("click", () => selectSymbol(it.ticker));
      listEl.appendChild(row);
    }
  }

  function renderSearchResults() {
    const out = document.getElementById("searchResults");
    if (!out) return;
    const q = (document.getElementById("symbolSearchInput").value || "").trim().toLowerCase();
    out.textContent = "";

    const matches = state.symbols.filter((s) => {
      if (s.type === "egx_index_candidate") return false;
      if (state.marketFilter === "egx_stock" && s.type !== "egx_stock") return false;
      if (state.marketFilter === "intraday" && !s.yahoo_intraday) return false;
      if (state.marketFilter === "global" && s.type === "egx_stock") return false;
      if (!q) return true;
      return `${s.ticker} ${s.name_en} ${s.name_ar} ${s.isin}`.toLowerCase().includes(q);
    });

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
      badge.textContent = s.type === "egx_stock" ? (s.yahoo_intraday ? "15m" : s.yahoo_daily ? "1D" : "EGX") : s.type.replace(/_/g, " ");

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

  function canvasPointToData(clientX, clientY) {
    const canvas = document.getElementById("chartCanvas");
    const rect = canvas.getBoundingClientRect();
    const geom = getChartGeometry(rect.width, rect.height);
    const allBars = getAllBars();
    const win = getWindowInfo(allBars);
    if (!win.bars.length) return null;
    const scale = computeScale(win.bars);
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || x > geom.plotW || y < geom.topPad || y > geom.topPad + geom.priceH) return null;
    const relIdx = Math.min(win.bars.length - 1, Math.max(0, Math.floor((x / geom.plotW) * win.bars.length)));
    const price = scale.hi - ((y - geom.topPad) / geom.priceH) * (scale.hi - scale.lo);
    return { absIdx: win.start + relIdx, relIdx, price };
  }

  function bindEvents() {
    document.getElementById("themeToggle").addEventListener("click", () => {
      applyTheme(getTheme() === "dark" ? "light" : "dark");
    });

    document.getElementById("searchBtn").addEventListener("click", () => openModal("searchModal"));
    document.getElementById("indicatorsBtn").addEventListener("click", () => openModal("indicatorsModal"));

    document.getElementById("watchlistBtn").addEventListener("click", () => {
      document.getElementById("watchlistPanel").classList.toggle("is-hidden");
      requestAnimationFrame(drawChart);
    });

    document.getElementById("wlCloseBtn").addEventListener("click", () => {
      const panel = document.getElementById("watchlistPanel");
      if (window.innerWidth <= 900) {
        panel.classList.remove("mobile-open");
        setMobActive("chart");
      } else {
        panel.classList.add("is-hidden");
      }
      requestAnimationFrame(drawChart);
    });

    document.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", closeModals));
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) closeModals();
      });
    });

    document.querySelectorAll("[data-interval]").forEach((pill) => {
      pill.addEventListener("click", () => setIntervalTf(pill.dataset.interval));
    });

    document.getElementById("zoomInBtn").addEventListener("click", () => {
      state.visibleCount = Math.max(20, Math.round(state.visibleCount * 0.75));
      drawChart();
    });
    document.getElementById("zoomOutBtn").addEventListener("click", () => {
      state.visibleCount = Math.min(400, Math.round(state.visibleCount * 1.35));
      drawChart();
    });

    document.querySelectorAll(".rail-btn[data-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".rail-btn[data-tool]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.activeTool = btn.dataset.tool;
        state.pendingPoint = null;
      });
    });

    document.getElementById("clearDrawBtn").addEventListener("click", () => {
      delete state.drawings[state.activeSymbol];
      state.pendingPoint = null;
      saveDrawings();
      drawChart();
    });

    document.getElementById("resetChartBtn").addEventListener("click", () => {
      state.visibleCount = 90;
      state.endOffset = 0;
      state.hoverIdx = null;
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

    document.querySelectorAll("#wlTabs [data-wl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#wlTabs [data-wl]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.wlTab = btn.dataset.wl;
        renderWatchlist();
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

    // Mouse draw / pan / hover
    canvas.addEventListener("mousedown", (e) => {
      if (state.activeTool === "cross") {
        state.isPanning = true;
        state.panStartX = e.clientX;
        state.panStartOffset = state.endOffset;
        return;
      }
      const pt = canvasPointToData(e.clientX, e.clientY);
      if (!pt) return;
      const list = state.drawings[state.activeSymbol] || [];
      if (state.activeTool === "hline") {
        list.push({ type: "hline", price: pt.price });
        state.drawings[state.activeSymbol] = list;
        saveDrawings();
        drawChart();
      } else if (!state.pendingPoint) {
        state.pendingPoint = pt;
      } else {
        list.push({
          type: state.activeTool,
          i1: state.pendingPoint.absIdx,
          p1: state.pendingPoint.price,
          i2: pt.absIdx,
          p2: pt.price,
        });
        state.drawings[state.activeSymbol] = list;
        state.pendingPoint = null;
        saveDrawings();
        drawChart();
      }
    });

    window.addEventListener("mousemove", (e) => {
      if (state.isPanning) {
        const rect = canvas.getBoundingClientRect();
        const geom = getChartGeometry(rect.width, rect.height);
        const barPx = geom.plotW / Math.max(1, state.visibleCount);
        const deltaBars = Math.round((e.clientX - state.panStartX) / Math.max(2, barPx));
        state.endOffset = state.panStartOffset + deltaBars;
        drawChart();
        return;
      }
      const pt = canvasPointToData(e.clientX, e.clientY);
      state.hoverIdx = pt ? pt.relIdx : null;
      drawChart();
    });

    window.addEventListener("mouseup", () => {
      state.isPanning = false;
    });

    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.15 : 0.87;
      state.visibleCount = Math.min(400, Math.max(20, Math.round(state.visibleCount * factor)));
      drawChart();
    }, { passive: false });

    // Touch pan
    canvas.addEventListener("touchstart", (e) => {
      if (e.touches.length === 1) {
        state.isPanning = true;
        state.panStartX = e.touches[0].clientX;
        state.panStartOffset = state.endOffset;
      }
    }, { passive: true });
    canvas.addEventListener("touchmove", (e) => {
      if (!state.isPanning || e.touches.length !== 1) return;
      const rect = canvas.getBoundingClientRect();
      const geom = getChartGeometry(rect.width, rect.height);
      const barPx = geom.plotW / Math.max(1, state.visibleCount);
      const deltaBars = Math.round((e.touches[0].clientX - state.panStartX) / Math.max(2, barPx));
      state.endOffset = state.panStartOffset + deltaBars;
      drawChart();
    }, { passive: true });
    canvas.addEventListener("touchend", () => {
      state.isPanning = false;
    });

    window.addEventListener("resize", drawChart);
    if (typeof ResizeObserver === "function") {
      const host = document.getElementById("chartHost");
      if (host) new ResizeObserver(() => requestAnimationFrame(drawChart)).observe(host);
    }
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
        state.staticCharts = sigData.charts && typeof sigData.charts === "object" ? sigData.charts : {};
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
      // handled gracefully by live fetch
    }

    renderWatchlist();
    drawChart();
    fetchLiveBars(state.activeSymbol, state.interval);
  }

  boot();
})();
