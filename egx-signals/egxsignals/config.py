"""Runtime configuration for the EGX signals platform."""
from __future__ import annotations

import os
from datetime import time
from pathlib import Path
from zoneinfo import ZoneInfo

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
CACHE_DIR = DATA_DIR / "cache"
INTRADAY_DROP_DIR = DATA_DIR / "intraday"
DAILY_DROP_DIR = DATA_DIR / "daily"
WATCHLIST_PATH = BASE_DIR / "config" / "watchlist.txt"

CAIRO = ZoneInfo("Africa/Cairo")

# --- delay policy -----------------------------------------------------------
INTRADAY_INTERVAL = "15m"
INTRADAY_INTERVAL_MINUTES = 15
INTRADAY_DELAY_MINUTES = 15
DAILY_DELAY_MINUTES = 0

STALE_FACTOR = 2.0

# --- market calendar (EGX trades Sunday-Thursday) ---------------------------
MARKET_OPEN = time(10, 0)
MARKET_CLOSE = time(14, 30)
TRADING_WEEKDAYS = {6, 0, 1, 2, 3}  # Mon=0 ... Sun=6

# --- cache ------------------------------------------------------------------
DAILY_CACHE_TTL_SECONDS = 300
INTRADAY_CACHE_TTL_SECONDS = 120

# --- delivery ---------------------------------------------------------------
TELEGRAM_TOKEN_ENV = "TELEGRAM_BOT_TOKEN"
TELEGRAM_CHAT_ENV = "TELEGRAM_CHAT_ID"
INTRADAY_FEED_URL_ENV = "EGX_INTRADAY_FEED_URL"

DISCLAIMER_AR = "شرط فني على بيانات متأخرة، مش توصية شراء أو بيع."


def telegram_token() -> str | None:
    return (os.environ.get(TELEGRAM_TOKEN_ENV) or "").strip() or None


def telegram_chat() -> str | None:
    return (os.environ.get(TELEGRAM_CHAT_ENV) or "").strip() or None


def intraday_feed_url() -> str | None:
    return (os.environ.get(INTRADAY_FEED_URL_ENV) or "").strip() or None
