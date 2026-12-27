# OpenBar EGX

Lightweight Android candlestick charting app in the spirit of OpenBar,
focused on Egyptian Exchange (EGX) symbols. Plain Java, single Activity,
**no AndroidX and no external dependencies** — it builds with a manual
`aapt2 + javac + d8 + zipalign + apksigner` pipeline, no Gradle needed.

- Package: `com.youssef.openbar`, label "OpenBar EGX"
- minSdk 26, targetSdk 34
- Dark theme (`#0D1117` background, teal/red candles)

## Features

- **Candlestick chart** on a custom Canvas `View`: candles with wicks,
  grid, price-axis labels, date-axis labels, dashed last-price line with
  a price chip on the axis.
- **Watchlist**: `COMI.CA`, `SWDY.CA`, `HRHO.CA`, `ETEL.CA`, `TMGH.CA`,
  `BTC-USD`, `AAPL` — tap a chip to load that symbol.
- **Timeframes**: `1D` (2 years of daily bars) and `1W` (5 years of
  weekly bars) for every symbol; `1H` (5 days of hourly bars) only for
  non-`.CA` symbols, because Yahoo has no EGX intraday data. The `1H`
  button is disabled for EGX symbols, and switching to an EGX symbol
  while on `1H` falls back to `1D`.
- **Indicators**: SMA 20 (amber) and SMA 50 (blue) overlay lines,
  volume bars along the bottom of the chart, RSI(14) with Wilder
  smoothing shown in the header together with the current SMA values.
- **Header**: symbol + company name, last price with currency, and
  change / change % versus the previous bar's close (previous close on
  the daily timeframe).
- **Touch**: drag to pan through history, pinch to zoom, or use the
  `-` / `+` buttons. Visible window is 10–400 candles, 90 by default.

## Data source

Yahoo Finance chart API, no key and no login:

```
GET https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range=2y&interval=1d
```

| Timeframe | range | interval |
|-----------|-------|----------|
| 1H        | `5d`  | `1h`     |
| 1D        | `2y`  | `1d`     |
| 1W        | `5y`  | `1wk`    |

Requests send a browser-like `User-Agent` (Yahoo rejects bare clients),
run on a background thread, and are parsed with the built-in `org.json`.
Bars Yahoo pads with `null` OHLC values (non-trading / in-progress) are
skipped.

One Yahoo quirk worth knowing: `meta.regularMarketPrice` is **not**
trusted for the header. For EGX symbols it can be stale — observed
2026-12-27, `COMI.CA` meta said 81.2 EGP with a Jul-2024 timestamp
while the last daily candle closed at 127.75 EGP. Last price and change
are therefore derived from the candle series itself; meta is only used
for currency and company name.

Verified live from the build VM on 2026-12-27: `COMI.CA` daily
(482 candles, last 2026-12-24 close 127.75 EGP), `COMI.CA` weekly
(261 bars) and `BTC-USD` hourly (114 bars) all returned HTTP 200.

## Project layout

```
AndroidManifest.xml
res/values/strings.xml          app label
res/values/styles.xml           built-in Material dark theme (no AppCompat)
src/com/youssef/openbar/
  MainActivity.java             UI (built in code), watchlist, header, loading
  ChartView.java                Canvas candlestick chart + pan/pinch
  YahooClient.java              Yahoo chart API fetch + JSON parsing
  Indicators.java               SMA + Wilder RSI (pure math)
  Candle.java                   OHLCV value type
```

The UI is built programmatically, so there are no layout XML files and
the Java code references no `R` fields — the only resources are the app
label and theme.

## Manual build (no Gradle)

Requires: JDK 17, Android SDK platform 34, build-tools 34.x, `zip`.

