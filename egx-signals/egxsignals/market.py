"""Market calendar helpers (Egyptian Exchange: Sunday-Thursday, 10:00-14:30)."""
from __future__ import annotations

from datetime import datetime, timedelta

from .config import CAIRO, MARKET_CLOSE, MARKET_OPEN, TRADING_WEEKDAYS
from .models import _as_cairo


def is_trading_day(moment: datetime) -> bool:
    return _as_cairo(moment).weekday() in TRADING_WEEKDAYS


def is_open(moment: datetime | None = None) -> bool:
    moment = _as_cairo(moment)
    if moment.weekday() not in TRADING_WEEKDAYS:
        return False
    return MARKET_OPEN <= moment.time() < MARKET_CLOSE


def status(moment: datetime | None = None) -> dict:
    moment = _as_cairo(moment)
    open_now = is_open(moment)
    if open_now:
        closes_at = datetime.combine(moment.date(), MARKET_CLOSE, tzinfo=CAIRO)
        label = "السوق مفتوح"
        detail = f"يقفل {closes_at.strftime('%H:%M')} بتوقيت القاهرة"
    else:
        label = "السوق مقفول"
        probe_date = moment.date()
        if not (probe_date.weekday() in TRADING_WEEKDAYS and moment.time() < MARKET_OPEN):
            for _ in range(8):
                probe_date = probe_date + timedelta(days=1)
                if probe_date.weekday() in TRADING_WEEKDAYS:
                    break
        opens_at = datetime.combine(probe_date, MARKET_OPEN, tzinfo=CAIRO)
        detail = f"يفتح {opens_at.strftime('%a %H:%M')} بتوقيت القاهرة"
    return {
        "is_open": open_now,
        "label": label,
        "detail": detail,
        "now": moment.isoformat(),
        "timezone": "Africa/Cairo",
    }
