"""Live/delayed EGX quotes and technicals from TradingView Egypt scanner.

Used strictly as a read-only quality overlay to detect and correct frozen or
unadjusted-split Yahoo Finance series (for example ORAS frozen at 71.05 or POUL
with an unadjusted -74.6% split cliff). Pure stdlib; no extra dependencies.
"""
from __future__ import annotations

import json
import logging
import math
import urllib.error
import urllib.request

logger = logging.getLogger(__name__)

SCAN_URL = "https://scanner.tradingview.com/egypt/scan"
COLUMNS = (
    "name",
    "close",
    "open",
    "high",
    "low",
    "volume",
    "change",
    "currency",
    "update_mode",
    "RSI",
    "EMA20",
    "EMA50",
)
DEFAULT_TIMEOUT = 15
USER_AGENT = "egx-signals/1.1"


def _clean_float(value: object) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _parse_delay_minutes(update_mode: object) -> int | None:
    if not isinstance(update_mode, str):
        return None
    mode = update_mode.strip().lower()
    if mode == "streaming":
        return 0
    if mode.startswith("delayed_streaming_"):
        raw = mode.rsplit("_", 1)[-1]
        if raw.isdigit():
            return max(0, round(int(raw) / 60))
    return None


def parse_scan_response(payload: object) -> dict[str, dict]:
    """Parse TradingView scanner JSON into a symbol-keyed quote dict."""
    if not isinstance(payload, dict):
        return {}
    rows = payload.get("data")
    if not isinstance(rows, list):
        return {}

    col_idx = {name: idx for idx, name in enumerate(COLUMNS)}
    out: dict[str, dict] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        vals = row.get("d")
        if not isinstance(vals, list) or len(vals) < len(COLUMNS):
            continue
        ticker = str(row.get("s") or "")
        if ":" in ticker:
            prefix, raw_sym = ticker.split(":", 1)
            if prefix.upper() != "EGX":
                continue
            symbol = raw_sym.strip().upper()
        else:
            symbol = str(vals[col_idx["name"]] or "").strip().upper()
        if not symbol:
            continue

        close = _clean_float(vals[col_idx["close"]])
        if close is None or close <= 0:
            continue
        open_p = _clean_float(vals[col_idx["open"]])
        high = _clean_float(vals[col_idx["high"]])
        low = _clean_float(vals[col_idx["low"]])
        volume = _clean_float(vals[col_idx["volume"]])
        if volume is not None and volume < 0:
            volume = None
        change = _clean_float(vals[col_idx["change"]])
        currency_raw = vals[col_idx["currency"]]
        currency = str(currency_raw).strip().upper() if currency_raw else None
        mode_raw = vals[col_idx["update_mode"]]
        update_mode = str(mode_raw).strip() if mode_raw else None
        rsi = _clean_float(vals[col_idx["RSI"]])
        ema20 = _clean_float(vals[col_idx["EMA20"]])
        ema50 = _clean_float(vals[col_idx["EMA50"]])

        out[symbol] = {
            "symbol": symbol,
            "close": round(close, 4),
            "open": round(open_p, 4) if open_p is not None and open_p > 0 else None,
            "high": round(high, 4) if high is not None and high > 0 else None,
            "low": round(low, 4) if low is not None and low > 0 else None,
            "volume": round(volume, 2) if volume is not None else None,
            "change_pct": round(change, 2) if change is not None else None,
            "currency": currency,
            "update_mode": update_mode,
            "delay_minutes": _parse_delay_minutes(update_mode),
            "rsi14": round(rsi, 3) if rsi is not None else None,
            "ema20": round(ema20, 3) if ema20 is not None else None,
            "ema50": round(ema50, 3) if ema50 is not None else None,
        }
    return out


def fetch_quotes(symbols: list[str], timeout: int = DEFAULT_TIMEOUT) -> dict[str, dict]:
    """Fetch EGX quotes and RSI/EMA20/EMA50 from TradingView Egypt.

    Returns an empty dict on any network, HTTP, or parsing error so offline
    builds and tests degrade gracefully without failing.
    """
    cleaned = list(dict.fromkeys(s.strip().upper() for s in symbols if s and s.strip()))
    if not cleaned:
        return {}
    body = {
        "symbols": {
            "tickers": [f"EGX:{sym}" for sym in cleaned],
            "query": {"types": []},
        },
        "columns": list(COLUMNS),
    }
    req = urllib.request.Request(
        SCAN_URL,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
        payload = json.loads(raw)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
        logger.warning("TradingView Egypt overlay unavailable: %s", exc)
        return {}
    return parse_scan_response(payload)