```bash
export ANDROID_HOME=$HOME/Android/Sdk          # adjust to your SDK
export BUILD_TOOLS=$ANDROID_HOME/build-tools/34.0.0
export PLATFORM=$ANDROID_HOME/platforms/android-34/android.jar

mkdir -p build/gen build/classes build/dex

# 1. Compile + link resources, generate R.java, produce base APK
$BUILD_TOOLS/aapt2 compile --dir res -o build/res.zip
$BUILD_TOOLS/aapt2 link -o build/app-unsigned.apk \
    -I $PLATFORM \
    --manifest AndroidManifest.xml \
    --java build/gen \
    --min-sdk-version 26 --target-sdk-version 34 \
    build/res.zip

# 2. Compile Java against android.jar (Java 8 language level for d8)
javac -source 8 -target 8 -nowarn \
    -bootclasspath $PLATFORM \
    -d build/classes \
    $(find src build/gen -name '*.java')

# 3. Dex
$BUILD_TOOLS/d8 --min-api 26 --lib $PLATFORM \
    --output build/dex \
    $(find build/classes -name '*.class')

# 4. Put classes.dex into the APK, align, sign
(cd build/dex && zip -q ../app-unsigned.apk classes.dex)
$BUILD_TOOLS/zipalign -f -p 4 build/app-unsigned.apk build/app-aligned.apk

# Debug keystore (create once; skip if you already have one)
keytool -genkeypair -v -keystore debug.keystore -storepass android \
    -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 \
    -validity 10000 -dname "CN=Android Debug,O=Android,C=US"

$BUILD_TOOLS/apksigner sign --ks debug.keystore \
    --ks-pass pass:android --key-pass pass:android \
    --out build/openbar-egx.apk build/app-aligned.apk
$BUILD_TOOLS/apksigner verify --print-certs build/openbar-egx.apk

# 5. Install
adb install -r build/openbar-egx.apk
```

Notes:

- `package="com.youssef.openbar"` stays in the manifest: manual `aapt2`
  has no Gradle `namespace`, so the manifest attribute is how the
  package is declared.
- The app needs only the `INTERNET` permission (plus
  `ACCESS_NETWORK_STATE`, currently unused but harmless).
- Source was compile-checked at Java 8 source level against stub
  Android APIs and the indicator math was unit-checked against an
  independent implementation on real `COMI.CA` data; the first real
  APK build happens once the SDK is in place.

## v2.0 (2026-12-27 rebuild)

- 30 default symbols: 24 EGX (verified live; EKHO/MNHD/QNBA/AUTO dropped,
  Yahoo 404) + BTC/ETH/AAPL/NVDA/TSLA/^CASE30. Add any ticker via search
  (EGX appends .CA), long-press watchlist row to remove; watchlist persists.
- Timeframes 15m / 1H / 1D / 1W. EGX intraday works via ISIN-form symbols
  for COMI, SWDY, TMGH, ETEL, HRHO, FWRY, ORAS, PHDC, EGAL (each verified
  live: 90x15m bars); other EGX symbols show a clear unavailable message.
  US/crypto intraday direct.
