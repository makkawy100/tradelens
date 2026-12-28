(function () {
  "use strict";

  const THEME_KEY = "portfolio_theme";
  const DRAWINGS_KEY = "tradelens_chart_drawings_v1";
  const CAIRO_TZ = "Africa/Cairo";

  const state = {
    quotes: [],
    quoteMap: new Map(),
    staticCharts: {},
    liveCache: new Map(),
    symbols: [],
    symbolMap: new Map(),
    activeSymbol: "COMI",
    interval: "1d",
    chartStyle: "candles", // candles | line | area
    visibleCount: 110,
    endOffset: 0,
    hoverIdx: null,
    hoverPoint: null,
    loading: true,
    loadError: "",
    marketFilter: "all",
    wlTab: "active",
    activeTool: "cross",
    magnet: false,
    hideDrawings: false,
    logScale: false,
    pendingPoint: null,
    isPanning: false,
    panStartX: 0,
    panStartOffset: 0,
    drawings: {},
    indicators: {
      ema20: true,
      ema50: true,
      sma20: false,
      bb20: false,
      rsi14: true,
      volume: true,
      lastLine: true,
    },
  };

  try {
    const saved = JSON.parse(localStorage.getItem(DRAWINGS_KEY) || "{}");
    if (saved && typeof saved === "object") state.drawings = saved;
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
        grid: "rgba(42, 46, 57, 0.08)",
        axisText: "#6a6d78",
        up: "#089981",
        down: "#f23645",
        volUp: "rgba(8, 153, 129, 0.35)",
        volDown: "rgba(242, 54, 69, 0.35)",
        accent: "#2962ff",
        accentSoft: "rgba(41, 98, 255, 0.14)",
        ema20: "#2962ff",
        ema50: "#f7a600",
        sma20: "#089981",
        bb: "rgba(41, 98, 255, 0.45)",
        bbFill: "rgba(41, 98, 255, 0.06)",
        draw: "#2962ff",
        drawSoft: "rgba(41, 98, 255, 0.12)",
        cross: "rgba(19, 23, 34, 0.38)",
        chipText: "#ffffff",
      };
    }
    return {
      bg: "#131722",
      grid: "rgba(42, 46, 57, 0.6)",
      axisText: "#787b86",
      up: "#089981",
      down: "#f23645",
      volUp: "rgba(8, 153, 129, 0.4)",
      volDown: "rgba(242, 54, 69, 0.4)",
      accent: "#2962ff",
      accentSoft: "rgba(41, 98, 255, 0.18)",
      ema20: "#2962ff",
      ema50: "#f7a600",
      sma20: "#089981",
      bb: "rgba(41, 98, 255, 0.5)",
      bbFill: "rgba(41, 98, 255, 0.07)",
      draw: "#2962ff",
      drawSoft: "rgba(41, 98, 255, 0.16)",
      cross: "rgba(209, 212, 220, 0.38)",
      chipText: "#ffffff",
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
    const out = new Array(bars.length).fill(null);
    if (!bars.length) return out;
    const k = 2 / (period + 1);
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

  function calcBollinger(bars, period = 20, mult = 2) {
    const mid = calcSMA(bars, period);
    const upper = new Array(bars.length).fill(null);
    const lower = new Array(bars.length).fill(null);
    for (let i = period - 1; i < bars.length; i++) {
      let sumSq = 0;
      const m = mid[i];
      for (let j = i - period + 1; j <= i; j++) {
        const diff = bars[j].close - m;
        sumSq += diff * diff;
      }
      const std = Math.sqrt(sumSq / period);
      upper[i] = m + mult * std;
      lower[i] = m - mult * std;
    }
    return { upper, mid, lower };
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
      const rawHigh = Number(b.high ?? b.h);
      const rawLow = Number(b.low ?? b.l);
      const close = Number(b.close ?? b.c);
      const volume = Number(b.volume ?? b.v ?? 0);
      if (![open, rawHigh, rawLow, close].every(Number.isFinite) || close <= 0) continue;
      // Guarantee valid OHLC envelope (prevents impossible Yahoo candles like O > H)
      const high = Math.max(open, rawHigh, rawLow, close);
      const low = Math.min(open, rawHigh, rawLow, close);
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

  function getEgxMarketStatus() {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: CAIRO_TZ,
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).formatToParts(new Date());
      const get = (t) => (parts.find((p) => p.type === t) || {}).value || "00";
      const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      const dow = dayMap[get("weekday")];
      const h = Number(get("hour")) % 24;
      const m = Number(get("minute"));
      const s = Number(get("second"));
      const mins = h * 60 + m;
      const isOpen = dow >= 0 && dow <= 4 && mins >= 600 && mins < 870;
      const clock = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")} (UTC+2)`;
      return { isOpen, clock };
    } catch (_e) {
      return { isOpen: false, clock: "" };
    }
  }

  function updateClock() {
    const st = getEgxMarketStatus();
    const clk = document.getElementById("cairoClock");
    if (clk && st.clock) clk.textContent = st.clock;
    const badge = document.getElementById("lgMarketStatus");
    if (badge) {
      badge.textContent = st.isOpen ? "Open" : "Closed";
      badge.className = "tv-lg-status" + (st.isOpen ? " open" : "");
    }
  }

  function isIntradayInterval(iv) {
    return iv === "1m" || iv === "5m" || iv === "15m" || iv === "30m" || iv === "60m" || iv === "4h";
  }

  function intervalLabel(iv) {
    const map = {
      "1m": "1m",
      "5m": "5m",
      "15m": "15m",
      "30m": "30m",
      "60m": "1h",
      "4h": "4h",
      "1d": "1D",
      "1wk": "1W",
      "1mo": "1M",
    };
    return map[iv] || "1D";
  }

  function cacheKey(sym, iv) {
    return `${sym}|${iv}`;
  }

  function getAllBars() {
    const key = cacheKey(state.activeSymbol, state.interval);
    const live = state.liveCache.get(key);
    if (live && live.length) return live;
    if (state.interval === "1d" && !state.loading) {
      const staticBars = normalizeBars(state.staticCharts[state.activeSymbol]);
      if (staticBars.length && !isFrozenSeries(staticBars)) return staticBars;
    }
    return [];
  }

  function syncQuoteFromBars(sym, bars, interval) {
    if (!bars || !bars.length || interval !== "1d") return;
    const last = bars[bars.length - 1];
    const prev = bars.length >= 2 ? bars[bars.length - 2].close : last.open;
    const chgPct = prev > 0 ? ((last.close - prev) / prev) * 100 : 0;
    const existing = state.quoteMap.get(sym);
    const updated = {
      ...(existing || { symbol: sym }),
      symbol: sym,
      last_close: last.close,
      change_pct: chgPct,
    };
    state.quoteMap.set(sym, updated);
    const idx = state.quotes.findIndex((q) => q.symbol === sym);
    if (idx >= 0) state.quotes[idx] = updated;
    renderWatchlist();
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
    const bottomPad = 24;
    const topPad = 12;
    const plotW = Math.max(20, W - rightPad);
    const plotH = Math.max(40, H - topPad - bottomPad);
    const rsiH = state.indicators.rsi14 && plotH >= 200 ? Math.max(58, Math.round(plotH * 0.19)) : 0;
    const rsiGap = rsiH ? 10 : 0;
    const mainH = plotH - rsiH - rsiGap;
    const volH = state.indicators.volume ? mainH * 0.2 : 0;
    const priceH = Math.max(30, mainH - (volH ? volH + 8 : 0));
    const rsiTop = rsiH ? topPad + mainH + rsiGap : 0;
    return { rightPad, bottomPad, topPad, plotW, plotH, mainH, volH, priceH, rsiH, rsiTop };
  }

  function transformVal(v) {
    return state.logScale && v > 0 ? Math.log(v) : v;
  }

  function invertVal(t) {
    return state.logScale ? Math.exp(t) : t;
  }

  function computeScale(bars) {
    let hi = -Infinity;
    let lo = Infinity;
    let maxVol = 0;
    for (const b of bars) {
      const h = transformVal(b.high);
      const l = transformVal(b.low);
      if (h > hi) hi = h;
      if (l < lo) lo = l;
      if (b.volume > maxVol) maxVol = b.volume;
    }
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) return { hi: 1, lo: 0, maxVol: 0 };
    if (hi === lo) {
      hi += 1;
      lo -= 1;
    }
    const pad = (hi - lo) * 0.08;
    return { hi: hi + pad, lo: lo - pad, maxVol };
  }

  function formatAxisLabel(rawTime) {
    if (rawTime === null || rawTime === undefined || rawTime === "") return "";
    const num = Number(rawTime);
    if (Number.isFinite(num) && num > 1e8) {
      const d = new Date(num > 1e11 ? num : num * 1000);
      if (isIntradayInterval(state.interval)) {
        return d.toLocaleString("en-US", {
          timeZone: CAIRO_TZ,
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
      }
      if (state.interval === "1mo") {
        return d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
      }
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    const m = String(rawTime).match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[2]}/${m[3]}`;
    return String(rawTime).slice(0, 10);
  }

  function formatFullBarTime(rawTime) {
    if (rawTime === null || rawTime === undefined || rawTime === "") return "—";
    const num = Number(rawTime);
    if (Number.isFinite(num) && num > 1e8) {
      const d = new Date(num > 1e11 ? num : num * 1000);
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: CAIRO_TZ,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(d);
      const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
      const dateStr = `${get("year")}-${get("month")}-${get("day")}`;
      if (isIntradayInterval(state.interval)) {
        return `${dateStr} ${get("hour")}:${get("minute")} Cairo`;
      }
      return `${dateStr} Cairo`;
    }
    return String(rawTime).slice(0, 16);
  }

  function updateLegendAndDetails(allBars, win) {
    const sym = state.activeSymbol;
    const meta = state.symbolMap.get(sym);
    const quote = state.quoteMap.get(sym);
    const bars = win.bars;
    const companyName = (meta && (meta.name_en || meta.name_ar)) || sym;
    const exch = meta && meta.type === "egx_stock" ? "EGX" : meta && meta.type ? meta.type.replace(/_/g, " ").toUpperCase() : "MKT";

    document.getElementById("tbTicker").textContent = sym;
    document.getElementById("tbName").textContent = companyName;
    document.getElementById("lgName").textContent = sym;
    document.getElementById("lgMeta").textContent = `${intervalLabel(state.interval)} · ${exch}`;

    const detSym = document.getElementById("detSym");
    const detName = document.getElementById("detName");
    const detExch = document.getElementById("detExch");
    const detPrice = document.getElementById("detPrice");
    const detCcy = document.getElementById("detCcy");
    const detChg = document.getElementById("detChg");
    const detHL = document.getElementById("detHL");
    const detHLLabel = document.getElementById("detHLLabel");
    const detUpdated = document.getElementById("detUpdated");
    const detVol = document.getElementById("detVol");
    const detRsi = document.getElementById("detRsi");
    const detIsin = document.getElementById("detIsin");

    if (detSym) detSym.textContent = sym;
    if (detName) detName.textContent = companyName;
    if (detExch) detExch.textContent = exch;
    if (detCcy) detCcy.textContent = meta && meta.type === "egx_stock" ? "EGP" : "USD";
    if (detIsin) detIsin.textContent = (meta && meta.isin) || "—";
    if (detHLLabel) {
      detHLLabel.textContent = isIntradayInterval(state.interval)
        ? "Bar H / L"
        : state.interval === "1wk"
          ? "Week H / L"
          : state.interval === "1mo"
            ? "Month H / L"
            : "Day H / L";
    }

    const ohlcEl = document.getElementById("lgOhlc");
    const indsEl = document.getElementById("lgInds");
    if (!bars.length) {
      ohlcEl.textContent = "O — H — L — C —";
      ohlcEl.className = "tv-lg-ohlc";
      indsEl.textContent = "";
      if (detPrice) detPrice.textContent = quote ? fmt(quote.last_close) : "—";
      if (detChg) {
        const chgQ = quote ? Number(quote.change_pct) : NaN;
        detChg.textContent = Number.isFinite(chgQ) ? fmtPct(chgQ) : "—";
        detChg.className = "tv-det-chg " + (chgQ > 0 ? "up" : chgQ < 0 ? "down" : "");
      }
      if (detUpdated) detUpdated.textContent = state.loading ? "Loading..." : "Updated —";
      return;
    }

    const relIdx = state.hoverIdx !== null && state.hoverIdx >= 0 && state.hoverIdx < bars.length ? state.hoverIdx : bars.length - 1;
    const absIdx = win.start + relIdx;
    const b = bars[relIdx];
    const prevBar = absIdx > 0 ? allBars[absIdx - 1] : null;
    const diff = prevBar ? b.close - prevBar.close : b.close - b.open;
    const pct = prevBar && prevBar.close > 0 ? (diff / prevBar.close) * 100 : (b.open > 0 ? ((b.close - b.open) / b.open) * 100 : 0);
    const dirCls = diff >= 0 ? "up" : "down";

    ohlcEl.textContent = `O${fmt(b.open)} H${fmt(b.high)} L${fmt(b.low)} C${fmt(b.close)} ${diff >= 0 ? "+" : ""}${fmt(diff)} (${fmtPct(pct)})`;
    ohlcEl.className = `tv-lg-ohlc ${dirCls}`;

    const rsiAll = calcRSI(allBars, 14);
    const parts = [];
    if (state.indicators.volume) parts.push(`Vol ${fmtVol(b.volume)}`);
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
      const v = rsiAll[absIdx];
      if (Number.isFinite(v)) parts.push(`RSI ${fmt(v, 1)}`);
    }
    indsEl.textContent = parts.join(" · ");

    const lastBar = allBars[allBars.length - 1];
    const lastPrev = allBars.length >= 2 ? allBars[allBars.length - 2].close : lastBar.open;
    const lastPct = lastPrev > 0 ? ((lastBar.close - lastPrev) / lastPrev) * 100 : 0;
    if (detPrice) detPrice.textContent = fmt(lastBar.close);
    if (detChg) {
      detChg.textContent = fmtPct(lastPct);
      detChg.className = "tv-det-chg " + (lastPct >= 0 ? "up" : "down");
    }
    if (detHL) detHL.textContent = `${fmt(lastBar.high)} / ${fmt(lastBar.low)}`;
    if (detVol) detVol.textContent = fmtVol(lastBar.volume);
    const lastRsi = rsiAll[allBars.length - 1];
    if (detRsi) detRsi.textContent = Number.isFinite(lastRsi) ? fmt(lastRsi, 1) : "—";
    if (detUpdated) detUpdated.textContent = `Updated ${formatFullBarTime(lastBar.time)}`;
  }

  function getSymbolDrawings() {
    return Array.isArray(state.drawings[state.activeSymbol]) ? state.drawings[state.activeSymbol] : [];
  }

  function drawOverlays(ctx, geom, scale, win, pal) {
    if (state.hideDrawings) return;
    const saved = getSymbolDrawings();
    const hasPreview =
      state.pendingPoint &&
      state.hoverPoint &&
      (state.activeTool === "trend" || state.activeTool === "rect" || state.activeTool === "fib");
    const list = hasPreview
      ? [
          ...saved,
          {
            type: state.activeTool,
            i1: state.pendingPoint.absIdx,
            p1: state.pendingPoint.price,
            i2: state.hoverPoint.absIdx,
            p2: state.hoverPoint.price,
            preview: true,
          },
        ]
      : saved;
    if (!list.length && !(state.pendingPoint && !hasPreview)) return;
    const { topPad, plotW, priceH, rightPad } = geom;
    const step = plotW / Math.max(1, win.bars.length);
    const xOfAbs = (absIdx) => (absIdx - win.start + 0.5) * step;
    const yOfPrice = (p) => topPad + ((scale.hi - transformVal(p)) / (scale.hi - scale.lo)) * priceH;

    for (const d of list) {
      if (d.preview) {
        ctx.save();
        ctx.globalAlpha = 0.85;
      }
      if (d.type === "hline") {
        const y = yOfPrice(d.price);
        if (y < topPad - 10 || y > topPad + priceH + 10) {
          if (d.preview) ctx.restore();
          continue;
        }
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
        if (d.preview) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        if (d.preview) ctx.setLineDash([]);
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
        if (d.preview) ctx.setLineDash([4, 3]);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);
        if (d.preview) ctx.setLineDash([]);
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
        if (d.preview) ctx.setLineDash([4, 3]);
        for (const lv of levels) {
          const price = d.p1 + diff * lv;
          const y = yOfPrice(price);
          ctx.strokeStyle = lv === 0.5 || lv === 0.618 ? pal.ema50 : pal.draw;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.max(0, minX), y);
          ctx.lineTo(Math.min(plotW, maxX), y);
          ctx.stroke();
          ctx.fillStyle = lv === 0.5 || lv === 0.618 ? pal.ema50 : pal.draw;
          ctx.fillText(`${(lv * 100).toFixed(1)}% (${fmt(price)})`, Math.max(4, minX + 4), y - 3);
        }
        if (d.preview) ctx.setLineDash([]);
      }
      if (d.preview) ctx.restore();
    }

    if (state.pendingPoint && !hasPreview) {
      const px = xOfAbs(state.pendingPoint.absIdx);
      const py = yOfPrice(state.pendingPoint.price);
      ctx.fillStyle = pal.draw;
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fill();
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
    updateLegendAndDetails(allBars, win);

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
    const { topPad, plotW, plotH, mainH, volH, priceH, rightPad, rsiH, rsiTop } = geom;
    const scale = computeScale(bars);
    const yPrice = (v) => topPad + ((scale.hi - transformVal(v)) / (scale.hi - scale.lo)) * priceH;
    const step = plotW / bars.length;
    const bodyW = Math.max(2, Math.min(14, step * 0.65));
    const xAt = (i) => i * step + step * 0.5;

    // Dotted grid + price scale
    ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.lineWidth = 1;
    for (let r = 0; r <= 6; r++) {
      const tVal = scale.lo + ((scale.hi - scale.lo) * r) / 6;
      const val = invertVal(tVal);
      const y = Math.round(topPad + ((scale.hi - tVal) / (scale.hi - scale.lo)) * priceH) + 0.5;
      ctx.strokeStyle = pal.grid;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.fillStyle = pal.axisText;
      ctx.fillText(fmt(val), plotW + 6, y + 4);
    }

    // Time axis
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
        ctx.fillText(lbl, x, H - 7);
      }
    }
    ctx.textAlign = "left";

    // Right price-scale border
    ctx.strokeStyle = pal.grid;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, H);
    ctx.stroke();

    // Volume pane
    if (state.indicators.volume && scale.maxVol > 0) {
      const volBase = topPad + mainH;
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        const vh = (b.volume / scale.maxVol) * volH;
        ctx.fillStyle = b.close >= b.open ? pal.volUp : pal.volDown;
        ctx.fillRect(xAt(i) - bodyW / 2, volBase - vh, bodyW, vh);
      }
    }

    // Bollinger Bands overlay
    if (state.indicators.bb20) {
      const bb = calcBollinger(allBars, 20, 2);
      ctx.fillStyle = pal.bbFill;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < bars.length; i++) {
        const u = bb.upper[win.start + i];
        if (!Number.isFinite(u)) continue;
        if (!started) { ctx.moveTo(xAt(i), yPrice(u)); started = true; }
        else ctx.lineTo(xAt(i), yPrice(u));
      }
      for (let i = bars.length - 1; i >= 0; i--) {
        const l = bb.lower[win.start + i];
        if (!Number.isFinite(l)) continue;
        ctx.lineTo(xAt(i), yPrice(l));
      }
      if (started) { ctx.closePath(); ctx.fill(); }
      const drawBand = (arr) => {
        ctx.strokeStyle = pal.bb;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        let st = false;
        for (let i = 0; i < bars.length; i++) {
          const v = arr[win.start + i];
          if (!Number.isFinite(v)) continue;
          if (!st) { ctx.moveTo(xAt(i), yPrice(v)); st = true; }
          else ctx.lineTo(xAt(i), yPrice(v));
        }
        ctx.stroke();
      };
      drawBand(bb.upper);
      drawBand(bb.lower);
    }

    // Series style (Candles / Line / Area)
    if (state.chartStyle === "candles") {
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
    } else {
      ctx.beginPath();
      for (let i = 0; i < bars.length; i++) {
        const x = xAt(i);
        const y = yPrice(bars[i].close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (state.chartStyle === "area") {
        ctx.lineTo(xAt(bars.length - 1), topPad + priceH);
        ctx.lineTo(xAt(0), topPad + priceH);
        ctx.closePath();
        ctx.fillStyle = pal.accentSoft;
        ctx.fill();
      }
    }

    // Moving averages
    const drawMA = (arr, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < bars.length; i++) {
        const v = arr[win.start + i];
        if (!Number.isFinite(v)) continue;
        const x = xAt(i);
        const y = yPrice(v);
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    if (state.indicators.ema20) drawMA(calcEMA(allBars, 20), pal.ema20);
    if (state.indicators.ema50) drawMA(calcEMA(allBars, 50), pal.ema50);
    if (state.indicators.sma20) drawMA(calcSMA(allBars, 20), pal.sma20);

    // Drawings
    drawOverlays(ctx, geom, scale, win, pal);

    // Dashed last-price line + label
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
      ctx.fillRect(plotW + 1, yl - 10, rightPad - 2, 20);
      ctx.fillStyle = pal.chipText;
      ctx.font = "bold 10.5px Inter, system-ui, sans-serif";
      ctx.fillText(fmt(last.close), plotW + 6, yl + 4);
    }

    // RSI (14) sub-pane
    if (rsiH > 0) {
      const rsiArr = calcRSI(allBars, 14);
      const yRsi = (v) => rsiTop + ((100 - v) / 100) * rsiH;

      // Separator line
      ctx.strokeStyle = pal.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, rsiTop - 5.5);
      ctx.lineTo(plotW, rsiTop - 5.5);
      ctx.stroke();

      // 30-70 shaded band
      ctx.fillStyle = "rgba(126, 87, 194, 0.08)";
      ctx.fillRect(0, yRsi(70), plotW, yRsi(30) - yRsi(70));

      // 70 / 50 / 30 guide lines
      ctx.font = "10px Inter, system-ui, sans-serif";
      ctx.setLineDash([3, 3]);
      for (const lv of [70, 50, 30]) {
        const y = Math.round(yRsi(lv)) + 0.5;
        ctx.strokeStyle = lv === 50 ? pal.grid : "rgba(126, 87, 194, 0.35)";
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.fillStyle = pal.axisText;
        ctx.fillText(String(lv), plotW + 6, y + 3);
      }
      ctx.setLineDash([]);

      // RSI curve
      ctx.strokeStyle = "#7e57c2";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < bars.length; i++) {
        const v = rsiArr[win.start + i];
        if (!Number.isFinite(v)) continue;
        const x = xAt(i);
        const y = yRsi(Math.max(0, Math.min(100, v)));
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Label & right-axis value pill
      const dispIdx = state.hoverIdx !== null && state.hoverIdx >= 0 && state.hoverIdx < bars.length ? win.start + state.hoverIdx : allBars.length - 1;
      const dispRsi = rsiArr[dispIdx];
      ctx.font = "bold 10.5px Inter, system-ui, sans-serif";
      ctx.fillStyle = "#7e57c2";
      ctx.fillText(`RSI (14) ${Number.isFinite(dispRsi) ? fmt(dispRsi, 1) : "—"}`, 8, rsiTop + 12);
      if (Number.isFinite(dispRsi)) {
        const yp = Math.max(rsiTop + 8, Math.min(rsiTop + rsiH - 8, yRsi(dispRsi)));
        ctx.fillStyle = "#7e57c2";
        ctx.fillRect(plotW + 1, yp - 8, rightPad - 2, 16);
        ctx.fillStyle = pal.chipText;
        ctx.fillText(fmt(dispRsi, 1), plotW + 6, yp + 3.5);
      }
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
      const cached = state.liveCache.get(key);
      syncQuoteFromBars(sym, cached, interval);
      state.loadError = "";
      drawChart();
      return;
    }
    const meta = state.symbolMap.get(sym);
    const params = new URLSearchParams({
      symbol: sym,
      interval,
      type: (meta && meta.type) || "egx_stock",
      v: "16",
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
        syncQuoteFromBars(sym, bars, interval);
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

  function applyRange(rangeKey) {
    document.querySelectorAll("[data-range]").forEach((b) => {
      b.classList.toggle("active", b.dataset.range === rangeKey);
    });
    const map = {
      "1d": { iv: "5m", count: 60 },
      "5d": { iv: "15m", count: 90 },
      "1m": { iv: "60m", count: 110 },
      "3m": { iv: "4h", count: 120 },
      "6m": { iv: "1d", count: 125 },
      ytd: { iv: "1d", count: 200 },
      "1y": { iv: "1d", count: 250 },
      all: { iv: "1mo", count: 180 },
    };
    const cfg = map[rangeKey] || map["6m"];
    state.visibleCount = cfg.count;
    if (cfg.iv !== state.interval) {
      setIntervalTf(cfg.iv);
    } else {
      state.endOffset = 0;
      drawChart();
    }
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
      row.className = "tv-wl-row" + (it.ticker === state.activeSymbol ? " active" : "");

      const left = document.createElement("div");
      const symEl = document.createElement("div");
      symEl.className = "tv-wl-sym";
      symEl.textContent = it.ticker;
      const subEl = document.createElement("div");
      subEl.className = "tv-wl-sub";
      subEl.textContent = it.name;
      left.appendChild(symEl);
      left.appendChild(subEl);

      const priceEl = document.createElement("div");
      priceEl.className = "tv-wl-last";
      priceEl.textContent = it.price !== null ? fmt(it.price) : "—";

      const chg = it.changePct !== null ? Number(it.changePct) : NaN;
      const chgEl = document.createElement("div");
      chgEl.className = "tv-wl-chg " + (chg > 0 ? "up" : chg < 0 ? "down" : "flat");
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
      row.className = "tv-sr-row";
      const main = document.createElement("div");
      main.className = "tv-sr-main";
      const t = document.createElement("div");
      t.className = "tv-sr-sym";
      t.textContent = s.ticker;
      const n = document.createElement("div");
      n.className = "tv-sr-name";
      n.textContent = s.name_en || s.name_ar || "";
      main.appendChild(t);
      main.appendChild(n);

      const badge = document.createElement("div");
      badge.className = "tv-sr-badge";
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
    document.querySelectorAll(".tv-modal-bg").forEach((m) => {
      m.hidden = true;
    });
  }

  function setMobActive(key) {
    document.querySelectorAll(".tv-mob-btn").forEach((b) => {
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
    let price = invertVal(scale.hi - ((y - geom.topPad) / geom.priceH) * (scale.hi - scale.lo));
    if (state.magnet) {
      const b = win.bars[relIdx];
      const candidates = [b.open, b.high, b.low, b.close];
      let best = candidates[0];
      for (const c of candidates) {
        if (Math.abs(c - price) < Math.abs(best - price)) best = c;
      }
      price = best;
    }
    return { absIdx: win.start + relIdx, relIdx, price };
  }

  function bindEvents() {
    document.getElementById("themeToggle").addEventListener("click", () => {
      applyTheme(getTheme() === "dark" ? "light" : "dark");
    });

    document.getElementById("fullscreenBtn").addEventListener("click", () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    document.getElementById("searchBtn").addEventListener("click", () => openModal("searchModal"));
    document.getElementById("rrSearchBtn").addEventListener("click", () => openModal("searchModal"));
    document.getElementById("indicatorsBtn").addEventListener("click", () => openModal("indicatorsModal"));
    document.getElementById("rrIndBtn").addEventListener("click", () => openModal("indicatorsModal"));

    document.getElementById("watchlistBtn").addEventListener("click", (e) => {
      const hidden = document.getElementById("watchlistPanel").classList.toggle("is-hidden");
      e.currentTarget.classList.toggle("active", !hidden);
      requestAnimationFrame(drawChart);
    });

    document.getElementById("wlCloseBtn").addEventListener("click", () => {
      const panel = document.getElementById("watchlistPanel");
      if (window.innerWidth <= 900) {
        panel.classList.remove("mobile-open");
        setMobActive("chart");
      } else {
        panel.classList.add("is-hidden");
        document.getElementById("watchlistBtn").classList.remove("active");
      }
      requestAnimationFrame(drawChart);
    });

    document.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", closeModals));
    document.querySelectorAll(".tv-modal-bg").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) closeModals();
      });
    });

    document.querySelectorAll("[data-interval]").forEach((btn) => {
      btn.addEventListener("click", () => setIntervalTf(btn.dataset.interval));
    });

    document.querySelectorAll("[data-style]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chartStyle = btn.dataset.style;
        document.querySelectorAll("[data-style]").forEach((b) => b.classList.toggle("active", b === btn));
        drawChart();
      });
    });

    document.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", () => applyRange(btn.dataset.range));
    });

    document.getElementById("logScaleBtn").addEventListener("click", (e) => {
      state.logScale = !state.logScale;
      e.currentTarget.classList.toggle("active", state.logScale);
      drawChart();
    });

    document.getElementById("autoScaleBtn").addEventListener("click", () => {
      state.endOffset = 0;
      drawChart();
    });

    document.getElementById("zoomInBtn").addEventListener("click", () => {
      state.visibleCount = Math.max(20, Math.round(state.visibleCount * 0.75));
      drawChart();
    });
    document.getElementById("zoomOutBtn").addEventListener("click", () => {
      state.visibleCount = Math.min(400, Math.round(state.visibleCount * 1.35));
      drawChart();
    });

    document.querySelectorAll(".tv-rail-btn[data-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tv-rail-btn[data-tool]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.activeTool = btn.dataset.tool;
        state.pendingPoint = null;
      });
    });

    document.getElementById("magnetBtn").addEventListener("click", (e) => {
      state.magnet = !state.magnet;
      e.currentTarget.classList.toggle("active", state.magnet);
    });

    document.getElementById("hideDrawBtn").addEventListener("click", (e) => {
      state.hideDrawings = !state.hideDrawings;
      e.currentTarget.classList.toggle("active", state.hideDrawings);
      drawChart();
    });

    document.getElementById("clearDrawBtn").addEventListener("click", () => {
      delete state.drawings[state.activeSymbol];
      state.pendingPoint = null;
      saveDrawings();
      drawChart();
    });

    document.getElementById("resetChartBtn").addEventListener("click", () => {
      state.visibleCount = 110;
      state.endOffset = 0;
      state.hoverIdx = null;
      state.logScale = false;
      document.getElementById("logScaleBtn").classList.remove("active");
      drawChart();
    });

    document.querySelectorAll(".tv-ind-row[data-ind]").forEach((row) => {
      row.addEventListener("click", () => {
        const key = row.dataset.ind;
        state.indicators[key] = !state.indicators[key];
        row.querySelector(".tv-switch").classList.toggle("on", state.indicators[key]);
        drawChart();
      });
    });

    document.getElementById("indSearchInput").addEventListener("input", (e) => {
      const q = (e.target.value || "").trim().toLowerCase();
      document.querySelectorAll(".tv-ind-row[data-ind]").forEach((row) => {
        row.style.display = !q || row.textContent.toLowerCase().includes(q) ? "" : "none";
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

    document.querySelectorAll(".tv-mob-btn").forEach((btn) => {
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
        state.hoverPoint = pt;
        drawChart();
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
        state.hoverPoint = null;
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
      state.hoverPoint = state.pendingPoint ? pt : null;
      drawChart();
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.pendingPoint) {
        state.pendingPoint = null;
        state.hoverPoint = null;
        drawChart();
      }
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
    updateClock();
    setInterval(updateClock, 1000);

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
    // Always fetch live /api/chart first so stale snapshot candles never flash
    await fetchLiveBars(state.activeSymbol, state.interval);
  }

  boot();
})();
