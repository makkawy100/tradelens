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
from egxsignals.providers import MarketData, ProviderError, tradingview

SITE_DIR = BASE_DIR / "site"
CHART_BARS = 130
PRICE_DIFF_THRESHOLD = 0.002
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


def apply_live_overlay(
    payload: dict,
    series_list: list[BarSeries],
    tv_quotes: dict[str, dict] | None = None,
    fetched_at: datetime | None = None,
) -> dict:
    """Attach data-quality flags and overlay TradingView Egypt quotes/indicators.

    Historical bars in ``charts[sym]['bars']`` are preserved verbatim (never
    fabricated). When a symbol is frozen (``stale_feed``), has an unadjusted
    split cliff (``possible_split``), or differs from TradingView by > 0.2%,
    the quote row and indicator summary are overlaid from TradingView with an
    explicit Arabic warning and ``price_source='tradingview'``.
    """
    tv_map = tv_quotes or {}
    now_c = _as_cairo(fetched_at)
    quotes_by_sym = {q["symbol"]: q for q in payload.get("quotes") or [] if "symbol" in q}
    charts = payload.get("charts") or {}

    overlaid_symbols: list[str] = []
    stale_symbols: list[str] = []
    split_symbols: list[str] = []
    ohlc_total = 0

    for series in series_list:
        sym = series.symbol
        quality = engine.inspect_quality(series)
        ohlc_total += quality["ohlc_anomalies"]
        flags = list(quality["flags"])
        split_event = quality["split_event"]
        if quality["stale_feed"]:
            stale_symbols.append(sym)
        if quality["possible_split"]:
            split_symbols.append(sym)

        quote = quotes_by_sym.get(sym)
        chart = charts.get(sym)
        if quote is None:
            continue

        yh_close = quote.get("last_close")
        tv = tv_map.get(sym)
        tv_usable = (
            isinstance(tv, dict)
            and isinstance(tv.get("close"), (int, float))
            and tv["close"] > 0
            and (tv.get("currency") is None or tv.get("currency") == "EGP")
        )
        diff_ratio = (
            abs(tv["close"] - yh_close) / yh_close
            if (tv_usable and isinstance(yh_close, (int, float)) and yh_close > 0)
            else 0.0
        )
        needs_overlay = tv_usable and (
            quality["stale_feed"] or quality["possible_split"] or diff_ratio > PRICE_DIFF_THRESHOLD
        )

        if needs_overlay:
            quote["last_close"] = tv["close"]
            if tv.get("change_pct") is not None:
                quote["change_pct"] = tv["change_pct"]
            if tv.get("rsi14") is not None:
                quote["rsi14"] = tv["rsi14"]
            if tv.get("ema20") is not None:
                quote["ema20"] = tv["ema20"]
            if tv.get("ema50") is not None:
                quote["ema50"] = tv["ema50"]
            quote["trend"] = engine.ema_trend(quote.get("ema20"), quote.get("ema50"))
            quote["price_source"] = "tradingview"
            if tv.get("delay_minutes") is not None:
                quote["delay_minutes"] = tv["delay_minutes"]
            overlaid_symbols.append(sym)
        else:
            quote["price_source"] = series.source

        yh_label = f"{yh_close:.2f}" if isinstance(yh_close, (int, float)) else "—"
        warning: str | None = None
        chart_warning: str | None = None
        if quality["stale_feed"] and tv_usable:
            warning = f"شموع Yahoo مجمّدة عند {yh_label}؛ السعر ({tv['close']:.2f}) والمؤشرات من TradingView مصر"
            chart_warning = (
                f"تنبيه: شموع Yahoo التاريخية مجمّدة عند {yh_label} بحجم صفر. "
                f"السعر المعروض في الجدول ({tv['close']:.2f}) والمؤشرات (RSI/EMA) محدثة من TradingView مصر."
            )
        elif quality["stale_feed"]:
            warning = f"شموع Yahoo مجمّدة عند {yh_label} بدون حركة أو حجم تداول"
            chart_warning = (
                f"تنبيه: شموع Yahoo التاريخية مجمّدة عند {yh_label} بدون حركة أو حجم تداول، "
                "ومفيش سعر حي متاح حاليًا."
            )
        elif quality["possible_split"] and split_event is not None:
            se = split_event
            if tv_usable:
                warning = (
                    f"انقسام سهم محتمل يوم {se['date']} ({se['change_pct']:+.1f}%)؛ "
                    "المؤشرات من TradingView مصر"
                )
                chart_warning = (
                    f"تنبيه: شموع Yahoo فيها قفزة/هبوط غير معدّل ({se['prev_close']:.2f} → {se['close']:.2f}، "
                    f"{se['change_pct']:+.1f}%) يوم {se['date']} (انقسام سهم محتمل). "
                    "المؤشرات في الجدول (EMA/RSI) محدثة من TradingView مصر بينما الشموع التاريخية معروضة كما وردت."
                )
            else:
                warning = f"انقسام سهم محتمل يوم {se['date']} ({se['change_pct']:+.1f}%) — قد تتأثر المؤشرات"
                chart_warning = (
                    f"تنبيه: شموع Yahoo فيها قفزة/هبوط غير معدّل ({se['prev_close']:.2f} → {se['close']:.2f}، "
                    f"{se['change_pct']:+.1f}%) يوم {se['date']} (انقسام سهم محتمل)، وقد تتأثر مؤشرات EMA/RSI."
                )
        elif needs_overlay:
            warning = f"فرق سعر عن Yahoo ({yh_label})؛ السعر والمؤشرات من TradingView مصر ({tv['close']:.2f})"
            chart_warning = (
                f"ملاحظة: إغلاق Yahoo ({yh_label}) يختلف عن TradingView مصر ({tv['close']:.2f})؛ "
                "الأرقام في الجدول محدثة من TradingView مصر."
            )

        quote["data_quality"] = flags
        quote["warning"] = warning

        if isinstance(chart, dict):
            chart["data_quality"] = flags
            chart["chart_warning"] = chart_warning
            chart["price_source"] = quote["price_source"]
            chart["ohlc_anomalies"] = quality["ohlc_anomalies"]
            if split_event is not None:
                chart["split_event"] = split_event
            else:
                chart.pop("split_event", None)
            if needs_overlay:
                chart["live_quote"] = {
                    "last_close": quote["last_close"],
                    "change_pct": quote.get("change_pct"),
                    "rsi14": quote.get("rsi14"),
                    "ema20": quote.get("ema20"),
                    "ema50": quote.get("ema50"),
                    "trend": quote.get("trend"),
                    "source": "tradingview",
                    "delay_minutes": quote.get("delay_minutes"),
                }
            else:
                chart.pop("live_quote", None)

    sources = dict(payload.get("sources") or {})
    daily_meta = dict(sources.get("daily") or {})
    daily_meta["ohlc_anomalies"] = ohlc_total
    sources["daily"] = daily_meta

    active = bool(tv_map)
    delays = [q.get("delay_minutes") for q in tv_map.values() if isinstance(q.get("delay_minutes"), int)]
    sources["live_overlay"] = {
        "provider": "tradingview" if active else None,
        "active": active,
        "fetched_at": now_c.isoformat() if active else None,
        "fetched_at_label": now_c.strftime("%Y-%m-%d %H:%M") if active else None,
        "matched_symbols": len(tv_map),
        "overlaid_symbols": sorted(overlaid_symbols),
        "stale_symbols": sorted(stale_symbols),
        "split_symbols": sorted(split_symbols),
        "delay_minutes": max(delays) if delays else (15 if active else None),
        "note": (
            "TradingView مصر (متأخر ~15 دقيقة) لتصحيح الأسهم المجمّدة أو الانقسامات أو الفروق > 0.2%"
            if active
            else "غير متاح"
        ),
    }
    payload["sources"] = sources
    return payload


