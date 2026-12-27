    const tools = [["✛", "on"], ["↗"], ["─"], ["Fib", "sm"], ["▭"], ["T"], ["📏"], ["🧲"], ["🔒"], ["👁"], ["🗑"]];
    const rail = document.getElementById("rail");
    tools.forEach((t, i) => {
      const d = document.createElement("div");
      d.className = "b " + (t[1] || "");
      d.textContent = t[0];
      rail.appendChild(d);
      if ([0, 6, 7, 9].includes(i)) {
        const s = document.createElement("div");
        s.className = "sep";
        rail.appendChild(s);
      }
    });

    const range = document.getElementById("pills");
    ["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "5Y", "الكل"].forEach((l, i) => {
      const p = document.createElement("div");
      p.className = "pill" + (i === 3 ? " on" : "");
      p.textContent = l;
      range.appendChild(p);
    });
    document.getElementById("clock").textContent = "القاهرة · EGX";

    const rows = [
      ["EGX", "🇪🇬 البورصة المصرية", [
        ["COMI", "البنك التجاري الدولي", "127.61", "-0.14", "-0.11%", 0, 1],
        ["ORAS", "أوراسكوم كونستراكشون (ISIN 15m)", "738.00", "+8.68", "+1.19%", 1],
        ["SWDY", "السويدي إلكتريك", "68.40", "+1.20", "+1.79%", 1],
        ["HRHO", "المجموعة المالية هيرمس", "24.85", "-0.30", "-1.19%", 0],
        ["ETEL", "المصرية للاتصالات", "38.12", "+0.45", "+1.20%", 1],
        ["TMGH", "طلعت مصطفى", "52.30", "+0.90", "+1.75%", 1],
        ["FWRY", "فوري", "9.84", "-0.06", "-0.61%", 0]
      ]],
      ["US", "🇺🇸 أمريكا", [
        ["AAPL", "Apple Inc.", "232.14", "+2.31", "+1.01%", 1],
        ["NVDA", "NVIDIA Corp.", "131.26", "-1.84", "-1.38%", 0]
      ]],
      ["CRYPTO", "₿ كريبتو", [
        ["BTC-USD", "Bitcoin USD", "97,420", "+1,240", "+1.29%", 1]
      ]]
    ];
    let ph = '<div class="phead"><div class="t">قائمة المراقبة ▾</div><div class="ic" data-open="chart">✕</div></div>'
      + '<div class="cols"><div class="s">الرمز</div><div class="v">آخر</div><div class="v">التغير</div><div class="v">Chg%</div></div><div class="div"></div>';
    rows.forEach((g) => {
      ph += '<div class="sec">' + g[1] + '</div>';
      g[2].forEach((r) => {
        const c = r[5] ? "up" : "dn";
        ph += '<div class="wrow' + (r[6] ? " cur" : "") + '"><div class="lt"><div class="tk">' + r[0] + '</div><div class="nm">' + r[1] + '</div></div>'
          + '<div class="v last">' + r[2] + '</div><div class="v ' + c + '">' + r[3] + '</div><div class="v ' + c + '"><b>' + r[4] + '</b></div></div>';
      });
    });
    ph += '<div class="details"><div class="dn2">COMI · البنك التجاري الدولي - مصر</div>'
      + '<div class="meta">EGX · ISIN EGS60121C018</div>'
      + '<div class="big"><span class="p">127.61 EGP</span><span class="c">-0.14 (-0.11%)</span></div>'
      + '<div class="st">ORAS verified on ISIN EGS95001C011.CA (738.00)</div>'
      + '<div class="acts"><div class="pill">★ في المفضلة</div><a class="pill" href="../signals/" style="text-decoration:none;color:#f4f6fa">EGX Signals</a></div></div>';
    document.getElementById("panel").innerHTML = ph;

    const syms = [
      ["COMI", "البنك التجاري الدولي - مصر", "EGX", 1],
      ["ORAS", "أوراسكوم كونستراكشون (ISIN 15m)", "EGX", 1],
      ["SWDY", "السويدي إلكتريك", "EGX", 1],
      ["HRHO", "المجموعة المالية هيرمس", "EGX", 1],
      ["ETEL", "المصرية للاتصالات", "EGX", 0],
      ["TMGH", "طلعت مصطفى القابضة", "EGX", 0],
      ["FWRY", "فوري لتكنولوجيا البنوك", "EGX", 0],
      ["PHDC", "بالم هيلز للتعمير", "EGX", 0],
      ["AAPL", "Apple Inc.", "US", 0],
      ["BTC-USD", "Bitcoin USD", "CRYPTO", 0]
    ];
    let sh = '<div class="mhead"><h2>بحث عن رمز</h2><div class="ic" data-open="chart">✕</div></div><div class="search">ابحث بالرمز أو الاسم… COMI / ORAS / Apple</div><div class="chips">';
    ["الكل", "مصر", "أمريكا", "كريبتو", "مؤشرات", "عملات"].forEach((c, i) => {
      sh += '<div class="pill' + (i === 0 ? " on" : "") + '">' + c + "</div>";
    });
    sh += '</div><div class="cnt">354 رمز · 309 ISIN · 244 لحظي · 210 يومي</div><div class="mlist">';
    syms.forEach((s) => {
      sh += '<div class="srow"><div class="lt"><div class="tk">' + s[0] + '</div><div class="nm">' + s[1] + '</div></div><div class="mkt">' + s[2] + '</div>' + (s[3] ? '<div class="star">★</div>' : "") + "</div>";
    });
    sh += "</div>";
    document.getElementById("searchModal").innerHTML = sh;

    const inds = [
      ["متوسطات", [["SMA 20 / 50 / 200", 1], ["EMA 9 / 21", 0], ["Bollinger Bands", 0], ["VWAP", 0]]],
      ["مذبذبات", [["RSI 14", 0], ["MACD", 0], ["Stochastic 14,3,3", 0], ["ATR 14", 0]]],
      ["حجم", [["حجم التداول", 1]]]
    ];
    let ih = '<div class="mhead"><h2>ƒx المؤشرات</h2><div class="ic" data-open="chart">✕</div></div><div class="mlist">';
    inds.forEach((g) => {
      ih += '<div class="ghead">' + g[0] + "</div>";
      g[1].forEach((r) => {
        ih += '<div class="irow"><div class="nm">' + r[0] + '</div><div class="sw' + (r[1] ? " on" : "") + '"></div></div>';
      });
    });
    ih += "</div>";
    document.getElementById("indModal").innerHTML = ih;
    document.querySelectorAll(".irow").forEach((row) => {
      row.addEventListener("click", () => row.querySelector(".sw").classList.toggle("on"));
    });

    function draw() {
      const cw = document.getElementById("cw");
      const cv = document.getElementById("cv");
      const W = cw.clientWidth;
      const H = cw.clientHeight;
      if (!W || !H) return;
      cv.width = W;
      cv.height = H;
      const x = cv.getContext("2d");
      x.fillStyle = "#12151b";
      x.fillRect(0, 0, W, H);
      const axisW = 56, chartW = W - axisW, volH = H * 0.11, priceH = H - volH - 18;
      let seed = 42;
      const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
      const n = 90, bars = [];
      let price = 104;
      for (let i = 0; i < n; i++) {
        const o = price;
        const drift = (127.6 - 104) / n;
        const c = o + drift + (rnd() - 0.46) * 2.4;
        const h = Math.max(o, c) + rnd() * 0.9;
        const l = Math.min(o, c) - rnd() * 0.9;
        bars.push({ o, h, l, c, v: 120 + rnd() * 420 });
        price = c;
      }
      bars[n - 1] = { o: 127.75, h: 128.39, l: 127.20, c: 127.61, v: 353 };
      let hi = -1e9, lo = 1e9, vm = 0;
      bars.forEach((b) => { hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); vm = Math.max(vm, b.v); });
      const pad = (hi - lo) * 0.08;
      hi += pad; lo -= pad;
      const y = (v) => priceH - (v - lo) / (hi - lo) * priceH;
      const cwBar = chartW / n, bw = Math.max(1, cwBar * 0.65);
      x.font = "10px Inter,Arial";
      for (let g = 0; g <= 5; g++) {
        const v = lo + (hi - lo) * g / 5, yy = y(v);
        x.strokeStyle = "rgba(255,255,255,0.05)";
        x.beginPath(); x.moveTo(0, yy); x.lineTo(chartW, yy); x.stroke();
        x.fillStyle = "#9aa3b2"; x.fillText(v.toFixed(2), chartW + 4, yy + 3);
      }
      for (let i = 0; i < n; i += 18) {
        const xx = i * cwBar + cwBar / 2;
        x.strokeStyle = "rgba(255,255,255,0.05)";
        x.beginPath(); x.moveTo(xx, 0); x.lineTo(xx, priceH); x.stroke();
      }
      bars.forEach((b, i) => {
        const xx = i * cwBar + cwBar / 2, up = b.c >= b.o;
        x.fillStyle = up ? "rgba(0,217,126,0.32)" : "rgba(255,84,87,0.32)";
        const vh = b.v / vm * volH;
        x.fillRect(xx - bw / 2, priceH + volH - vh, bw, vh);
      });
      const sma = (p, col) => {
        x.strokeStyle = col; x.lineWidth = 1.4; x.beginPath(); let st = false;
        for (let i = p - 1; i < n; i++) {
          let s = 0; for (let j = i - p + 1; j <= i; j++) s += bars[j].c; s /= p;
          const xx = i * cwBar + cwBar / 2, yy = y(s);
          if (!st) { x.moveTo(xx, yy); st = true; } else x.lineTo(xx, yy);
        }
        x.stroke();
      };
      bars.forEach((b, i) => {
        const xx = i * cwBar + cwBar / 2, up = b.c >= b.o, col = up ? "#00d97e" : "#ff5457";
        x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 1;
        x.beginPath(); x.moveTo(xx, y(b.h)); x.lineTo(xx, y(b.l)); x.stroke();
        const t = Math.min(y(b.o), y(b.c)), bt = Math.max(t + 1, Math.max(y(b.o), y(b.c)));
        x.fillRect(xx - bw / 2, t, bw, bt - t);
      });
      sma(20, "#ffb800"); sma(50, "#00d97e");
      const yl = y(127.61);
      x.strokeStyle = "#ff5457"; x.setLineDash([4, 4]);
      x.beginPath(); x.moveTo(0, yl); x.lineTo(chartW, yl); x.stroke(); x.setLineDash([]);
      x.fillStyle = "#ff5457"; x.fillRect(chartW, yl - 9, axisW, 18);
      x.fillStyle = "#fff"; x.fillText("127.61", chartW + 4, yl + 3.5);
      x.fillStyle = "#9aa3b2"; x.font = "9px Inter,Arial"; x.textAlign = "center";
      ["Aug", "Sep", "Oct", "Nov", "Dec"].forEach((m, i) => x.fillText(m, (i * 18 + 9) * cwBar, H - 5));
      x.textAlign = "left";
    }

    function setView(view) {
      document.getElementById("panel").classList.toggle("show", view === "watchlist");
      document.getElementById("searchDim").classList.toggle("show", view === "search");
      document.getElementById("indDim").classList.toggle("show", view === "indicators");
      document.querySelectorAll(".ob-tabs [data-view]").forEach((b) => {
        b.classList.toggle("active", b.dataset.view === view);
      });
      location.hash = "#" + view;
    }

    document.querySelectorAll("[data-view]").forEach((b) => {
      b.addEventListener("click", () => setView(b.dataset.view));
    });
    document.addEventListener("click", (e) => {
      const target = e.target.closest("[data-open]");
      if (target) setView(target.dataset.open);
    });
    window.addEventListener("resize", draw);
    draw();
    const initial = (location.hash || "#chart").slice(1);
    setView(["chart", "watchlist", "search", "indicators"].includes(initial) ? initial : "chart");
  