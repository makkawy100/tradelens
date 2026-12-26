"""Signal engine: two agreeing rules, ATR levels, bar time carried through."""
from __future__ import annotations

import logging
import math
from datetime import datetime

from .config import DISCLAIMER_AR
from .indicators import atr, ema, macd, rsi, sma
from .models import BarSeries, Rule, Signal, _as_cairo

logger = logging.getLogger(__name__)

MIN_BARS = 60
BREAKOUT_LOOKBACK = 20
VOLUME_MULTIPLE = 1.5
ATR_STOP_MULTIPLE = 1.5
ATR_TARGET1_MULTIPLE = 2.0
ATR_TARGET2_MULTIPLE = 3.0
CROSS_LOOKBACK = 3
SPLIT_THRESHOLD = 0.40


def ema_trend(ema20_val: float | None, ema50_val: float | None) -> str | None:
    if ema20_val is None or ema50_val is None:
        return None
    if ema20_val > ema50_val:
        return "صاعد"
    if ema20_val < ema50_val:
        return "هابط"
    return "محايد"


def inspect_quality(series: BarSeries) -> dict:
    """Inspect a bar series for frozen feeds, unadjusted splits, and OHLC quirks."""
    bars = series.bars
    flags: list[str] = []
    split_event: dict | None = None
    ohlc_anomalies = 0

    if bars:
        unique_closes = {b.close for b in bars}
        recent_vol = sum(b.volume for b in bars[-20:])
        if len(unique_closes) <= 1 or recent_vol == 0:
            flags.append("stale_feed")

        for idx in range(1, len(bars)):
            prev_c, cur_c = bars[idx - 1].close, bars[idx].close
            if prev_c > 0:
                move = cur_c / prev_c - 1.0
                if abs(move) >= SPLIT_THRESHOLD:
                    pct = round(move * 100.0, 1)
                    if split_event is None or abs(pct) > abs(split_event["change_pct"]):
                        split_event = {
                            "date": _as_cairo(bars[idx].start).date().isoformat(),
                            "prev_close": round(prev_c, 4),
                            "close": round(cur_c, 4),
                            "change_pct": pct,
                        }
        if split_event is not None:
            flags.append("possible_split")

        for b in bars:
            if b.high < max(b.open, b.close) or b.low > min(b.open, b.close):
                ohlc_anomalies += 1

    return {
        "flags": flags,
        "stale_feed": "stale_feed" in flags,
        "possible_split": "possible_split" in flags,
        "split_event": split_event,
        "ohlc_anomalies": ohlc_anomalies,
    }


def _cross_state(fast: list, slow: list, i: int, lookback: int = CROSS_LOOKBACK) -> str | None:
    if i <= 0 or lookback <= 0:
        return None
    if fast[i] is None or slow[i] is None:
        return None
    for k in range(1, lookback + 1):
        j = i - k
        if j < 0 or fast[j] is None or slow[j] is None:
            break
        if fast[j] <= slow[j] and fast[i] > slow[i]:
            return "up"
        if fast[j] >= slow[j] and fast[i] < slow[i]:
            return "down"
    return None


def _round(value: float | None) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(value, 3)


