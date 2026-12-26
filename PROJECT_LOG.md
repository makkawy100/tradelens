# TradeLens — Project Log & Living Documentation

> **Maintenance Rule:** Update this file every time a code change, bug fix, configuration update, or deployment is made to TradeLens. Never put real API keys, tokens, or private CSV data in this file.

---

## Live Deployments

- **Production (Cloudflare Pages):** https://tradelens-app.pages.dev *(same-origin `_worker.js`; deploy `2ddd4c36` from commit `cf8418d`, `OPENROUTER_API_KEY` preserved)*
  - `GET /health` → service & AI configuration status (`version: 3`, `aiConfigured: true`)
  - `GET /api/price?symbol=<TICKER>` & `GET /api/prices?symbols=A,B` → live EGX & US stock quotes
  - `GET /api/rates` → live gold spot & USD FX rates (plus `?history=1`)
  - `POST /api/ai` → same-origin rate-limited AI proxy (server-only secret; zero provider name in web UI/headers)
  - `GET /signals/` → integrated EGX Signals scanner (`data.js`, `data.json`, Lightweight Charts)
- **Source Repository (GitHub):** https://github.com/makkawy100/tradelens *(pushed `cf8418d` on `main`, CI green)*
- **GitHub Pages Mirror:** https://makkawy100.github.io/tradelens/ *(live `cf8418d`, incl. `/signals/`)*
- **Legacy Standalone Worker:** `tradelens-api.makkawy100.workers.dev` *(superseded by same-origin `_worker.js` on `tradelens-app.pages.dev`; safe to delete from Cloudflare Dashboard when convenient)*

---

## Architecture

Zero-build modular HTML5 + CSS3 + native ES Modules + Cloudflare Pages `_worker.js`.

```text
tradelens/
├── index.html                    # Semantic shell, EN/AR RTL, accessible modals & forms
├── favicon.svg
├── assets/logo.svg
├── css/
│   ├── variables.css             # Dark/Light theme tokens
│   ├── layout.css                # App shell, sidebar, topbar, responsive drawer, RTL
│   ├── components.css            # Buttons, dropdowns, modals, tables, toasts
│   └── pages.css                 # Hero, KPIs, AI panel, charts, savings, habits, notes, profile
├── js/
│   ├── config.js                 # Storage keys, currencies, active OpenRouter models, CSV candidates
│   ├── i18n.js                   # Complete EN/AR dictionary (168/168 matched HTML keys)
│   ├── utils.js                  # escapeHtml, storage, fmt, parseNumber, parseDateFlexible, animateValue
│   ├── csv.js                    # Universal RFC-4180 CSV parser & auto-mapper
│   ├── engine.js                 # Strict FIFO lot matching, fee normalization, TWR, MWR/XIRR
│   ├── charts.js                 # Chart.js renderers, resizeAllCharts(), HiDPI sparklines
│   ├── pdf.js                    # Branded jsPDF report export
│   ├── app.js                    # Main entry point, router, state & event wiring
│   ├── services/
│   │   ├── marketData.js         # Same-origin /api/price + gold/FX rates
│   │   └── ai.js                 # Same-origin /api/ai + optional local BYO key fallback
│   ├── ui/                       # dropdown.js, modal.js, render.js, toast.js
│   └── pages/                    # savings.js, habits.js, notes.js, profile.js
├── functions/api/                # Cloudflare Pages Functions source (ai.js, price.js)
├── _worker.js                    # Production Pages Advanced Mode Worker (/health, /api/price, /api/ai)
├── _routes.json                  # Bypass Worker invocations for static assets (including /signals/*)
├── _headers                      # CSP & security headers (+ no-cache for /signals/ daily data)
├── signals/                      # Built EGX Signals static app (index.html, data.js, data.json, static/)
├── egx-signals/                  # EGX Signals Python generator, scripts, templates, static & unit tests
├── wrangler.jsonc
├── sw.js                         # Offline shell SW (v4; bypasses /signals/ for fresh daily data)
├── sample-statement.csv          # 1-click demo statement (EGX realistic trades)
├── README.md
└── PROJECT_LOG.md                # This file — updated on every change
```

