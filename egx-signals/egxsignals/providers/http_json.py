"""Adapter for a licensed intraday feed (EGX_INTRADAY_FEED_URL)."""
from __future__ import annotations

import math
import os
from datetime import datetime, timedelta
from urllib.parse import quote, urlparse

from ..config import CAIRO, INTRADAY_DELAY_MINUTES, INTRADAY_INTERVAL_MINUTES, intraday_feed_url
from ..models import Bar, BarSeries, _interval_minutes
from .base import ProviderError, UnsupportedInterval


def _clean_float(value: object, default: float | None = None) -> float | None:
    if value is None or value == "":
        return default
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


class HttpJsonProvider:
    name = "licensed-feed"

    def _delay(self) -> int:
        try:
            return max(0, int(os.environ.get("EGX_INTRADAY_DELAY_MINUTES", INTRADAY_DELAY_MINUTES)))
        except ValueError:
            return INTRADAY_DELAY_MINUTES

    def intraday(self, symbol: str, interval: str = "15m", lookback_days: int = 10) -> BarSeries:
        template = intraday_feed_url()
        if not template:
            raise UnsupportedInterval(
                "no licensed intraday feed configured (EGX_INTRADAY_FEED_URL is unset)"
            )
        sym = (symbol or "").strip().upper()
        try:
            url = template.format(symbol=quote(sym, safe=""))
        except (KeyError, ValueError) as exc:
            raise ProviderError(f"invalid EGX_INTRADAY_FEED_URL template: {exc}") from exc
        parsed_url = urlparse(url)
        if parsed_url.scheme not in ("http", "https") or not parsed_url.netloc:
            raise ProviderError(f"unsupported feed URL scheme: {parsed_url.scheme!r}")
        try:
            import requests
        except ImportError as exc:  # pragma: no cover
            raise ProviderError("requests is not installed") from exc
        try:
            response = requests.get(url, timeout=20, headers={"Accept": "application/json"})
            response.raise_for_status()
            payload = response.json()
        except Exception as exc:
            raise ProviderError(f"feed request failed: {exc}") from exc
        if not isinstance(payload, dict) or not isinstance(payload.get("bars"), list):
            raise ProviderError("feed returned invalid payload format")
        interval_mins = _interval_minutes(interval) if interval else INTRADAY_INTERVAL_MINUTES
        bars: list[Bar] = []
        for row in payload["bars"]:
            if not isinstance(row, dict) or "t" not in row:
                continue
            try:
                start = datetime.fromisoformat(str(row["t"]).strip().replace("Z", "+00:00"))
            except ValueError:
                continue
            if start.tzinfo is None:
                start = start.replace(tzinfo=CAIRO)
            start = start.astimezone(CAIRO)
            o = _clean_float(row.get("o"))
            h = _clean_float(row.get("h"))
            l = _clean_float(row.get("l"))
            c = _clean_float(row.get("c"))
            v = _clean_float(row.get("v"), default=0.0)
            if o is None or h is None or l is None or c is None or v is None:
                continue
            bars.append(
                Bar(
                    start=start,
                    end=start + timedelta(minutes=interval_mins),
                    open=o,
                    high=h,
                    low=l,
                    close=c,
                    volume=v,
                )
            )
        series = BarSeries(
            symbol=sym,
            interval=interval,
            source=self.name,
            delay_minutes=self._delay(),
            bars=bars,
            fetched_at=datetime.now(CAIRO),
            note="Licensed feed adapter.",
        )
        if not series.bars:
            raise ProviderError("feed returned no usable bars")
        return series

    def daily(self, symbol: str, lookback_days: int = 400) -> BarSeries:
        raise UnsupportedInterval("the licensed feed adapter serves intraday bars only")