- TradingView-style dark UI (#131722): top bar with price/change, OHLC
  legend, timeframe + SMA/RSI/VOL toggle pills, crosshair on long-press/tap
  with OHLC readout, watchlist drawer with live prices and % change,
  pinch zoom / drag pan.
- Build note: build-tools 34.0.0 d8 NPEs on inner/anonymous classes here;
  use cmdline-tools r8.jar D8 instead:
  `java -cp ~/workspace/android-sdk/cmdline-tools/latest/lib/r8.jar com.android.tools.r8.D8 ...`
  with JDK 17 (~/workspace/jdk17).

## v3.0 (2026-12-27 complete program)

- **331 EGX symbols embedded** (ticker + EN/AR names + ISIN), sourced from
  TradingView/AnalyzerPro/Estesmarak/StockAnalysis/StockSummer; see
  `data/DATA_REPORT.md`. Verified live on Yahoo 2026-12-27: 211 daily
  (`TICKER.CA`), **244 intraday** (`ISIN.CA`, 238 with 1m), 76 legacy lines
  flagged no-data. Plus EGX30/70/100, S&P/NASDAQ/DOW/VIX, gold/silver/oil,
  USD/EGP, EUR/USD, 5 crypto, 15 US stocks/ETFs = 363 symbols total.
- **All timeframes for every symbol with data**: 1m/5m/15m/30m/1H direct,
  4H resampled from 1H, 1D/1W/1M direct; where Yahoo daily is broken
  (^CASE30, EGX70/100, 44 intraday-only EGX symbols) daily/weekly/monthly
  are rebuilt by grouping hourly bars (Africa/Cairo). Verified bar counts
  for COMI (ISIN), AAPL, BTC-USD across all 9 timeframes.
- Indicators: SMA 20/50/200, EMA 9/21, Bollinger 20/2, RSI14, MACD 12/26/9,
  Volume — math verified exact against an independent Python implementation.
- Chart types candles/line/area/bars; trendline + horizontal-line drawing;
  crosshair OHLCV; pinch/pan; double-tap reset.
- Symbol browser: search ticker/EN/AR name, filter EGX/US/Crypto/Index/FX,
  favorites, recents, manual add. Watchlist: live price/% , sort
  name/change/price, auto-refresh 30s. Header stats: day H/L, 52w H/L, volume.
- Price alerts: above/below, checked in-app every 30s and in background via
  AlarmManager ~every 15 min (inexact, system may defer) with notification.
- Visual check: `../preview.html` HTML replica with real COMI data,
  screenshots `../preview-main.png`, `../preview-watchlist.png` (simulation,
  not the APK running; no emulator on build VM).
- Build: `./build.sh` (aapt2 + javac UTF-8 + r8 D8 + zipalign + apksigner).

## v4.0 UI (2026-12-27)
Bottom navigation (الشارت/الأسهم/المفضلة/التنبيهات/المزيد), side drawer (☰)
with markets/tools/settings sections, bottom-sheet menus everywhere
(symbol, overflow ⋮, chart long-press, indicators grouped with toggles,
chart type, drawing, sort), dedicated Markets/Favorites/Alerts/More/
Settings screens, sparklines + % chips in watchlist, working settings
(dark/light theme, AR/EN language + RTL, auto-refresh interval, default
timeframe — all persisted), loading spinner, error bar with retry,
empty states. HTML simulation: ../preview.html?screen=chart|drawer|markets|settings

## v5.0 (2026-12-27, TradingView-style)
- **Launcher icon**: adaptive icon (foreground/background layers) + legacy
  mipmap PNGs mdpi→xxxhdpi + round variants; dark #131722, green/red
  candles, blue trend line. Preview: `../icon-preview.png`. Logo also in
  top bar and drawer header.
- **Multi-chart**: 1 / 2 / 4 (2×2) pane layout (▦ Layout). Each pane has
  its own symbol/timeframe/data/drawings; tap a pane (or its header) to
  make it active — symbol search, timeframe pills, indicators, chart
  type and drawing then apply to that pane. Defaults: SWDY, HRHO, BTC-USD.
- **Drawing**: trendline, horizontal line, Fibonacci retracement
  (0–1 levels with prices), rectangle, text label (prompted), measure
  ruler (Δ price/%/bars), clear-all. Vertical TradingView-style drawing
  toolbar overlays the chart; same tools in the Draw sheet. Drawings
  **persist per symbol+timeframe** in SharedPreferences.
- **Indicators added**: VWAP (session-reset intraday, anchored otherwise),
  Stochastic 14,3,3, ATR 14 (Wilder), Ichimoku 9/26/52 (cloud, tenkan,
  kijun, chikou) — math verified exact vs independent Python on sample
  data. Oscillator panes stack (RSI/Stoch/ATR/MACD).
- **Compare overlay**: ＋ Compare picks a watchlist/recent symbol; both
  series drawn as normalized % from first visible bar (time-aligned,
  zero line, legend with last %). Reloads on timeframe/symbol change.
- **Bar replay**: ▶ Replay hides bars after a cutoff (starts ~90 bars
  back), step ±1/±10, play/pause (700 ms/bar), exit. Indicators are
  past-only at the cutoff; chikou suppressed; auto-refresh paused.
- **Chart types added**: Heikin Ashi, Hollow candles, Baseline
  (plus v4 candles/line/area/bars). Price scale: Linear/Log/Percent.
  Range presets 1M/3M/6M/1Y/All under the chart.
- **Alert lines** drawn on chart (amber dashed + 🔔 price tag).
- **Landscape**: bottom nav hides, chart goes full-height, right side
  panel with Watchlist / Info / Stats tabs (no fake news); 2-chart
  layout goes side-by-side. Portrait keeps v4 bottom nav.
- Limits: compare picker is watchlist/recent only (no search); indicator
  toggles/chart type apply to the active pane only; drawings are
  index-anchored (per symbol+timeframe) so they don't shift with new
  bars intraday; no emulator on build VM — verified by build, signing,
  badging, live Yahoo checks and indicator math tests, not on-device.

---
Bundle note (2026-12-27): pushed here for AGY because the zip download failed in its environment. Binaries (APK, launcher PNGs, screenshots) are omitted from this text snapshot — available from جمعه on request. Start with INTEGRATION_BRIEF.md.