---

## Current Integrations & Configuration

- **Default Display Currency:** `EGP` (switchable: `EGP`, `USD`, `EUR`, `SAR`, `AED`)
- **Stock Quotes (`/api/price`):**
  - Primary (EGX): TradingView Scanner API (`https://scanner.tradingview.com/egypt/scan`) — live 15-min delayed streaming JSON.
  - Primary (US): TradingView Scanner API (`https://scanner.tradingview.com/america/scan`, NASDAQ/NYSE/AMEX).
  - Fallback (Global): Yahoo Finance JSON **only if `regularMarketTime` is within 14 days** (Yahoo `.CA` is frozen at July 2024 and intentionally blocked).
- **AI Models (`/api/ai` — active OpenRouter `:free` roster):**
  - `openrouter/free` *(recommended auto-router; guaranteed fallback + retry)*
  - `google/gemma-4-26b-a4b-it:free`
  - `google/gemma-4-31b-it:free`
  - `nvidia/nemotron-3.5-lightning:free`
  - `nvidia/nemotron-3-ultra-550b-a55b:free`
  - `nvidia/nemotron-3.5-super-vl:free`
  - `max_tokens: 2000` (prevents empty content from reasoning models)
- **Server Secret Name:** `OPENROUTER_API_KEY` *(stored encrypted as `secret_text` on Cloudflare Pages `tradelens-app`; never stored in source or git)*
- **Savings Benchmark APIs:** `xaus.com` (gold spot + history) and `open.er-api.com` (USD FX rates)

---

## Verified Test Status

- **Static Security & Integrity Audit:** `0` hardcoded secrets in source, `18/18` ES imports valid, `168/168` EN/AR i18n keys matched, `126/126` DOM IDs valid, `0` console/CSP/DOM warnings on `https://tradelens-app.pages.dev`.
- **Unit & Engine Suite (Headless Chrome V8):** `27/27` passed (exact FIFO math, quoted/BOM/semicolon CSV, European decimals, `DD/MM/YYYY` parsing, fee normalization, synthetic cash, XIRR bisection, TWR/MWR, XSS escaping).
- **Interactive UI & Security Suite:** Passed (all 8 pages render with and without CSV, exact `EGP 127,124.15` equity / `12,124.15` realized PNL / `1,111.61` fees on sample CSV, currency switcher, Habits streak/adherence, XSS payloads escaped in Habits & Notes, `390px` mobile `scrollWidth=375`).
- **Brokerage CSV Compatibility:** `9/9` passed — Thndr (EN), EFG Hermes / Arabic (Arabic-Indic digits + summed fee/tax columns), Mubasher (`B`/`S`), Interactive Brokers (multi-section + signed qty), Robinhood (`MM/DD`, parens, `ACH`, `CDIV`), Trading 212 (conversion fee), Webull (skips `Cancelled`), Charles Schwab (preamble/footer + `Fees & Comm`), Fidelity (preamble + `Commission` + `Fees`).
- **Live Production Checks (`tradelens-app.pages.dev`):**
  - `GET /` → `200`, CSP enabled, zero personal username references.
  - `GET /health` → `200 {"ok":true,"service":"tradelens-app","aiConfigured":true}`.
  - `GET /api/price?symbol=COMI` → `200` (`127.75 EGP`, `tradingview-egypt`), `ABUK` (`71.01`), `SWDY` (`110.99`), `TMGH` (`85.05`), `FWRY` (`17.98`), `ETEL` (`144.85`), `AAPL` (`345.67 USD`).
  - `POST /api/ai` → `200` valid JSON returned even when simulating a retired model ID (auto-fell back to `nvidia/nemotron-3.5-super-vl:free`).

---

## Open Items & Follow-Ups

