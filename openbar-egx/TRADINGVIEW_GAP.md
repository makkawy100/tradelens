# TradingView study → gap analysis (2026-12-27)

## How TradingView itself was studied (exact commands)
Tool: `~/workspace/craft-anything/bin/craft-anything-cli` v0.8.0, driving
blood-browser's CDP server (`blood-browser serve --cdp --port=9222`, proxied
egress) because the tool's own browser engine (Chromium) is not installed —
`web-site-capture` failed with `engine_missing`, and `web-browser-connect
--launch` is refused in clean-room mode. Public pages only, no login.

Commands run:
1. `craft-anything-cli --deep web-browser-connect --cdp-endpoint http://127.0.0.1:9222` → connected (Chrome/151 protocol 1.3).
2. `craft-anything-cli --deep web-pages-list --cdp-endpoint http://127.0.0.1:9222` → 0 targets; page created via CDP `/json/new` to `tradingview.com/chart/?symbol=EGX:COMI`.
3. `craft-anything-cli --deep --allow-run web-walkthrough-record --json=@walk2.json` (wait + screenshot + accessibility) → chart screenshot `tv-study/tv-chart-1.png`, full accessibility tree (toolbar/drawing-tool names, OHLC legend values).
4. Same walkthrough to `tradingview.com/symbols/EGX-COMI/` → `tv-study/tv-symbol-0.png` (symbol page: header, tabs, area chart, range selector, peers).
5. Same walkthrough to `chart/?symbol=NASDAQ:AAPL`, click role=button name="Change symbol" → `tv-study/tv-search-3.png` (symbol search dialog: search field, category chips All/Stocks/Funds/Futures/Forex/Crypto/Indices/Bonds/Economy/Options, Clear).
6. `web-site-capture` attempted → `engine_missing` (needs its own Chromium). Dark theme via `?theme=dark` rendered blank in this browser; dark palette taken from TV's known dark theme + our v5.

## What TradingView chart UI actually looks like (observed)
- Left vertical drawing toolbar (~52px, icon-only, grouped with separators):
  Cross/Cursors, Trendline/Trend tools, Fib retracement/Gann+Fib, XABCD
  Patterns, Long position/Forecasting+measurement, Brush/Geometric shapes,
  Text/Annotation, Icon/Icons, AI range, Measure, Zoom in, Magnet,
  Keep drawing, Lock, Hide, Remove objects (trash at bottom).
- Legend top-left inside chart: symbol logo + "Name · 1D · EGX", market-status
  chip (Closed / 15 min delayed / Get real-time), then OHLC inline
  `O127.75 H128.39 L127.20 C127.61 −0.14 (−0.11%)` colored by direction;
  below it SELL/BUY quote boxes (red/blue outlined) and indicator legend rows
  ("Vol 353.11K" with hide/settings/remove on hover).
- Chart: teal (#089981) / red (#F23645) candles, dotted grid, right price
  scale with dashed last-price line + colored last-price label (127.61),
  volume pane at bottom with its own label, bottom time scale (Aug/Sep/Oct…),
  bottom-right clock + timezone + scale mode (TRD), range shortcuts row
  (1D 5D 1M 3M 6M YTD 1Y 5Y All) bottom-left.
- Right sidebar: icon rail (Watchlist/details/news, Alerts, Object tree,
  AI Copilot, Screeners, Calendars, Community, Notifications, Chats,
  Products, Help) + Watchlist panel: header "Watchlist ▾ + ⛶ ⋯", columns
  Symbol/Last/Chg/Chg%, collapsible sections (INDICES/STOCKS/FUTURES),
  rows = logo + ticker + last + chg + chg% colored; below it symbol details
  card (logo, ticker, name, exchange chip, big price + currency + change,
  "At close…", news card, Key stats: volume/market cap/dividend yield/P/E).
- Symbol search: centered modal, big search field, category chips row,
  results list.
- Symbol page: breadcrumb, big name, ticker/exchange/status chips, big price,
  tabs (Overview/Financials/Filings/News/Community/Technicals/Forecasts/
  Seasonals/ETFs), area chart with Prev-close dashed line + last label,
  range pills with % under each (1 day −0.11%, 5 days 0.89%, …), peers.

## Gap: our v5 vs TradingView
| Area | TradingView | v5 | v6 fix |
|---|---|---|---|
| Drawing toolbar | left vertical icon rail, grouped | bottom sheet list | left vertical rail on chart screen |
| Top toolbar | symbol search, interval, chart type, indicators, compare, layout, settings | title+price header, pills | TV-style top toolbar row |
| Legend | inside chart top-left, OHLC inline + status chip | separate header lines | legend overlay inside chart |
| Watchlist | right panel, sections, Last/Chg/Chg% columns | full screen list | right panel (collapsible) + keep screen |
| Right rail | icon tabs (watchlist/alerts/…) | bottom nav | right icon rail in landscape / panel tabs |
| Symbol search | modal + category chips | markets screen search | modal dialog with chips |
| Indicators dialog | searchable list, categories | bottom sheet toggles | dialog with search + categories |
| Range shortcuts | 1D 5D 1M 3M 6M YTD 1Y 5Y All bottom-left | timeframe pills only | add range row |
| Clock/countdown | bottom-right clock, bar countdown on scale | none | clock + countdown label |
| Details card | price, stats under watchlist | header stats line | details section in right panel |
| Colors | #131722 bg dark, #089981/#F23645 candles, #2962FF accent | close already | align exact hexes |

## Honest non-goals (free, no keys)
Pine Script/strategy tester, real-time EGX feed (Yahoo delayed), news/
fundamentals data, cloud sync, broker trading, community/ideas, screeners
with fundamentals. Layout/UX parity only.
