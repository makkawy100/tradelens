"""Bars from Yahoo Finance for EGX symbols (``.CA`` suffix).

Verified 2026-12-27:
- Daily/weekly history uses ``{TICKER}.CA`` (except frozen/missing tickers such
  as ``ORAS.CA``, which freezes near 71.05).
- Intraday (``1m``/``5m``/``15m``/``60m``) requires ``{ISIN}.CA`` — verified on
  244 EGX equities (including ``ORAS`` via ``EGS95001C011.CA`` ~738.00).
- Coverage checks should use at least ``range=5d`` because ``range=1d`` returns
  0 bars for 6 active illiquid symbols (ALXD, CFGH, MISR, MKIT, NBCC, POCO).
- Yahoo quote metadata is stale and wrong for EGX, so prices come from bars only.
"""
from __future__ import annotations

import json
import math
import warnings
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING

from ..config import CAIRO, DAILY_DELAY_MINUTES, MARKET_CLOSE, MARKET_OPEN
from ..models import Bar, BarSeries
from .base import ProviderError, UnsupportedInterval

if TYPE_CHECKING:
    import pandas as pd

UNIFIED_DATASET_PATH = Path(__file__).resolve().parents[3] / "data" / "egx_symbols_unified.json"


def load_isin_map(path: Path | None = None) -> dict[str, str]:
    """Load ticker -> ISIN mapping from the unified EGX dataset."""
    dataset_path = path or UNIFIED_DATASET_PATH
    if not dataset_path.exists():
        return {}
    try:
        payload = json.loads(dataset_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    out: dict[str, str] = {}
    for row in payload.get("symbols", []):
        if row.get("type") != "egx_stock":
            continue
        ticker = (row.get("ticker") or "").strip().upper()
        isin = (row.get("isin") or "").strip().upper()
        if ticker and isin:
            out[ticker] = isin
    return out


def is_frozen_series(bars: list[Bar], window: int = 60) -> bool:
    """Return True if the last ``window`` bars all share the exact same close."""
    if len(bars) < window or window <= 1:
        return False
    tail = bars[-window:]
    first = tail[0].close
    return all(b.close == first for b in tail[1:])


def _session_bounds(day) -> tuple[datetime, datetime]:
    return (
        datetime.combine(day, MARKET_OPEN, tzinfo=CAIRO),
        datetime.combine(day, MARKET_CLOSE, tzinfo=CAIRO),
    )


def _clean_float(value: object, default: float | None = None) -> float | None:
    if value is None:
        return default
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return parsed if math.isfinite(parsed) else default


class YahooProvider:
    name = "yahoo"

    # Ranges spanning Egypt's April DST switch break pandas' tz handling, so
    # ask for windows that end before it and fall back to shorter ones.
    PERIODS = ("6mo", "5mo", "3mo")

    def _history(self, symbol: str, interval: str) -> pd.DataFrame:
        try:
            import yfinance as yf
        except ImportError as exc:  # pragma: no cover
            raise ProviderError("yfinance is not installed") from exc
        last_error: Exception | None = None
        for period in self.PERIODS:
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    frame = yf.Ticker(f"{symbol}.CA").history(
                        period=period, interval=interval, auto_adjust=False, actions=False
                    )
            except Exception as exc:
                last_error = exc
                continue
            if frame is not None and not frame.empty:
                return frame
        raise ProviderError(f"no {interval} data for {symbol}: {last_error}")

    def daily(self, symbol: str, lookback_days: int = 400) -> BarSeries:
        sym = (symbol or "").strip().upper()
        frame = self._history(sym, "1d")
        bars: list[Bar] = []
        for idx, row in frame.iterrows():
            close = _clean_float(row.get("Close"))
            open_p = _clean_float(row.get("Open"))
            high = _clean_float(row.get("High"))
            low = _clean_float(row.get("Low"))
            volume = _clean_float(row.get("Volume"), default=0.0)
            if close is None or open_p is None or high is None or low is None or volume is None:
                continue
            if close <= 0:
                continue
            if getattr(idx, "tzinfo", None) is not None:
                bar_date = idx.astimezone(CAIRO).date()
            else:
                bar_date = idx.date()
            start, end = _session_bounds(bar_date)
            bars.append(
                Bar(
                    start=start,
                    end=end,
                    open=open_p,
                    high=high,
                    low=low,
                    close=close,
                    volume=max(0.0, volume),
                )
            )
        series = BarSeries(
            symbol=sym,
            interval="1d",
            source=self.name,
            delay_minutes=DAILY_DELAY_MINUTES,
            bars=bars,
            fetched_at=datetime.now(CAIRO),
            note="End-of-day bars (Yahoo Finance).",
        )
        if not series.bars:
            raise ProviderError(f"no usable daily bars for {sym}")
        return series

    def intraday(self, symbol: str, interval: str = "15m", lookback_days: int = 10) -> BarSeries:
        raise UnsupportedInterval(
            "Yahoo Finance publishes no EGX intraday bars: a 15m chart request returns "
            "daily granularity. Intraday needs a licensed feed."
        )