- [ ] **Revoke/rotate old OpenRouter API key** in https://openrouter.ai/keys and update `OPENROUTER_API_KEY` under **Cloudflare Dashboard → Workers & Pages → `tradelens-app` → Settings → Variables and Secrets**.
- [ ] **Deploy upgraded files** from `tradelens-upgraded.zip` (or push to `makkawy100/tradelens`) — includes `_routes.json`, `wrangler.jsonc`, `sw.js`, `manifest.webmanifest`, and removed duplicate `functions/api/*`.
- [ ] **Optional cleanup:** Delete the superseded standalone `tradelens-api` Cloudflare Worker.
- [ ] **Optional Workers migration:** Move from Pages `_worker.js` to Cloudflare Workers with Static Assets if you want native Workers Rate Limiting bindings.
- [ ] **Visual re-check:** Eyeball the new Ledger page, 4 new Analytics charts, and print preview in Arabic RTL on desktop/mobile.

---

## Changelog

### 2026-12-26 — EGX Signals Integration (`/signals/` + `egx-signals/`) (Local `main`, pending push & deploy)
- Integrated the audited & hardened EGX Signals static scanner into TradeLens:
  - Added cleaned source tree under `egx-signals/` (Python modules, providers, `export_static.py`, `scripts/daily_rebuild.sh`, `templates/`, `static/`, `config/`, `requirements.txt`, `README.md`, and `tests/test_egxsignals.py` — excluding duplicate `site/` and `__pycache__`).
  - Mounted rebuilt static site at `signals/` (`index.html`, `data.js`, `data.json`, `static/style.css`, `static/static_app.js`, self-hosted Lightweight Charts v4.2.0).
  - Replaced inline `window.__DATA__` script with external `./data.js` (`fetch('./data.json')` fallback) and converted all `/static/...` URLs to relative `./static/...` so TradeLens's strict `script-src 'self'` CSP remains untouched and both Cloudflare Pages (`/signals/`) and GitHub Pages (`/tradelens/signals/`) resolve cleanly.
- Wired TradeLens navigation & platform config:
  - `index.html`: added `<a href="./signals/" class="side-item" id="navSignalsLink">` inside `#sideNav`.
  - `js/app.js`: guarded `.side-item` click handler with `if (!btn.dataset.page) return;` so anchor navigation doesn't overwrite `activePage`.
  - `css/layout.css`: added `text-decoration: none;` to `.side-item`.
  - `js/i18n.js`: added `navSignals` (`EGX Signals` / `إشارات البورصة`) with full EN/AR parity.
  - `sw.js`: bumped cache to `tradelens-shell-v4` and bypassed scoped `./signals/` so daily market rebuilds stay fresh.
  - `_headers`: kept strict global CSP unchanged, removed `https://openrouter.ai` from `connect-src`, and added `Cache-Control: no-cache` for `/signals/`, `/signals/index.html`, `/signals/data.json`, `/signals/data.js`, and `public, max-age=3600, must-revalidate` for `/signals/static/*`.
  - `_routes.json`: unchanged (`include: ["/api/*", "/health"]`), so `/signals/*` never consumes Worker invocations.
- QA fixes & privacy hardening:
  - `js/services/ai.js`, `js/i18n.js`, `index.html`: removed client-side direct fallback (`openrouter/free` / `https://openrouter.ai/...`) so AI routes strictly through same-origin `/api/ai` (throwing `AiNotConfiguredError` on `NOT_CONFIGURED`/`AI_NOT_CONFIGURED`); zero `openrouter`/`sk-or-` strings remain in any web-exposed file.
  - `js/i18n.js` (`dropText`) & `js/ui/render.js` (`pnlRoiStr`): added LTR BiDi isolation (`\u2066...\u2069` and `<bdi dir="ltr">`) so `Thndr`/`EFG Hermes` and `(+10.54%)` render accurately in Arabic RTL.
  - `egx-signals/export_static.py`: `--from-json` now recomputes `quotes`, `signals`, `freshness`, and chart `ema20`/`ema50` from bars (fixing stale `ORAS` `rsi14: 100.0` / `trend: "هابط"` → `rsi14: 50.0` / `trend: "محايد"`).
  - `egx-signals/static/static_app.js` & `signals/static/static_app.js`: responsive `timeScale.rightOffset` (`12` on `<= 640px`, `4` on desktop) eliminates mobile chart right-edge tick clipping.

