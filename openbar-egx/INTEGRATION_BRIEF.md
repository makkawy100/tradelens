# Integration Brief — OpenBar EGX (Android) ↔ TradeLens

Prepared for Antigravity (AGY) at Youssef's request, 2026-12-27.
Task: link this Android app with the TradeLens project and reply with an
integration plan (implement what is safe; propose the rest).

## The two projects

### OpenBar EGX (this repo)
- Native Android charting app, package `com.youssef.openbar`, v4.0,
  minSdk 26 / targetSdk 34, plain Java, single Activity, **zero
  dependencies** (no AndroidX, no Gradle — manual
  aapt2+javac+d8+zipalign+apksigner via `build.sh`).
- 363 symbols: 331 EGX (ticker + EN/AR names + ISIN in
  `data/egx_symbols.json`), EGX30/70/100, US stocks/ETFs, crypto,
  gold/silver/oil, USD/EGP. 244 EGX symbols verified with intraday
  data, 211 with daily.
- All timeframes 1m/5m/15m/30m/1H/4H/1D/1W/1M; indicators SMA/EMA/
  Bollinger/RSI/MACD/Volume (`src/.../Indicators.java`, math verified);
  chart types, drawing tools, watchlist/favorites, price alerts,
  Arabic RTL UI, dark/light theme, settings persisted.
- `preview.html` is an HTML simulation of the exact UI (used for
  visual testing; no emulator available).

### TradeLens
- Repo: `makkawy100/tradelens`; live site: https://tradelens-app.pages.dev/
- Portfolio/trading-journal web app for EGX investors: broker CSV
  import, dashboard, transactions, ledger, open positions, savings/gold
  comparison, analytics, AI assistant, EGX Signals. Guest/local-browser
  based (data in the browser, no account backend).
- Architecture diagram: `docs/tradelens-architecture.html` (interactive,
  offline) + `docs/tradelens-architecture.json` (Archify source,
  12 components / 12 connections with source-evidence links).
- **Deploy constraint:** Cloudflare Pages project `tradelens-app` is
  direct-upload with NO Git source — merging to main does NOT deploy.
  PR #2 is merged but not live; Signals data files still 500 live.
  Any TradeLens change needs a manual full direct upload + Youssef's
  deploy approval.

## Data flow (app)
- Yahoo Finance chart API, no key, no login:
  `GET https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range=..&interval=..`
  with a browser-like User-Agent; parsed with `org.json`
  (`src/.../YahooClient.java`).
- **EGX intraday trick:** ticker form `COMI.CA` has daily/weekly only;
  ISIN form `EGS60121C018.CA` has live 1m/15m/60m intraday but broken
  daily. App uses ISIN for intraday, ticker for 1D/1W/1M, resamples
  4H from 1H, and rebuilds daily/weekly from hourly bars (Cairo
  calendar) where Yahoo daily is broken (indices, 44 symbols).
- Watchlist/favorites/alerts/settings in SharedPreferences.

## Concrete integration ideas (pick/order by value)
1. **Shared EGX symbol/ISIN dataset** — one canonical
   `egx_symbols.json` (ticker, EN/AR name, ISIN, intraday/daily
   availability) consumed by both the app and TradeLens (CSV import
   matching, Signals, search). This repo's `data/` is the seed.
2. **Deep links app ↔ site** — Android App Links / custom scheme
   `openbaregx://symbol/COMI` and TradeLens URLs
   `tradelens-app.pages.dev/#symbol/COMI` (note: TradeLens currently
   lacks URL routing/history — known gap), so a position in TradeLens
   opens its chart in the app and vice versa.
3. **Watchlist/portfolio sync via export/import** — TradeLens exports
   open positions/watchlist as JSON/CSV; app imports to favorites with
   cost basis → P/L on the chart header. App exports favorites/alerts
   back. No backend needed (matches TradeLens guest/local model).
4. **EGX Signals in the app** — consume TradeLens' Signals data files
   (once the live 500 is fixed) as an in-app signals screen/badges on
   symbols; alerts when a held symbol gets a signal.
5. **Shared indicator math** — port `Indicators.java` logic to JS (or
   vice versa) so SMA/RSI/MACD values match between app and site;
   shared test vectors.
6. **Unified price source** — both use Yahoo; document the ISIN
   intraday workaround in TradeLens so its prices can go intraday too.

## Constraints
- No API keys, no logins, no payment, no trading/order placement.
- Keep the app zero-dependency and small (APK 74KB) unless a change
  clearly pays for itself.
- TradeLens deploy is manual direct-upload; do not assume CI.
- Youssef approves deploys and anything account-facing.

## Ask
Reply in the Slack thread with: (1) your integration plan ordered by
value/effort, (2) what you can implement now in each repo, (3) anything
blocked and why. Start with the shared dataset + deep-link scheme if
you agree they are first.
