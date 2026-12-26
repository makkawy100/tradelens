"""Technical indicators used by the signal engine."""
from __future__ import annotations

import math
from typing import Sequence

from .models import Bar


def sma(values: Sequence[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    for i in range(period - 1, len(values)):
        window = values[i + 1 - period : i + 1]
        if all(v is not None and math.isfinite(v) for v in window):
            out[i] = sum(window) / period
    return out


def ema(values: Sequence[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    seed_window = values[:period]
    if not all(v is not None and math.isfinite(v) for v in seed_window):
        # Find the first contiguous window of finite values if leading values are invalid.
        start = None
        for i in range(len(values) - period + 1):
            window = values[i : i + period]
            if all(v is not None and math.isfinite(v) for v in window):
                start = i
                break
        if start is None:
            return out
        k = 2.0 / (period + 1.0)
        prev = sum(values[start : start + period]) / period
        out[start + period - 1] = prev
        for i in range(start + period, len(values)):
            v = values[i]
            if v is None or not math.isfinite(v):
                continue
            prev = v * k + prev * (1.0 - k)
            out[i] = prev
        return out

    k = 2.0 / (period + 1.0)
    seed = sum(seed_window) / period
    out[period - 1] = seed
    prev = seed
    for i in range(period, len(values)):
        v = values[i]
        if v is None or not math.isfinite(v):
            continue
        prev = v * k + prev * (1.0 - k)
        out[i] = prev
    return out


def rsi(values: Sequence[float], period: int = 14) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) <= period:
        return out
    seed_window = values[: period + 1]
    if not all(v is not None and math.isfinite(v) for v in seed_window):
        return out
    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        change = values[i] - values[i - 1]
        gains += max(change, 0.0)
        losses += max(-change, 0.0)
    avg_gain = gains / period
    avg_loss = losses / period

    def value(g: float, l: float) -> float:
        if g == 0.0 and l == 0.0:
            return 50.0
        if l == 0.0:
            return 100.0
        if g == 0.0:
            return 0.0
        rs = g / l
        return 100.0 - 100.0 / (1.0 + rs)

    out[period] = value(avg_gain, avg_loss)
    for i in range(period + 1, len(values)):
        cur, prev_val = values[i], values[i - 1]
        if cur is None or prev_val is None or not (math.isfinite(cur) and math.isfinite(prev_val)):
            continue
        change = cur - prev_val
        avg_gain = (avg_gain * (period - 1) + max(change, 0.0)) / period
        avg_loss = (avg_loss * (period - 1) + max(-change, 0.0)) / period
        out[i] = value(avg_gain, avg_loss)
    return out


def macd(
    values: Sequence[float], fast: int = 12, slow: int = 26, signal: int = 9
) -> tuple[list[float | None], list[float | None], list[float | None]]:
    fast_ema = ema(values, fast)
    slow_ema = ema(values, slow)
    line: list[float | None] = [
        (f - s) if f is not None and s is not None else None for f, s in zip(fast_ema, slow_ema)
    ]
    compact = [(i, v) for i, v in enumerate(line) if v is not None]
    sig: list[float | None] = [None] * len(values)
    hist: list[float | None] = [None] * len(values)
    if signal > 0 and len(compact) >= signal:
        series = [v for _, v in compact]
        sig_vals = ema(series, signal)
        for (idx, _), sv in zip(compact, sig_vals):
            sig[idx] = sv
            if sv is not None and line[idx] is not None:
                hist[idx] = line[idx] - sv
    return line, sig, hist


def true_range(bars: Sequence[Bar]) -> list[float]:
    out: list[float] = []
    for i, bar in enumerate(bars):
        if i == 0:
            out.append(bar.high - bar.low)
        else:
            prev_close = bars[i - 1].close
            out.append(max(bar.high - bar.low, abs(bar.high - prev_close), abs(bar.low - prev_close)))
    return out


def atr(bars: Sequence[Bar], period: int = 14) -> list[float | None]:
    out: list[float | None] = [None] * len(bars)
    if period <= 0 or len(bars) < period:
        return out
    tr = true_range(bars)
    if not all(math.isfinite(v) for v in tr[:period]):
        return out
    prev = sum(tr[:period]) / period
    out[period - 1] = prev
    for i in range(period, len(bars)):
        if not math.isfinite(tr[i]):
            continue
        prev = (prev * (period - 1) + tr[i]) / period
        out[i] = prev
    return out


def highest(values: Sequence[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0:
        return out
    for i in range(period - 1, len(values)):
        window = values[i + 1 - period : i + 1]
        if all(v is not None and math.isfinite(v) for v in window):
            out[i] = max(window)
    return out


def lowest(values: Sequence[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0:
        return out
    for i in range(period - 1, len(values)):
        window = values[i + 1 - period : i + 1]
        if all(v is not None and math.isfinite(v) for v in window):
            out[i] = min(window)
    return out