### 2026-12-25 — v3.0 Full Upgrade Plan Implemented (P0–P3)
- **CSV Fee Hardening (`js/csv.js`):** Replaced loose `.includes()` fee matching with exact allow-list + blocklist (fixes `Comment` = `"Order 12345"` parsed as fees `12,355`, `Account`, `Tax ID`), checked raw headers for `%` before normalization (fixes `Fee % = 0.5%` added as `0.5`), prevented summary `Total Fees` double-counting with `Commission`/`Tax`, added Windows-1256 (Arabic Excel) decoding fallback, and added `.csv`/10 MB upload guards (`js/app.js`).
- **FIFO Engine (`js/engine.js`):** Added **Dividends** tracking (`totalDividends`, `totalReturn`, per-asset `dividends`), **Bonus Share / Stock Split** FIFO lot cost-basis scaling, **unmatched sell warnings**, `0`-day intraday holding period, **Drawdown**, **Expectancy**, **Avg Win/Loss**, **Monthly PNL**, dated `cashFlows` for DCA benchmarks, and warm-started downsampled `computeMWRSeries`.
- **Security & Cloudflare (`_worker.js`, `_routes.json`, `_headers`, `wrangler.jsonc`):** Removed drifted `functions/api/*` and `wrangler.toml`; added `_routes.json` so static assets bypass Worker invocations; migrated to `wrangler.jsonc` (`name: "tradelens-app"`, `compatibility_date: "2026-12-25"`, Workers Logs + Traces enabled); added same-origin check + per-isolate rate limiter on `POST /api/ai`, streaming 32 KB byte-limit body reader, `AbortSignal.timeout()` on all upstreams, deduplicated `openrouter/free` retry, security headers on Worker JSON responses, and fixed US default currency (`USD` instead of `EGP`); added batched `GET /api/prices?symbols=...` and `GET /api/rates` (`xaus.com` → `gold-api.com` + `Yahoo GC=F` fallback) with `caches.default` edge caching; removed public CORS scrapers (`allorigins`, `corsproxy`, `r.jina.ai`) from `_headers` CSP; added exact `sha384` SRI integrity hashes on Chart.js, jsPDF, and AutoTable CDN scripts.
- **FX, DCA Savings & Local Dates (`js/utils.js`, `js/pages/savings.js`, `js/pages/habits.js`, `js/pages/notes.js`):** Implemented real base→display FX conversion across KPIs, Hero, Charts, Open Positions, Savings, and PDF; fixed mixed-currency live quotes (`price` + `currency` + `changePct` + `source`); upgraded Savings benchmark to exact DCA cash-flow compounding; switched date defaults to local calendar time (`getLocalIsoDate`) and consecutive calendar-day streaks; switched Notes IDs to `crypto.randomUUID()`.
- **Product Features & Polish (`js/pages/ledger.js`, `js/pages/profile.js`, `js/charts.js`, `js/services/ai.js`, `js/ui/modal.js`, `manifest.webmanifest`, `sw.js`, `css/pages.css`):** Added **Raw Transactions Ledger** with manual add/delete (buys, sells, dividends, deposits, withdrawals, bonus/split) and formula-safe CSV export; added **JSON Backup Import/Restore** + optional CSV inclusion; added **Base Currency** selector, strict `sk-or-` key validation, and **Print / Arabic RTL PDF** stylesheet; upgraded AI to **multi-turn persisted chat**, system/user separation, richer metrics context, and balanced JSON extraction; added **4 new Analytics charts** (Allocation Donut, Drawdown, Monthly PNL, Discipline vs. PNL) + PNG export + Round Trips CSV export; added **modal focus trap/restore + backdrop close**, **dropdown rAF guard**, **KPI tooltips**, and **installable PWA offline shell**.
- **Tests & CI (`tests/tradelens.test.js`, `.github/workflows/ci.yml`):** Added 16 zero-dependency Node 22 unit/security tests (caught & fixed a `handleAi` `url`/`ctx` arg bug immediately) plus GitHub Actions CI. Exhaustive QA passed: `10/10` broker CSVs + `windows-1256` Arabic decoding, `47/47` Playwright E2E checks (also caught & fixed `.txt` upload bypass, `populateAssetChips()` merge order, live Habits→Discipline chart sync, `.skip-link :focus-visible`, 5-column KPI row / balanced Ledger grid, and `#askAiBtn` AR label sync), `12/12` Analytics canvases, mixed-currency `AAPL` conversion (`EGP 18,626.27 ($345.67) +0.95%`), `0px` mobile overflow at `390px` AR RTL Light, and `0` unmatched i18n keys.

