# TradeLens — Portfolio Analytics & Trading Journal

A clean, modular, bilingual (**English / Arabic RTL**) portfolio tracker and trading journal with **strict FIFO lot matching**, interactive Chart.js analytics, live EGX prices, gold vs. bank certificate benchmarks, branded PDF exports, and optional AI insights.

Zero build step required — pure HTML5, CSS3, and native ES Modules.

---

## Features

- **Strict FIFO Lot Matching:** Queues buy lots accurately, handles partial fills, tracks realized gross/net PNL without double-counting fees, and estimates cash balance when a CSV lacks a balance column.
- **Robust CSV Import:** RFC-4180 parser (quoted numbers, UTF-8 BOM, `,` / `;` / `\t` auto-detection, `DD/MM/YYYY` & ISO dates, saved custom column mapping modal).
- **1-Click Demo Mode:** Built-in `sample-statement.csv` so visitors can explore immediately.
- **Multi-Currency Support:** `EGP`, `USD`, `EUR`, `SAR`, `AED` synced consistently across KPIs, charts, Savings FX conversion, and PDF reports.
- **Complete Analytics Suite:** Holding period vs. ROI scatter, Win/Loss polar chart, Period Profit, Wealth vs. Net Deposits, **TWR**, **MWR / XIRR** (Newton-Raphson + bisection fallback), Cumulative Fee/Profit Ratio, Asset PNL, Fees vs. Gross Profit, and HiDPI Sparklines.
- **Sortable & Searchable Tables:** Filter completed round trips by symbol or status (`All / Closed / Partial`), sort columns, and toggle full history.
- **Open Positions Live Sync:** Allocation weight bars, live prices, and Unrealized PNL synced across Open Positions, Transactions, KPIs, and Greeting Hero.
- **Trading Discipline & Notes:** Daily habit tracker with streak/adherence stats and freeform notes with search & inline edit.
- **Security First:** Zero hardcoded API keys, strict XSS protection across all dynamic rendering, Content Security Policy (`_headers`), and server-side proxy functions (`functions/api/`).

---

## Project Structure

```text
tradelens/
├── index.html
├── favicon.svg
├── assets/logo.svg
├── css/
│   ├── variables.css
│   ├── layout.css
│   ├── components.css
│   └── pages.css
├── js/
│   ├── config.js
│   ├── i18n.js
│   ├── utils.js
│   ├── csv.js
│   ├── engine.js
│   ├── charts.js
│   ├── pdf.js
│   ├── app.js
│   ├── services/ (ai.js, marketData.js)
│   ├── ui/       (dropdown.js, modal.js, render.js, toast.js)
│   └── pages/    (habits.js, notes.js, profile.js, savings.js)
├── functions/api/
│   ├── ai.js       # Cloudflare Pages proxy for OpenRouter (secret env var)
│   └── price.js    # Cloudflare Pages proxy for live EGX prices
├── _headers        # CSP & security headers
├── wrangler.toml   # Cloudflare Pages config
└── sample-statement.csv
```

---

## Live Deployment (Free Tier)

- **Frontend (GitHub Pages):** https://makkawy100.github.io/tradelens/
- **API Proxy (Cloudflare Workers):** https://tradelens-api.makkawy100.workers.dev
  - `GET /health` — service status & whether `OPENROUTER_API_KEY` is configured
  - `GET /api/price?symbol=COMI` — live EGX stock price proxy (Yahoo Finance `.CA` JSON with TradingView fallback)
  - `POST /api/ai` — OpenRouter free-model proxy reading `OPENROUTER_API_KEY` from Cloudflare Worker Secrets

To activate server-side AI insights, open **Cloudflare Dashboard → Workers & Pages → `tradelens-api` → Settings → Variables and Secrets** and add a **Secret** named `OPENROUTER_API_KEY` with your fresh key from [openrouter.ai/keys](https://openrouter.ai/keys).

---

## Deploy for Free on Cloudflare Pages (Alternative Single-Origin Setup)

Cloudflare Pages gives you **free unlimited static bandwidth**, HTTPS on `*.pages.dev`, zero cold-start sleep, AND **free serverless Functions** (`functions/api/ai.js` + `functions/api/price.js`) so your OpenRouter API key stays completely secret.

### Method A — GitHub + Cloudflare Pages (Enables `/api/ai` & `/api/price`)

1. **Rotate your old OpenRouter API key first** at [openrouter.ai/keys](https://openrouter.ai/keys) and generate a fresh key.
2. Create a free repository on [github.com](https://github.com/new) named `tradelens` and upload all files inside this `tradelens/` folder (via **Add file → Upload files** in the browser, or with Git/GitHub Desktop).
3. Go to the [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → select `tradelens`.
4. Build settings:
   - **Framework preset:** `None`
   - **Build command:** *(leave blank)*
   - **Build output directory:** `/` *(or leave blank)*
5. Click **Save and Deploy**. Your app is live at `https://tradelens.pages.dev` (or assigned subdomain) in ~30 seconds!
6. To enable AI securely: in your project → **Settings** → **Variables and Secrets** → add:
   - Type: **Secret**
   - Variable name: `OPENROUTER_API_KEY`
   - Value: *(your new OpenRouter key)*
   - Redeploy once from **Deployments → Retry deployment**.

### Method B — Instant Static Drag-and-Drop (60 Seconds, No Git Needed)

1. Go to [app.netlify.com/drop](https://app.netlify.com/drop) (or Cloudflare Pages → **Direct Upload**).
2. Drag the `tradelens/` folder onto the page.
3. Done! To use AI features on a static-only host, open **Profile → AI Configuration** inside TradeLens and paste your personal OpenRouter key (stored only in your browser).

---

## Local Preview

Because ES Modules require HTTP (not `file://`), serve the folder with any static server:
- VS Code **Live Server** extension (right-click `index.html` → *Open with Live Server*), or
- `npx wrangler pages dev .` (if Node.js is installed; also runs `functions/api/` locally using a gitignored `.dev.vars` file containing `OPENROUTER_API_KEY=...`).

---

## Security Notes

- Never commit `.dev.vars`, `.env`, or API keys to GitHub.
- All CSV processing, notes, and habit logs stay strictly in browser `localStorage`.
- The JSON backup export in **Profile** intentionally excludes any locally entered API key.
