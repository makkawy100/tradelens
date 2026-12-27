# EGX Symbol Data Report

Generated 2026-12-27 (Sunday, EGX trading day; checks run ~19:00 EET, after the 14:30 close).
Yahoo endpoint: `https://query1.finance.yahoo.com/v8/finance/chart/{symbol}` with a browser User-Agent, no key.
Verification: daily = `TICKER.CA?range=5d&interval=1d`; intraday = `ISIN.CA?range=5d&interval=15m`;
1-minute = `ISIN.CA?range=1d&interval=1m`. A symbol counts as OK only if it returned >=1 bar with a non-null close.
935 Yahoo requests for EGX symbols (6 parallel), plus index/extra checks. No 429s encountered.

## Counts

- Total EGX symbols in files: **331**
- Yahoo daily OK (TICKER.CA): **211**
- Yahoo intraday OK (ISIN.CA, 15m): **244**
- Yahoo 1m OK (ISIN.CA): **238**
- Both daily + intraday: 200
- Daily only: 11 — BIDI, CCAPP, DCCC, DEIN, EPPK, GPPL, ICLE, MEGM, NDRL, SEIGA, SPHT
- Intraday only (ticker daily 404/empty, ISIN intraday works): 44 — ACAP, ACTF, ADRI, AIDC, AIH, AIHC, ALXD, AMII, BONY, BQDC, CPME, CRST, DGTZ, EGX30ETF, FCMD, GGRN, GOUR, GPIM, GTEX, GTWL, HALN, HBCO, KASABF, KORA, KRDI, MKIT, MLIC, NAPR, NARE, NBCC, PHGC, POCO, QNBE, TANM, TAQA, TWSA, TYCN, UBEE, UPMS, UTOP, VALU, VERT, VLMR, VLMRA
- Neither works on Yahoo: 76 — ACFR, ACRO, AGIG, AIND, AIVCB, ALEX, ALRA, ANCC, ANFI, APPC, APPF, AREHA, ARVA, AUTO, BCAP, CID, CILB, CIRF, DCRC, DIFC, EDBM, EEP, EEPM, EFAC, EGCN, EGOT, EGOTH, EGWA, EITP, EKHOA, ELAB, ENHD, ENPI, ESAC, ESRS, GEOS, GROV, GTHE, HAVC, HCFI, HDST, IRAX, KNGC, LKGP, MATD, MEDP, MITR, MMHC, NAMI, NBKE, NCGC, NFCI, NIRE, NMIN, OCAP, ORMT, PACH, PIOH, PMSC, QNBA, RMTV, SIDC, SIEG, SIMO, SINA, SLAR, SMPP, SNFI, SPRK, SRWA, SUCE, TORA, TOUR, UASG, WATP, YAYT
- With ISIN: 309; without ISIN: 22 — AGIG, AIND, AIVCB, ALRA, ANFI, AREHA, ARVA, AUTO, BCAP, CILB, CIRF, EDBM, EKHOA, ESRS, MATD, MEDP, ORMT, PIOH, QNBA, SEIGA, SRWA, UASG
- With Arabic name: 312; without: 19 — AGIG, AIND, AIVCB, ANFI, AREHA, ARVA, AUTO, BCAP, CILB, CIRF, EDBM, EKHOA, ESRS, MATD, MEDP, ORMT, PIOH, QNBA, SRWA

## Sources (union, deduplicated by ticker)

- TradingView Egypt scanner (`scanner.tradingview.com/egypt/scan`, columns name/description/isin): 299 stocks with English name + ISIN. Primary source.
- AnalyzerPro company directory (analyzerpro.pro/platform/company.php): 303 companies with Arabic names; 11 tickers not in TradingView were added, and ISINs for those were taken from their AnalyzerPro company pages / EGX disclosures where present.
- Estesmarak (estesmarak.com/companies/): 268 Arabic names (cross-check / Arabic fill); added EGX30ETF.
- StockAnalysis (stockanalysis.com/list/egyptian-stock-exchange/): 233 stocks, English names cross-check.
- StockSummer (app.stocksummer.com/market/stocks/egx): 277 stocks; 20 tickers not in any other source were added (several are renamed/delisted lines, e.g. AUTO, QNBA, ESRS, PIOH, SRWA — their Yahoo flags show whether they still work).
- EGX official site (egx.com.eg) was bot-walled (returned a challenge page, no data), so it could not be scraped directly. Rights issues (e.g. CCAP_r2, DEIN_r1) seen on Estesmarak were excluded.

Per-row provenance is in the `source` field of egx_symbols.json.

## Alias / rename notes (sourced, not invented)

- TradingView lists 9 companies under ISIN-form symbols; they were mapped to their Reuters tickers from AnalyzerPro/StockSummer by exact company-name match: ACRO, DIFC, ESAC, FCMD, NIRE, ENHD, EGCN, MKIT, SLAR.
- Duplicate-alias pairs kept as separate rows (both sourced; Yahoo flags decide usability): AIH/AIHC, EEP/EEPM, EGOTH/EGOT, LKGP/HCFI, CID/SIDC, AIFI/ALRA, SEIG/SEIGA (USD line), CCAP/CCAPP (preferred shares, ISIN EGS73541P048 per EGX disclosure).
- HAVC was renamed to GROV in Aug 2026 (both rows present; GROV is the current one).
- Legacy tickers EKHO.CA and MNHD.CA retested 2026-12-27: still 404 (not in files; EKHOA is present from StockSummer and also fails). AUTO.CA and QNBA.CA are in the files from StockSummer and fail daily; current equivalents GBCO and QNBE are present (QNBE daily ticker 404s but its ISIN intraday works).
- EGX30ETF: ticker form EGX30ETF.CA 404s; ISIN EGS69491M015.CA (from Yahoo search API) returns intraday bars (15m=83, 1m=86).