### 2026-12-25 — `PROJECT_LOG.md` created
- Added this living documentation file in the project root to track architecture, config, tests, deployments, open items, and every future change.

### 2026-12-26 — Automated Daily EGX Signals Workflow, TradingView Live Overlay & Data-Quality Checks
- Added `egx-signals/egxsignals/providers/tradingview.py` (pure stdlib `urllib.request`) querying TradingView Egypt Scanner for `EGX:<SYM>` live close, change%, volume, `RSI`, `EMA20`, `EMA50`.
- Added `stale_feed` (`ORAS` frozen Yahoo feed at `71.05` → live TradingView `729.32` `+2.72%`), `possible_split` (`POUL` unadjusted `-74.6%` split cliff on `2026-09-28` → live TradingView `EMA50 ~7.67` / `RSI ~32.2`), and `ohlc_anomalies` (`912` Yahoo OHLC quirks) detection in `egx-signals/egxsignals/engine.py` & `export_static.py` — suppressing false signals on frozen/corrupted series without faking historical bars.
- Surfaced `data_quality` warning badges (`بيانات مجمّدة — سعر حي`, `انقسام محتمل`, `TV`), `#chart-warning` banners, and live overlay source metadata in `egx-signals/templates/static_index.html`, `static/static_app.js`, and `static/style.css`; fixed responsive desktop→mobile chart resize tick handling.
- Added automated daily GitHub Actions workflow `.github/workflows/egx-signals-daily.yml` (Sun–Thu `13:30 UTC` / after EGX close + `workflow_dispatch`), with live Yahoo + TradingView build, `--from-json --refresh-live-quotes` fallback, strict JSON/CSP/OpenRouter hygiene validation, unit tests, and auto-commit to `main` (updating both GitHub Pages and Cloudflare Pages automatically).
- Polished TradeLens Arabic RTL BiDi: wrapped full `(+10.54%)` in `<bdi dir="ltr">` (`js/ui/render.js`), switched hero pill number to `<bdi dir="ltr">`, and tightened `EFG\u00a0Hermes` mobile spacing (`js/i18n.js`).

### 2026-12-26 — AI Provider Privacy & Arabic RTL Fixes (Local `main`, pending push & deploy)
- Removed all visible `OpenRouter`, `OPENROUTER_API_KEY`, and `sk-or-` references from the web UI (`index.html`, `js/config.js`, `js/i18n.js`, `js/pages/profile.js`, `js/services/ai.js`), keeping the upstream provider strictly server-side inside `_worker.js`.
- Renamed client auto model ID from `'openrouter/free'` to `'auto'` (`تلقائي (موصى به)` / `Auto (Recommended)`) and mapped `'auto'` → `'openrouter/free'` inside `_worker.js` and `js/services/ai.js`.
- Renamed `STORAGE_KEYS.userApiKey` to `'tradelens_user_ai_key'` and updated `#profileApiKeyInput` to use localized placeholder `apiKeyPlaceholder` and `dir="auto"`.
- Fixed Arabic RTL bugs across Dashboard, Ledger, Positions, Savings, Profile, and Mobile:
  - Added 19 matching EN/AR translation keys (`apiKeyPlaceholder`, Ledger action/placeholder/source keys, `printReportSub`, `savingsCertMeta*`, `savingsGoldMeta*`, `daysShort`) and removed raw `p.a.`/`y`/`DCA`/`xaus.com`/`RTL browser print view` leaks.
  - Wrapped numeric deltas, hero pills (`-1.1%`), and `td.num` cells in explicit LTR BiDi isolation (`dir="ltr"` / `unicode-bidi: isolate`).
  - Fixed `#profileLangBtn` showing the wrong language in AR mode by ordering `applyTheme()` after updating `#langToggleLabel` in `js/app.js`.
  - Added `refreshModelSelectLabels()` and dynamic re-translation for `[data-ai-err="not-configured"]` cards on language switch.
  - Tightened desktop `.topbar` padding/gap (`61px` single row at `1366px`, `0px` horizontal overflow at `390px` mobile AR RTL).
