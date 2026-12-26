"""Generate the static site in site/ from live daily bars.

The page and its data are generated here, not served by a running server: the
export writes index.html with the payload inlined plus data.json, so the site
works on any static host with no backend, no key and no token.
"""
from __future__ import annotations

import argparse
import html as html_lib
import json
import os
import re
import shutil
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

from egxsignals import engine, market
from egxsignals.config import BASE_DIR, CAIRO, DISCLAIMER_AR, INTRADAY_DELAY_MINUTES, MARKET_CLOSE
from egxsignals.indicators import ema
from egxsignals.models import Bar, BarSeries, _as_cairo, _interval_minutes
from egxsignals.providers import MarketData, ProviderError

SITE_DIR = BASE_DIR / "site"
CHART_BARS = 130
_PLACEHOLDER_RE = re.compile(r"__DATA_JSON__|__DISCLAIMER__|__GENERATED_AT__")


def safe_json_for_script(payload: dict) -> str:
    """Serialize payload as strict JSON safe to embed inside JS / <script> tags."""
    raw = json.dumps(payload, ensure_ascii=False, allow_nan=False)
    return (
        raw.replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(content)
        os.chmod(tmp_name, 0o644)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _chart(series, now: datetime | None = None) -> dict:
    bars = series.bars[-CHART_BARS:]
    closes = [b.close for b in series.bars]
    ema20 = ema(closes, 20)[-CHART_BARS:]
    ema50 = ema(closes, 50)[-CHART_BARS:] if len(closes) >= 50 else [None] * len(bars)
    payload = series.to_dict(now)
    bar_dicts = [bar.to_dict() for bar in bars]
    payload.update(
        {
            "bars": bar_dicts,
            "ema20": [
                {"time": bd["time"], "value": round(value, 4)}
                for bd, value in zip(bar_dicts, ema20)
                if value is not None
            ],
            "ema50": [
                {"time": bd["time"], "value": round(value, 4)}
                for bd, value in zip(bar_dicts, ema50)
                if value is not None
            ],
        }
    )
    return payload


def _series_from_chart(symbol: str, chart: dict, fallback_now: datetime) -> BarSeries:
    interval = str(chart.get("interval") or "1d")
    interval_mins = _interval_minutes(interval)
    raw_fetched = chart.get("fetched_at")
    fetched_at = _as_cairo(datetime.fromisoformat(raw_fetched)) if raw_fetched else fallback_now
    bars: list[Bar] = []
    for raw in chart.get("bars") or []:
        start = datetime.fromtimestamp(float(raw["time"]), CAIRO)
        if interval_mins >= 24 * 60:
            end = datetime.combine(start.date(), MARKET_CLOSE, tzinfo=CAIRO)
            if end < start:
                end = start
        else:
            end = start + timedelta(minutes=interval_mins)
        bars.append(
            Bar(
                start=start,
                end=end,
                open=float(raw["open"]),
                high=float(raw["high"]),
                low=float(raw["low"]),
                close=float(raw["close"]),
                volume=float(raw.get("volume") or 0.0),
            )
        )
    return BarSeries(
        symbol=symbol,
        interval=interval,
        source=str(chart.get("source") or "yahoo"),
        delay_minutes=int(chart.get("delay_minutes") or 0),
        bars=bars,
        fetched_at=fetched_at,
        note=str(chart.get("note") or ""),
    )


def recompute_from_payload(payload: dict) -> dict:
    """Recompute quotes, signals, freshness, and chart EMAs from stored bars."""
    charts_in = payload.get("charts") or {}
    if not charts_in:
        return payload
    raw_gen = payload.get("generated_at")
    now = _as_cairo(datetime.fromisoformat(raw_gen)) if raw_gen else _as_cairo(None)
    ordered_symbols = [s for s in (payload.get("symbols") or list(charts_in.keys())) if s in charts_in]
    series_list = [_series_from_chart(sym, charts_in[sym], now) for sym in ordered_symbols]
    if not series_list:
        return payload
    quotes = [engine.describe(series, now=now) for series in series_list]
    quotes.sort(key=lambda row: row["symbol"])
    signals = engine.scan(series_list, now=now)
    freshness = MarketData(symbols=[]).freshness_summary_from(series_list, now=now)
    rebuilt = dict(payload)
    rebuilt.update(
        {
            "generated_at": now.isoformat(),
            "generated_at_label": now.strftime("%Y-%m-%d %H:%M"),
            "market": market.status(now),
            "freshness": freshness,
            "symbols": [series.symbol for series in series_list],
            "quotes": quotes,
            "signals": [signal.to_dict() for signal in signals],
            "charts": {series.symbol: _chart(series, now=now) for series in series_list},
        }
    )
    return rebuilt


def build(now: datetime | None = None) -> dict:
    now = _as_cairo(now)
    data = MarketData()
    series_list = []
    failed: list[str] = []

    def fetch(symbol: str):
        try:
            return data.daily(symbol)
        except ProviderError:
            return None

    with ThreadPoolExecutor(max_workers=8) as pool:
        for symbol, series in zip(data.symbols, pool.map(fetch, data.symbols)):
            if series is None:
                failed.append(symbol)
            else:
                series_list.append(series)

    if not series_list:
        raise SystemExit("export failed: no daily series could be fetched")

    quotes = [engine.describe(series, now=now) for series in series_list]
    quotes.sort(key=lambda row: row["symbol"])
    signals = engine.scan(series_list, now=now)
    intraday = data.intraday_status()
    freshness = data.freshness_summary_from(series_list, now=now)
    daily_sources = sorted({s.source for s in series_list})

    payload = {
        "generated_at": now.isoformat(),
        "generated_at_label": now.strftime("%Y-%m-%d %H:%M"),
        "market": market.status(now),
        "sources": {
            "daily": {
                "provider": ",".join(daily_sources) if daily_sources else "yahoo",
                "interval": "1d",
                "delay_minutes": 0,
                "note": "إغلاق يومي",
            },
            "intraday": {
                "provider": intraday["source"],
                "interval": "15m",
                "delay_minutes": INTRADAY_DELAY_MINUTES,
                "available": intraday["available"],
                "reason": intraday["reason"],
            },
        },
        "freshness": freshness,
        "symbols": [series.symbol for series in series_list],
        "failed": failed,
        "quotes": quotes,
        "signals": [signal.to_dict() for signal in signals],
        "timeframes": [
            {"timeframe": "1d", "available": True, "reason": None},
            {"timeframe": "15m", "available": intraday["available"], "reason": intraday["reason"]},
        ],
        "charts": {series.symbol: _chart(series, now=now) for series in series_list},
        "disclaimer": DISCLAIMER_AR,
    }
    return payload


def _freshness(series_list, now: datetime) -> dict:
    now_c = _as_cairo(now)
    candidates = [s.newest for s in series_list if s.newest]
    if not candidates:
        return {"bar_time": None, "bar_time_label": None, "bar_age_minutes": None}
    newest = max(candidates, key=lambda b: _as_cairo(b.end))
    end_c = _as_cairo(newest.end)
    return {
        "bar_time": end_c.isoformat(),
        "bar_time_label": end_c.strftime("%Y-%m-%d %H:%M"),
        "bar_age_minutes": round(max(0.0, (now_c - end_c).total_seconds() / 60.0), 1),
    }


def write_site(payload: dict, out_dir: Path | None = None) -> Path:
    target = Path(out_dir) if out_dir is not None else SITE_DIR
    template = (BASE_DIR / "templates" / "static_index.html").read_text(encoding="utf-8")
    blob = safe_json_for_script(payload)
    replacements = {
        "__DATA_JSON__": blob,
        "__DISCLAIMER__": html_lib.escape(str(payload.get("disclaimer", "")), quote=True),
        "__GENERATED_AT__": html_lib.escape(str(payload.get("generated_at_label", "")), quote=True),
    }
    rendered = _PLACEHOLDER_RE.sub(lambda m: replacements[m.group(0)], template)

    target.mkdir(parents=True, exist_ok=True)
    _atomic_write_text(target / "index.html", rendered)
    _atomic_write_text(target / "data.json", json.dumps(payload, ensure_ascii=False, indent=1, allow_nan=False))
    _atomic_write_text(target / "data.js", f"window.__DATA__ = {blob};\n")

    static_dst = target / "static"
    static_dst.mkdir(parents=True, exist_ok=True)
    for name in ("style.css", "static_app.js"):
        src = BASE_DIR / "static" / name
        if src.exists():
            shutil.copyfile(src, static_dst / name)
    vendor_src = BASE_DIR / "static" / "vendor"
    if vendor_src.exists():
        vendor_dst = static_dst / "vendor"
        vendor_dst.mkdir(parents=True, exist_ok=True)
        for path in vendor_src.glob("*.js"):
            shutil.copyfile(path, vendor_dst / path.name)
    return target / "index.html"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the static EGX signals site")
    parser.add_argument("--out", default=str(SITE_DIR))
    parser.add_argument(
        "--from-json",
        default=None,
        help="Rebuild HTML/data.js/static assets from an existing validated data.json, recomputing indicators and signals from stored bars",
    )
    args = parser.parse_args(argv)

    out_dir = Path(args.out)
    if args.from_json:
        payload = recompute_from_payload(json.loads(Path(args.from_json).read_text(encoding="utf-8")))
    else:
        payload = build()
    out = write_site(payload, out_dir=out_dir)
    print(
        f"site written: {out}\n"
        f"  symbols: {len(payload.get('symbols', []))} (failed: {len(payload.get('failed', []))})\n"
        f"  newest bar: {payload.get('freshness', {}).get('bar_time_label')} "
        f"(age {payload.get('freshness', {}).get('bar_age_minutes')} min)\n"
        f"  signals: {len(payload.get('signals', []))}\n"
        f"  size: {sum(p.stat().st_size for p in out_dir.rglob('*') if p.is_file()) / 1024:.0f} KB"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
