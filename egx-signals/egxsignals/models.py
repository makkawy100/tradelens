"""Data models: bars carry their own provenance and age."""
from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, time, timedelta

from .config import CAIRO, INTRADAY_INTERVAL_MINUTES, STALE_FACTOR, TRADING_WEEKDAYS


def _as_cairo(moment: datetime | None = None) -> datetime:
    if moment is None:
        return datetime.now(CAIRO)
    return moment.replace(tzinfo=CAIRO) if moment.tzinfo is None else moment.astimezone(CAIRO)


def _interval_minutes(interval: str) -> int:
    text = (interval or "").strip().lower()
    if text.endswith("wk"):
        raw = text[:-2] or "1"
        return int(raw) * 7 * 24 * 60 if raw.isdigit() and int(raw) > 0 else 7 * 24 * 60
    if text.endswith("d"):
        raw = text[:-1] or "1"
        return int(raw) * 24 * 60 if raw.isdigit() and int(raw) > 0 else 24 * 60
    if text.endswith("h"):
        raw = text[:-1] or "1"
        return int(raw) * 60 if raw.isdigit() and int(raw) > 0 else 60
    if text.endswith("m"):
        raw = text[:-1] or str(INTRADAY_INTERVAL_MINUTES)
        return int(raw) if raw.isdigit() and int(raw) > 0 else INTRADAY_INTERVAL_MINUTES
    return 24 * 60


def _trading_elapsed_minutes(start: datetime, end: datetime) -> float:
    """Elapsed minutes between start and end counting EGX trading days (Sun-Thu)."""
    start_c = _as_cairo(start)
    end_c = _as_cairo(end)
    if end_c <= start_c:
        return (end_c - start_c).total_seconds() / 60.0
    total = 0.0
    cur_date = start_c.date()
    end_date = end_c.date()
    while cur_date <= end_date:
        if cur_date.weekday() in TRADING_WEEKDAYS:
            day_start = datetime.combine(cur_date, time(0, 0), tzinfo=CAIRO)
            day_end = datetime.combine(cur_date + timedelta(days=1), time(0, 0), tzinfo=CAIRO)
            seg_start = max(start_c, day_start)
            seg_end = min(end_c, day_end)
            if seg_end > seg_start:
                total += (seg_end - seg_start).total_seconds() / 60.0
        cur_date += timedelta(days=1)
    return total


@dataclass(frozen=True)
class Bar:
    start: datetime
    end: datetime
    open: float
    high: float
    low: float
    close: float
    volume: float

    def is_valid(self) -> bool:
        nums = (self.open, self.high, self.low, self.close, self.volume)
        if not all(math.isfinite(v) for v in nums):
            return False
        # Do not require low <= open <= high: real Yahoo Finance EGX daily bars
        # occasionally report open slightly outside [low, high].
        return (
            self.open > 0
            and self.high > 0
            and self.low > 0
            and self.close > 0
            and self.volume >= 0
            and self.high >= self.low
            and _as_cairo(self.end) >= _as_cairo(self.start)
        )

    def to_dict(self) -> dict:
        return {
            "time": int(_as_cairo(self.start).timestamp()),
            "open": round(self.open, 4),
            "high": round(self.high, 4),
            "low": round(self.low, 4),
            "close": round(self.close, 4),
            "volume": round(self.volume, 2),
        }