- Verified: `rg` shows zero `OpenRouter`/`OPENROUTER_API_KEY`/`sk-or-` strings in UI/i18n/config/HTML; `node --test tests/tradelens.test.js` 16/16 pass; Playwright AR RTL check across 6 pages reported `leaks: []`, `overflowDiff: 0`, and mobile `diff: 0`.

### 2026-12-25 — Active OpenRouter Free Models & Reasoning Fix (Commit `4416b77` · Pages deploy `5f388484`)
- Replaced 4 retired `:free` model IDs with OpenRouter's live free roster in `js/config.js`, `functions/api/ai.js`, and `_worker.js`.
- Guaranteed automatic fallback + retry on `openrouter/free` even if a stale model is saved in `localStorage`.
- Raised `max_tokens` from `900` → `2000` so reasoning models always emit `message.content`.
- Added distinct HTTP `429` error message when hitting free-tier rate limits.
- Verified live full Deep Analysis JSON prompt returns `200 OK`.

### 2026-12-25 — Live EGX & US Stock Prices Fix (Commit `2f70ff8` · Pages deploy `3eae8b85`)
- Diagnosed stale Yahoo Finance `.CA` feed (frozen at `2024-07-23`, e.g., `COMI` stuck at `81.20 EGP`).
- Replaced with TradingView Scanner API (`/egypt/scan` and `/america/scan`) in `_worker.js` and `functions/api/price.js`.
- Added 14-day `regularMarketTime` freshness guard on Yahoo fallback so stale quotes are never returned.
- Verified live quotes for `COMI`, `ABUK`, `SWDY`, `TMGH`, `FWRY`, `ETEL`, and `AAPL`.

### 2026-12-25 — Cloudflare Pages (`tradelens-app.pages.dev`), Privacy Clean-Up & Universal Brokerage CSV (Commit `3db9b55` · Pages deploy `1aaa8791`)
- Deployed same-origin full-stack app to `https://tradelens-app.pages.dev` (zero personal username in URL, code, headers, or network requests).
- Stored `OPENROUTER_API_KEY` as encrypted `secret_text` on `tradelens-app`.
- Removed `makkawy100` references from `js/config.js`, `js/services/ai.js`, `js/services/marketData.js`, and `_headers`.
- Fixed Chrome `[DOM] Password field is not contained in a form` console warning by wrapping `#profileApiKeyInput` in `<form>` (`index.html`).
- Upgraded `js/utils.js`, `js/csv.js`, `js/engine.js`, and `js/config.js` for universal brokerage compatibility (9/9 formats verified): added preamble/footer skipping, IBKR multi-section extraction, Arabic-Indic date/number conversion, file-wide `MM/DD` vs `DD/MM` detection, multi-fee column summing, `Cancelled` order skipping, `Total Qty` exclusion from `Total`, and closer-match fee convention resolution.

### 2026-12-25 — Initial GitHub & Workers Deployment (Commits `3262eca`, `f56d0c3`)
- Refactored original single-file HTML into clean zero-build modular architecture in `d:\agyworkspace\tradelens\`.
- Removed hardcoded OpenRouter API key, fixed all XSS vectors (`escapeHtml`/`textContent`), fixed hidden sub-page / stuck dropzone layout bugs, implemented strict FIFO lot matching, added multi-currency switcher (`EGP` default), 1-click Demo Statement, synced Open Positions live Unrealized PNL, sortable/searchable tables, Habits streak/adherence stats, Notes search & inline edit, JSON backup export, leak-free custom dropdowns, and full persisted EN/AR RTL translations.
- Fixed European decimal comma bug in `parseNumber()`, KPI card text crowding (`css/pages.css`), and hidden-tab Chart.js sizing (`resizeAllCharts()`).
- Published `https://github.com/makkawy100/tradelens` and enabled GitHub Pages (`https://makkawy100.github.io/tradelens/`).