def recompute_from_payload(
    payload: dict,
    tv_quotes: dict[str, dict] | None = None,
    refresh_live_quotes: bool = False,
) -> dict:
    """Recompute quotes, signals, freshness, chart EMAs, and optional live overlay."""
    charts_in = payload.get("charts") or {}
    if not charts_in:
        return payload
    if refresh_live_quotes:
        now = _as_cairo(None)
    else:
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
    resolved_tv = tv_quotes
    if resolved_tv is None and refresh_live_quotes:
        resolved_tv = tradingview.fetch_quotes([s.symbol for s in series_list])
    return apply_live_overlay(rebuilt, series_list, tv_quotes=resolved_tv, fetched_at=now)


def build(now: datetime | None = None, refresh_live_quotes: bool = True) -> dict:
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
    tv_quotes = tradingview.fetch_quotes([s.symbol for s in series_list]) if refresh_live_quotes else {}
    return apply_live_overlay(payload, series_list, tv_quotes=tv_quotes, fetched_at=now)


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
    parser.add_argument(
        "--refresh-live-quotes",
        action="store_true",
        help="Overlay live/delayed TradingView Egypt quotes & indicators when rebuilding with --from-json (enabled by default for live builds)",
    )
    parser.add_argument(
        "--no-live-overlay",
        action="store_true",
        help="Skip TradingView Egypt overlay on live builds",
    )
    args = parser.parse_args(argv)

    out_dir = Path(args.out)
    if args.from_json:
        payload = recompute_from_payload(
            json.loads(Path(args.from_json).read_text(encoding="utf-8")),
            refresh_live_quotes=args.refresh_live_quotes and not args.no_live_overlay,
        )
    else:
        payload = build(refresh_live_quotes=not args.no_live_overlay)
    out = write_site(payload, out_dir=out_dir)
    overlay = (payload.get("sources") or {}).get("live_overlay") or {}
    print(
        f"site written: {out}\n"
        f"  symbols: {len(payload.get('symbols', []))} (failed: {len(payload.get('failed', []))})\n"
        f"  newest bar: {payload.get('freshness', {}).get('bar_time_label')} "
        f"(age {payload.get('freshness', {}).get('bar_age_minutes')} min)\n"
        f"  signals: {len(payload.get('signals', []))}\n"
        f"  live overlay: active={overlay.get('active')} overlaid={overlay.get('overlaid_symbols')}\n"
        f"  size: {sum(p.stat().st_size for p in out_dir.rglob('*') if p.is_file()) / 1024:.0f} KB"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