@dataclass
class BarSeries:
    symbol: str
    interval: str
    source: str
    delay_minutes: int
    bars: list[Bar]
    fetched_at: datetime
    note: str = ""

    def __post_init__(self) -> None:
        self.fetched_at = _as_cairo(self.fetched_at)
        deduped: dict[datetime, Bar] = {}
        for bar in self.bars:
            if not bar.is_valid():
                continue
            deduped[_as_cairo(bar.end)] = bar
        self.bars = [deduped[k] for k in sorted(deduped)]

    def __len__(self) -> int:
        return len(self.bars)

    @property
    def newest(self) -> Bar | None:
        return self.bars[-1] if self.bars else None

    def last_close(self) -> float | None:
        bar = self.newest
        return bar.close if bar else None

    def change_pct(self) -> float | None:
        if len(self.bars) < 2:
            return None
        prev, last = self.bars[-2].close, self.bars[-1].close
        if prev <= 0:
            return None
        return (last / prev - 1.0) * 100.0

    def bar_age_minutes(self, now: datetime | None = None) -> float | None:
        bar = self.newest
        if bar is None:
            return None
        now_c = _as_cairo(now)
        return max(0.0, (now_c - _as_cairo(bar.end)).total_seconds() / 60.0)

    def available_age_minutes(self, now: datetime | None = None) -> float | None:
        bar = self.newest
        if bar is None:
            return None
        now_c = _as_cairo(now)
        published = _as_cairo(bar.end) + timedelta(minutes=self.delay_minutes)
        return (now_c - published).total_seconds() / 60.0

    def is_stale(self, now: datetime | None = None) -> bool:
        bar = self.newest
        if bar is None:
            return True
        now_c = _as_cairo(now)
        interval_mins = _interval_minutes(self.interval)
        published = _as_cairo(bar.end) + timedelta(minutes=self.delay_minutes)
        if interval_mins >= 24 * 60:
            age = _trading_elapsed_minutes(published, now_c)
        else:
            age = (now_c - published).total_seconds() / 60.0
        return age > interval_mins * STALE_FACTOR

    def freshness(self, now: datetime | None = None) -> dict:
        bar = self.newest
        now_c = _as_cairo(now)
        age = self.bar_age_minutes(now_c)
        bar_end = _as_cairo(bar.end) if bar else None
        return {
            "symbol": self.symbol,
            "interval": self.interval,
            "source": self.source,
            "delay_minutes": self.delay_minutes,
            "bar_time": bar_end.isoformat() if bar_end else None,
            "bar_time_label": bar_end.strftime("%Y-%m-%d %H:%M") if bar_end else None,
            "bar_age_minutes": round(age, 1) if age is not None else None,
            "is_stale": self.is_stale(now_c),
            "fetched_at": _as_cairo(self.fetched_at).isoformat(),
            "bars": len(self.bars),
            "note": self.note,
        }

    def to_dict(self, now: datetime | None = None) -> dict:
        payload = self.freshness(now)
        last = self.last_close()
        change = self.change_pct()
        payload.update(
            {
                "last_close": round(last, 4) if last is not None else None,
                "change_pct": round(change, 2) if change is not None else None,
            }
        )
        return payload


@dataclass
class Rule:
    name: str
    direction: str
    detail: str

    def to_dict(self) -> dict:
        return {"name": self.name, "direction": self.direction, "detail": self.detail}


@dataclass
class Signal:
    symbol: str
    timeframe: str
    direction: str
    price: float
    entry: float
    stop: float
    target1: float
    target2: float
    rules: list[Rule]
    indicators: dict
    bar_time: datetime
    bar_age_minutes: float
    delay_minutes: int
    source: str
    is_stale: bool
    disclaimer: str = ""

    @property
    def confirmations(self) -> int:
        return len(self.rules)

    def risk_reward(self) -> float | None:
        risk = abs(self.entry - self.stop)
        if risk <= 0:
            return None
        return round(abs(self.target1 - self.entry) / risk, 2)

    def to_dict(self) -> dict:
        bar_time = _as_cairo(self.bar_time)
        return {
            "symbol": self.symbol,
            "timeframe": self.timeframe,
            "direction": self.direction,
            "price": round(self.price, 4),
            "entry": round(self.entry, 4),
            "stop": round(self.stop, 4),
            "target1": round(self.target1, 4),
            "target2": round(self.target2, 4),
            "risk_reward": self.risk_reward(),
            "confirmations": self.confirmations,
            "rules": [r.to_dict() for r in self.rules],
            "indicators": self.indicators,
            "bar_time": bar_time.isoformat(),
            "bar_time_label": bar_time.strftime("%Y-%m-%d %H:%M"),
            "bar_age_minutes": round(self.bar_age_minutes, 1),
            "delay_minutes": self.delay_minutes,
            "source": self.source,
            "is_stale": self.is_stale,
            "disclaimer": self.disclaimer,
        }