## How Yahoo EGX data actually behaves (important for the app)

- Daily/weekly history: use `TICKER.CA` (interval=1d/1wk). Closes are correct and current (COMI.CA 1mo/1d last close 127.75 on 2026-12-24), BUT `meta.regularMarketPrice` on the ticker form is stale/wrong (COMI.CA meta said 81.2). Do not display meta price for .CA tickers; use last close.
- Intraday (1m/5m/15m/60m): use `ISIN.CA`. Verified for COMI ISIN: 1m, 5m (261 bars/5d), 15m (90/5d), 60m all work, prices match the live session. `TICKER.CA` intraday is useless (COMI.CA 15m returned daily bars; 1m returned 0).
- `ISIN.CA` with interval=1d/1wk returns only 1 bar even at range=2y — never use ISIN form for daily history.
- For the 44 intraday-only symbols (incl. QNBE, BQDC, TAQA, VLMR, MLIC, UBEE) there is no Yahoo daily history via ticker; workaround verified on COMI/QNBE ISINs: `ISIN.CA?range=1y&interval=60m` returns ~1,185 hourly bars, which can be aggregated into daily candles (~1 year). Same trick works for the EGX indices (below).
- 1m works for all 9 previously known ISINs:
- COMI (EGS60121C018.CA): daily=True, 15m bars=90, 1m bars=237
- SWDY (EGS3G0Z1C014.CA): daily=True, 15m bars=90, 1m bars=206
- TMGH (EGS691S1C011.CA): daily=True, 15m bars=90, 1m bars=250
- ETEL (EGS48031C016.CA): daily=True, 15m bars=90, 1m bars=248
- HRHO (EGS69101C011.CA): daily=True, 15m bars=90, 1m bars=157
- FWRY (EGS745L1C014.CA): daily=True, 15m bars=90, 1m bars=224
- ORAS (EGS95001C011.CA): daily=True, 15m bars=90, 1m bars=254
- PHDC (EGS655L1C012.CA): daily=True, 15m bars=90, 1m bars=174
- EGAL (EGS3E181C010.CA): daily=True, 15m bars=90, 1m bars=246
- 6 symbols have 15m bars but no 1m bars today: ALXD, CFGH, MISR, MKIT, NBCC, POCO (illiquid / no trades today). MKIT.CA daily returned HTTP 200 with 0 bars in 5d.
- Daily failures are almost all HTTP 404 (119 of 331 tickers); intraday ISIN failures: 59 of 308 ISINs 404, 6 returned 200 with 0 bars (DEIN, GPPL, ICLE, SIMO, SPHT, TOUR).

## Indices and extras (see indices.json for bar counts)

- EGX30: `^CASE30` works intraday (15m=90, 1m=256) but daily interval returns only 1 bar at any range — aggregate 60m for daily history (3mo/60m=320 bars verified).
- EGX70: `^EGX70EWI.CA` works (15m=90, 1m=256, last 16717.40). EGX100: `^EGX100EWI.CA` works (15m=90, 1m=256, last 22357.80). Both found via Yahoo's search API; same 1-bar daily limitation.
- Do NOT exist on Yahoo (404): ^EGX30, ^EGX70, ^CASE70, ^EGX100, ^CASE100, ^EGX70EWI (no suffix), ^EGX30EWI, EGX30.CA, EGX70.CA.
- ^GSPC, ^IXIC, ^DJI: daily + 15m + 1m all work.
- GC=F, CL=F: daily + 15m work; 1m range=1d returned 0 bars (Sunday, futures closed — retest on a weekday before concluding).
- EGP=X: daily works; intraday sparse/stale (15m last bar 2026-12-25, 1m only 3 bars).
- BTC-USD, ETH-USD, AAPL, NVDA, TSLA: daily + 15m + 1m all work.

## Files

- egx_symbols.json — 331 rows: ticker, name_en, name_ar, isin, yahoo_daily, yahoo_intraday, yahoo_1m, source.
- SymbolData.java.txt — same rows as `TICKER|English Name|Arabic Name|ISINorEmpty|daily(0/1)|intraday(0/1)`, one per line, no quotes or pipes inside fields.
- indices.json — indices/extras with bar counts and notes, including failed candidates.

## Gaps / honesty notes

- Arabic names missing for 19 mostly delisted/renamed StockSummer-only tickers (listed above); English names for analyzer-only rows came from StockSummer/StockAnalysis/EGX disclosures.
- ISIN missing for 22 tickers (mostly StockSummer-only legacy lines plus SEIGA, UASG); no ISIN was guessed.
- The union includes some delisted/renamed lines on purpose, flagged by yahoo_daily/yahoo_intraday = false; filter on those flags for the app's default list. 244 symbols have at least intraday, 211 have daily.
- Verification is a snapshot on 2026-12-27; illiquid symbols can flip between 0-bar and OK depending on recent trades.
