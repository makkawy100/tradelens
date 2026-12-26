"""Bars from CSV files dropped on disk (data/intraday, data/daily)."""
from __future__ import annotations

import csv
import math
import re
from datetime import datetime, timedelta
from pathlib import Path

from ..config import (
    CAIRO,
    DAILY_DELAY_MINUTES,
    DAILY_DROP_DIR,
    INTRADAY_DELAY_MINUTES,
    INTRADAY_DROP_DIR,
    INTRADAY_INTERVAL_MINUTES,
    MARKET_CLOSE,
    MARKET_OPEN,
)
from ..models import Bar, BarSeries, _interval_minutes
from .base import ProviderError

_SYMBOL_RE = re.compile(r"^[A-Z0-9._-]+$")


def _safe_csv_path(drop_dir: Path, symbol: str) -> Path:
    sym = (symbol or "").strip().upper()
    if not sym or not _SYMBOL_RE.match(sym) or ".." in sym:
        raise ProviderError(f"invalid symbol {symbol!r}")
    base = drop_dir.resolve()
    path = (drop_dir / f"{sym}.csv").resolve()
    if path.parent != base:
        raise ProviderError(f"invalid symbol path for {symbol!r}")
    return path


def _parse_time(value: object) -> datetime:
    if value is None:
        raise ProviderError("missing timestamp")
    text = str(value).strip()
    if not text:
        raise ProviderError("empty timestamp")
    normalized = text.replace("Z", "+00:00")
    for fmt in ("%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            parsed = datetime.strptime(normalized, fmt)
        except ValueError:
            continue
        return parsed.replace(tzinfo=CAIRO) if parsed.tzinfo is None else parsed.astimezone(CAIRO)
    try:
        parsed = datetime.fromisoformat(normalized)
        return parsed.replace(tzinfo=CAIRO) if parsed.tzinfo is None else parsed.astimezone(CAIRO)
    except ValueError as exc:
        raise ProviderError(f"unreadable timestamp {value!r}") from exc


def _float_field(row: dict[str, str], key: str, default: float | None = None) -> float | None:
    raw = row.get(key)
    if raw is None or str(raw).strip() == "":
        return default
    try:
        val = float(raw)
    except ValueError:
        return None
    return val if math.isfinite(val) else None


class CsvDropProvider:
    name = "csv-drop"

    def _read(self, path: Path) -> list[dict[str, str]]:
        try:
            with path.open(newline="", encoding="utf-8-sig") as handle:
                reader = csv.DictReader(handle)
                if not reader.fieldnames:
                    return []
                rows: list[dict[str, str]] = []
                for raw in reader:
                    row = {
                        str(k).strip().lower(): ("" if v is None else str(v).strip())
                        for k, v in raw.items()
                        if k is not None
                    }
                    if any(row.values()):
                        rows.append(row)
                return rows
        except OSError as exc:
            raise ProviderError(f"cannot read CSV {path.name}: {exc}") from exc

    def intraday(self, symbol: str, interval: str = "15m", lookback_days: int = 10) -> BarSeries:
        sym = (symbol or "").strip().upper()
        path = _safe_csv_path(INTRADAY_DROP_DIR, sym)
        if not path.exists():
            raise ProviderError(f"no intraday CSV for {sym}")
        interval_mins = _interval_minutes(interval) if interval else INTRADAY_INTERVAL_MINUTES
        bars: list[Bar] = []
        for row in self._read(path):
            ts_raw = row.get("timestamp") or row.get("date")
            if not ts_raw:
                continue
            try:
                start = _parse_time(ts_raw)
            except ProviderError:
                continue
            o = _float_field(row, "open")
            h = _float_field(row, "high")
            l = _float_field(row, "low")
            c = _float_field(row, "close")
            v = _float_field(row, "volume", default=0.0)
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
            delay_minutes=INTRADAY_DELAY_MINUTES,
            bars=bars,
            fetched_at=datetime.now(CAIRO),
            note=f"CSV drop: {path.name}",
        )
        if not series.bars:
            raise ProviderError(f"intraday CSV for {sym} has no usable bars")
        return series

    def daily(self, symbol: str, lookback_days: int = 400) -> BarSeries:
        sym = (symbol or "").strip().upper()
        path = _safe_csv_path(DAILY_DROP_DIR, sym)
        if not path.exists():
            raise ProviderError(f"no daily CSV for {sym}")
        bars: list[Bar] = []
        for row in self._read(path):
            ts_raw = row.get("date") or row.get("timestamp")
            if not ts_raw:
                continue
            try:
                day = _parse_time(ts_raw).date()
            except ProviderError:
                continue
            o = _float_field(row, "open")
            h = _float_field(row, "high")
            l = _float_field(row, "low")
            c = _float_field(row, "close")
            v = _float_field(row, "volume", default=0.0)
            if o is None or h is None or l is None or c is None or v is None:
                continue
            bars.append(
                Bar(
                    start=datetime.combine(day, MARKET_OPEN, tzinfo=CAIRO),
                    end=datetime.combine(day, MARKET_CLOSE, tzinfo=CAIRO),
                    open=o,
                    high=h,
                    low=l,
                    close=c,
                    volume=v,
                )
            )
        series = BarSeries(
            symbol=sym,
            interval="1d",
            source=self.name,
            delay_minutes=DAILY_DELAY_MINUTES,
            bars=bars,
            fetched_at=datetime.now(CAIRO),
            note=f"CSV drop: {path.name}",
        )
        if not series.bars:
            raise ProviderError(f"daily CSV for {sym} has no usable bars")
        return series