def evaluate(series: BarSeries, now: datetime | None = None) -> Signal | None:
    bars = series.bars
    if len(bars) < MIN_BARS:
        return None

    quality = inspect_quality(series)
    if quality["stale_feed"]:
        return None

    now = _as_cairo(now)
    closes = [b.close for b in bars]
    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    volumes = [b.volume for b in bars]

    ema20 = ema(closes, 20)
    ema50 = ema(closes, 50)
    rsi14 = rsi(closes, 14)
    macd_line, macd_signal, macd_hist = macd(closes)
    atr14 = atr(bars, 14)
    vol_sma20 = sma(volumes, 20)

    i = len(bars) - 1
    close = closes[i]
    raw_atr = atr14[i]
    atr_value = raw_atr if (raw_atr is not None and math.isfinite(raw_atr) and raw_atr > 0) else (close * 0.02)
    # Compare current bar volume against the prior 20-bar average so a surge
    # does not dilute its own baseline (consistent with prior_high / prior_low).
    avg_volume = vol_sma20[i - 1]
    volume_ratio = (volumes[i] / avg_volume) if (avg_volume is not None and avg_volume > 0) else None

    rules: list[Rule] = []

    prior_high = max(highs[i - BREAKOUT_LOOKBACK : i])
    prior_low = min(lows[i - BREAKOUT_LOOKBACK : i])
    if volume_ratio is not None and volume_ratio >= VOLUME_MULTIPLE:
        if close > prior_high:
            rules.append(
                Rule(
                    "breakout",
                    "up",
                    f"إغلاق {close:.2f} فوق أعلى {BREAKOUT_LOOKBACK} شمعة ({prior_high:.2f}) "
                    f"بحجم {volume_ratio:.1f}× المتوسط",
                )
            )
        elif close < prior_low:
            rules.append(
                Rule(
                    "breakout",
                    "down",
                    f"إغلاق {close:.2f} تحت أدنى {BREAKOUT_LOOKBACK} شمعة ({prior_low:.2f}) "
                    f"بحجم {volume_ratio:.1f}× المتوسط",
                )
            )

    cross = _cross_state(ema20, ema50, i)
    if cross:
        arrow = "فوق" if cross == "up" else "تحت"
        rules.append(Rule("ema_cross", cross, f"تقاطع EMA20 {arrow} EMA50 خلال آخر {CROSS_LOOKBACK} شموع"))

    macd_cross = _cross_state(macd_line, macd_signal, i)
    if macd_cross:
        arrow = "فوق" if macd_cross == "up" else "تحت"
        rules.append(Rule("macd_cross", macd_cross, f"خط MACD تقاطع {arrow} خط الإشارة"))

    if not quality["possible_split"] and rsi14[i] is not None and rsi14[i - 1] is not None:
        if rsi14[i - 1] < 30 <= rsi14[i]:
            rules.append(Rule("rsi_reversal", "up", f"RSI خرج من التشبع البيعي ({rsi14[i]:.0f})"))
        elif rsi14[i - 1] > 70 >= rsi14[i]:
            rules.append(Rule("rsi_reversal", "down", f"RSI خرج من التشبع الشرائي ({rsi14[i]:.0f})"))

    if len(rules) < 2:
        return None
    directions = {rule.direction for rule in rules}
    if len(directions) != 1:
        return None
    direction = directions.pop()

    entry = close
    if direction == "up":
        stop = max(0.0001, entry - ATR_STOP_MULTIPLE * atr_value)
        target1 = entry + ATR_TARGET1_MULTIPLE * atr_value
        target2 = entry + ATR_TARGET2_MULTIPLE * atr_value
    else:
        stop = entry + ATR_STOP_MULTIPLE * atr_value
        target1 = max(0.0001, entry - ATR_TARGET1_MULTIPLE * atr_value)
        target2 = max(0.0001, entry - ATR_TARGET2_MULTIPLE * atr_value)

    indicators = {
        "rsi14": _round(rsi14[i]),
        "ema20": _round(ema20[i]),
        "ema50": _round(ema50[i]),
        "macd_hist": _round(macd_hist[i]),
        "atr14": _round(atr_value),
        "volume_ratio": _round(volume_ratio),
        "support_20": _round(prior_low),
        "resistance_20": _round(prior_high),
    }

    age = series.bar_age_minutes(now) or 0.0
    return Signal(
        symbol=series.symbol,
        timeframe="15 دقيقة" if series.interval.endswith("m") else "يومي",
        direction=direction,
        price=close,
        entry=_round(entry),
        stop=_round(stop),
        target1=_round(target1),
        target2=_round(target2),
        rules=rules,
        indicators=indicators,
        bar_time=series.newest.end,
        bar_age_minutes=age,
        delay_minutes=series.delay_minutes,
        source=series.source,
        is_stale=series.is_stale(now),
        disclaimer=DISCLAIMER_AR,
    )


def scan(series_list: list[BarSeries], now: datetime | None = None) -> list[Signal]:
    now = _as_cairo(now)
    signals: list[Signal] = []
    for series in series_list:
        try:
            signal = evaluate(series, now=now)
        except Exception as exc:
            logger.warning("signal evaluation failed for %s: %s", series.symbol, exc)
            continue
        if signal:
            signals.append(signal)
    signals.sort(key=lambda s: (-s.confirmations, s.bar_age_minutes))
    return signals


def describe(series: BarSeries, now: datetime | None = None) -> dict:
    now = _as_cairo(now)
    bars = series.bars
    quality = inspect_quality(series)
    row = series.to_dict(now)
    row.update(
        {
            "price_source": series.source,
            "data_quality": quality["flags"],
            "warning": None,
        }
    )
    if len(bars) < 20:
        row.update({"rsi14": None, "ema20": None, "ema50": None, "trend": None})
        return row
    closes = [b.close for b in bars]
    ema20 = ema(closes, 20)
    ema50 = ema(closes, 50) if len(closes) >= 50 else [None] * len(closes)
    rsi14 = rsi(closes, 14)
    e20, e50 = ema20[-1], ema50[-1]
    row.update(
        {
            "rsi14": _round(rsi14[-1]),
            "ema20": _round(e20),
            "ema50": _round(e50),
            "trend": ema_trend(e20, e50),
        }
    )
    return row
