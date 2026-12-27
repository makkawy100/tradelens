# Unified EGX Symbol Dataset

Canonical symbol/ISIN reference shared between **TradeLens** and **OpenBar EGX (Android)**.

## Files

- `egx_symbols_unified.json` — structured JSON with `schema_version`, `counts`, `rules`, and `symbols[]` (147 KB).
- `egx_symbols_unified.csv` — flat CSV export with the same 354 rows (55 KB).

Generated from `openbar-egx/data/egx_symbols.json` (331 EGX equities), `openbar-egx/data/indices.json` (23 indices/extras), and `egx-signals/config/watchlist.txt` (41 TradeLens watchlist tickers) via:

```bash
python3 openbar-egx/data/build_unified_dataset.py
```

## Snapshot Counts (2026-12-27)

| Metric | Count |
| --- | ---: |
| Total rows | 354 |
| EGX stocks | 331 |
| EGX stocks with ISIN | 309 |
| EGX stocks with Arabic name | 312 |
| Yahoo daily OK (`{ticker}.CA`) | 211 |
| Yahoo intraday OK (`{isin}.CA`, 15m) | 244 |
| Yahoo 1m OK (`{isin}.CA`) | 238 |
| TradeLens watchlist matched | 41 / 41 |
| Indices & extras (incl. 9 failed candidates) | 23 |

## Yahoo Finance Data Rules

1. **Intraday (`1m`/`5m`/`15m`/`60m`) requires `{isin}.CA`.** `{ticker}.CA` only returns daily/weekly history and may report stale `meta.regularMarketPrice`.
2. **Daily/weekly history uses `{ticker}.CA`**, falling back to aggregating `{isin}.CA` 60m bars in `Africa/Cairo` time for the 44 intraday-only stocks and EGX indices (`^CASE30`, `^EGX70EWI.CA`, `^EGX100EWI.CA`).
3. **Coverage checks must use `range=5d` or wider.** `range=1d` returns 0 bars for 6 active illiquid symbols (`ALXD`, `CFGH`, `MISR`, `MKIT`, `NBCC`, `POCO`).
4. **Frozen-series guard:** if a ticker's last 60 candles share the same close, treat it as frozen and rebuild daily from ISIN hourly bars (e.g., `ORAS` — `ORAS.CA` daily can appear stale around 71.05 while `EGS95001C011.CA` 15m reflects ~738.00).
