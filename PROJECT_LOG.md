# TradeLens — Project Log & Living Documentation

> **Maintenance Rule:** Update this file every time a code change, bug fix, configuration update, or deployment is made to TradeLens. Never put real API keys, tokens, or private CSV data in this file.

---

## Live Deployments

- **Production (Cloudflare Pages):** https://tradelens-app.pages.dev *(no personal username in URL; same-origin `_worker.js`)*
  - `GET /health` → service & AI configuration status
  - `GET /api/price?symbol=<TICKER>` → live EGX & US stock quotes
  - `POST /api/ai` → OpenRouter free-model proxy using encrypted `OPENROUTER_API_KEY` secret
- **Source Repository (GitHub):** https://github.com/makkawy100/tradelens
- **GitHub Pages Mirror:** https://makkawy100.github.io/tradelens/ *(static only; AI requires user-supplied key in Profile)*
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
├── _headers                      # CSP & security headers
├── wrangler.toml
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
- [ ] **Savings gold feed:** `xaus.com` timed out during one check — consider adding a live fallback gold spot API if gold prices show unavailable in the browser.
- [ ] **Optional cleanup:** Delete the superseded standalone `tradelens-api` Cloudflare Worker (all traffic now runs same-origin on `tradelens-app.pages.dev`).
- [ ] **Visual re-check:** Eyeball the tightened KPI card font scaling (`pages.css`) and Analytics chart resizing on desktop/mobile.

---

## Changelog

### 2026-12-25 — `PROJECT_LOG.md` created
- Added this living documentation file in the project root to track architecture, config, tests, deployments, open items, and every future change.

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
