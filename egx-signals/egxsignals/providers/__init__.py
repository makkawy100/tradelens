"""Market data facade: picks a provider per interval and never fakes a bar."""
from __future__ import annotations

import threading
import time as _time
from datetime import datetime
from pathlib import Path

from ..config import (
    CAIRO,
    DAILY_CACHE_TTL_SECONDS,
    INTRADAY_CACHE_TTL_SECONDS,
    INTRADAY_DROP_DIR,
    WATCHLIST_PATH,
    intraday_feed_url,
)
from ..models import BarSeries, _as_cairo
from .base import DataProvider, ProviderError, UnsupportedInterval
from .csvdrop import CsvDropProvider
from .http_json import HttpJsonProvider
from .yahoo import YahooProvider

__all__ = [
    "DataProvider",
    "ProviderError",
    "UnsupportedInterval",
    "CsvDropProvider",
    "HttpJsonProvider",
    "YahooProvider",
    "MarketData",
    "load_watchlist",
]


def load_watchlist(path: Path | str = WATCHLIST_PATH) -> list[str]:
    target = Path(path)
    if not target.exists():
        return []
    symbols: list[str] = []
    for line in target.read_text(encoding="utf-8").splitlines():
        text = line.split("#", 1)[0].strip()
        if not text:
            continue
        symbol = text.split(",")[0].strip().upper()
        if symbol:
            symbols.append(symbol)
    return list(dict.fromkeys(symbols))


class MarketData:
    def __init__(self, symbols: list[str] | None = None) -> None:
        self.symbols = [s.strip().upper() for s in symbols if s.strip()] if symbols is not None else load_watchlist()
        self.yahoo = YahooProvider()
        self.csv = CsvDropProvider()
        self.feed = HttpJsonProvider()
        self._cache: dict[tuple[str, str], tuple[float, BarSeries]] = {}
        self._lock = threading.Lock()

    def _cached(self, key: tuple[str, str], ttl: int) -> BarSeries | None:
        with self._lock:
            hit = self._cache.get(key)
        if not hit:
            return None
        stored_at, series = hit
        if _time.monotonic() - stored_at > ttl:
            return None
        return series

    def _store(self, key: tuple[str, str], series: BarSeries) -> BarSeries:
        with self._lock:
            self._cache[key] = (_time.monotonic(), series)
        return series

    def daily(self, symbol: str, refresh: bool = False) -> BarSeries:
        sym = symbol.strip().upper()
        key = (sym, "1d")
        if not refresh:
            hit = self._cached(key, DAILY_CACHE_TTL_SECONDS)
            if hit:
                return hit
        try:
            series = self.yahoo.daily(sym)
        except ProviderError:
            series = self.csv.daily(sym)
        return self._store(key, series)

    def intraday(self, symbol: str, refresh: bool = False) -> BarSeries:
        sym = symbol.strip().upper()
        key = (sym, "15m")
        if not refresh:
            hit = self._cached(key, INTRADAY_CACHE_TTL_SECONDS)
            if hit:
                return hit
        errors: list[str] = []
        for provider in (self.feed, self.csv):
            try:
                series = provider.intraday(sym)
            except ProviderError as exc:
                errors.append(str(exc))
                continue
            return self._store(key, series)
        raise UnsupportedInterval("; ".join(dict.fromkeys(errors)) or "no intraday source")

    def intraday_status(self) -> dict:
        if intraday_feed_url():
            return {
                "available": True,
                "source": "licensed-feed",
                "reason": "فيد مرخّص متظبط (EGX_INTRADAY_FEED_URL)",
                "technical": "licensed feed configured",
            }
        dropped = sorted(p.name for p in INTRADAY_DROP_DIR.glob("*.csv")) if INTRADAY_DROP_DIR.exists() else []
        if dropped:
            return {
                "available": True,
                "source": "csv-drop",
                "reason": f"{len(dropped)} ملف CSV لبيانات 15 دقيقة في data/intraday",
                "technical": f"{len(dropped)} intraday CSV file(s) in data/intraday",
            }
        return {
            "available": False,
            "source": None,
            "reason": (
                "مفيش مصدر مجاني لبيانات 15 دقيقة في البورصة المصرية بيسمح بالوصول الآلي. "
                "لازم فيد مرخّص في EGX_INTRADAY_FEED_URL أو ملفات CSV في data/intraday/."
            ),
            "technical": (
                "No free EGX 15-minute source permits automated access. "
                "Set EGX_INTRADAY_FEED_URL or drop CSVs in data/intraday/."
            ),
        }

    def series(self, symbol: str, timeframe: str = "1d", refresh: bool = False) -> BarSeries:
        return self.intraday(symbol, refresh=refresh) if timeframe == "15m" else self.daily(symbol, refresh=refresh)

    def scan(self, timeframe: str = "1d") -> list[BarSeries]:
        out: list[BarSeries] = []
        for symbol in self.symbols:
            try:
                out.append(self.series(symbol, timeframe))
            except ProviderError:
                continue
        return out

    def freshness_summary(self, timeframe: str = "1d", now: datetime | None = None) -> dict:
        series_list: list[BarSeries] = []
        for symbol in self.symbols:
            try:
                series_list.append(self.series(symbol, timeframe))
            except ProviderError:
                continue
        return self.freshness_summary_from(series_list, now=now)

    def freshness_summary_from(self, series_list: list[BarSeries], now: datetime | None = None) -> dict:
        newest_series: BarSeries | None = None
        for series in series_list:
            if series.newest is None:
                continue
            if newest_series is None or _as_cairo(series.newest.end) > _as_cairo(newest_series.newest.end):
                newest_series = series
        if newest_series is None or newest_series.newest is None:
            return {"bar_time": None, "bar_time_label": None, "bar_age_minutes": None, "delay_minutes": None}
        now_c = _as_cairo(now)
        end_c = _as_cairo(newest_series.newest.end)
        return {
            "bar_time": end_c.isoformat(),
            "bar_time_label": end_c.strftime("%Y-%m-%d %H:%M"),
            "bar_age_minutes": round(max(0.0, (now_c - end_c).total_seconds() / 60.0), 1),
            "delay_minutes": newest_series.delay_minutes,
        }
