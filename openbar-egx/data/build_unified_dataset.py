#!/usr/bin/env python3
"""Build the unified EGX + indices/extras symbol dataset for TradeLens and OpenBar EGX.

Zero external dependencies (Python 3 stdlib only).
Reads:
  - openbar-egx/data/egx_symbols.json   (331 EGX stocks with EN/AR names + ISINs)
  - openbar-egx/data/indices.json       (23 indices, commodities, FX, crypto, US)
  - egx-signals/config/watchlist.txt    (41 active TradeLens watchlist tickers)

Writes:
  - data/egx_symbols_unified.json
  - data/egx_symbols_unified.csv
"""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EGX_PATH = ROOT / "openbar-egx" / "data" / "egx_symbols.json"
INDICES_PATH = ROOT / "openbar-egx" / "data" / "indices.json"
WATCHLIST_PATH = ROOT / "egx-signals" / "config" / "watchlist.txt"
OUT_DIR = ROOT / "data"
OUT_JSON = OUT_DIR / "egx_symbols_unified.json"
OUT_CSV = OUT_DIR / "egx_symbols_unified.csv"

VERIFIED_AT = "2026-12-27"

INDEX_TYPES = {
    "^CASE30": "egx_index",
    "^EGX70EWI.CA": "egx_index",
    "^EGX100EWI.CA": "egx_index",
    "^GSPC": "us_index",
    "^IXIC": "us_index",
    "^DJI": "us_index",
    "GC=F": "commodity",
    "CL=F": "commodity",
    "EGP=X": "fx",
    "BTC-USD": "crypto",
    "ETH-USD": "crypto",
    "AAPL": "us_stock",
    "NVDA": "us_stock",
    "TSLA": "us_stock",
}

CSV_FIELDS = [
    "ticker",
    "isin",
    "name_en",
    "name_ar",
    "type",
    "in_tradelens_watchlist",
    "yahoo_daily",
    "yahoo_intraday",
    "yahoo_1m",
    "source",
    "verified_at",
    "note",
]

RULES = [
    "Intraday (1m/5m/15m/60m) for EGX equities requires {isin}.CA; {ticker}.CA returns daily/weekly only or stale meta.regularMarketPrice.",
    "Daily/weekly history for EGX equities uses {ticker}.CA except where daily is frozen or missing (44 intraday-only symbols + EGX indices); aggregate {isin}.CA 60m bars in Africa/Cairo time as fallback.",
    "Coverage checks must use at least range=5d; range=1d returns 0 bars for 6 active illiquid symbols (ALXD, CFGH, MISR, MKIT, NBCC, POCO).",
    "Frozen-series guard: if a ticker's last 60 candles share the same close, treat it as frozen and rebuild daily from ISIN hourly bars (e.g., ORAS).",
]


def load_watchlist() -> set[str]:
    if not WATCHLIST_PATH.exists():
        return set()
    return {
        line.strip().upper()
        for line in WATCHLIST_PATH.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    }


def classify_index(symbol: str, name_en: str) -> str:
    if symbol in INDEX_TYPES:
        return INDEX_TYPES[symbol]
    if "(candidate)" in name_en.lower():
        return "egx_index_candidate"
    return "other"


def build_rows() -> list[dict]:
    watchlist = load_watchlist()
    egx_stocks = json.loads(EGX_PATH.read_text(encoding="utf-8"))
    indices = json.loads(INDICES_PATH.read_text(encoding="utf-8"))

    rows: list[dict] = []
    seen: set[str] = set()

    for s in egx_stocks:
        ticker = s["ticker"].strip().upper()
        if ticker in seen:
            continue
        seen.add(ticker)
        isin = (s.get("isin") or "").strip().upper()
        note = s.get("note") or ""
        yahoo_daily = bool(s.get("yahoo_daily"))
        yahoo_intraday = bool(s.get("yahoo_intraday"))
        yahoo_1m = bool(s.get("yahoo_1m"))
        if ticker == "ORAS":
            yahoo_daily = False
            note = (
                "ORAS.CA ticker daily is frozen/stale (~71.05) — marked yahoo_daily=false. "
                "Use EGS95001C011.CA 15m/60m intraday (~738.00). Verified 2026-12-27."
            )
        rows.append(
            {
                "ticker": ticker,
                "isin": isin,
                "name_en": (s.get("name_en") or "").strip(),
                "name_ar": (s.get("name_ar") or "").strip(),
                "type": "egx_stock",
                "in_tradelens_watchlist": ticker in watchlist,
                "yahoo_daily": yahoo_daily,
                "yahoo_intraday": yahoo_intraday,
                "yahoo_1m": yahoo_1m,
                "source": (s.get("source") or "").strip(),
                "verified_at": VERIFIED_AT,
                "note": note,
            }
        )

    for idx in indices:
        symbol = (idx.get("symbol") or idx.get("ticker") or "").strip()
        if not symbol or symbol in seen:
            continue
        seen.add(symbol)
        name_en = (idx.get("name_en") or "").strip()
        rows.append(
            {
                "ticker": symbol,
                "isin": "",
                "name_en": name_en,
                "name_ar": (idx.get("name_ar") or "").strip(),
                "type": classify_index(symbol, name_en),
                "in_tradelens_watchlist": False,
                "yahoo_daily": bool(idx.get("yahoo_daily")),
                "yahoo_intraday": bool(idx.get("yahoo_intraday")),
                "yahoo_1m": bool(idx.get("yahoo_1m")),
                "source": "openbar-indices",
                "verified_at": VERIFIED_AT,
                "note": (idx.get("note") or "").strip(),
            }
        )

    return rows


def main() -> None:
    rows = build_rows()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    egx_rows = [r for r in rows if r["type"] == "egx_stock"]
    counts = {
        "total": len(rows),
        "egx_stocks": len(egx_rows),
        "egx_with_isin": sum(1 for r in egx_rows if r["isin"]),
        "egx_with_arabic": sum(1 for r in egx_rows if r["name_ar"]),
        "egx_yahoo_daily": sum(1 for r in egx_rows if r["yahoo_daily"]),
        "egx_yahoo_intraday": sum(1 for r in egx_rows if r["yahoo_intraday"]),
        "egx_yahoo_1m": sum(1 for r in egx_rows if r["yahoo_1m"]),
        "tradelens_watchlist_matched": sum(1 for r in egx_rows if r["in_tradelens_watchlist"]),
        "indices_and_extras": len(rows) - len(egx_rows),
    }

    payload = {
        "schema_version": 1,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "verified_at": VERIFIED_AT,
        "counts": counts,
        "rules": RULES,
        "symbols": rows,
    }

    OUT_JSON.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    with OUT_CSV.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=CSV_FIELDS)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)

    print("Generated:", OUT_JSON.relative_to(ROOT), "and", OUT_CSV.relative_to(ROOT))
    print("Counts:", json.dumps(counts))


if __name__ == "__main__":
    main()
