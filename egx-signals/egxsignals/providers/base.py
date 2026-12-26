"""Provider contract: a provider returns bars, never a bare price."""
from __future__ import annotations

from typing import Protocol

from ..models import BarSeries


class ProviderError(Exception):
    """The provider could not deliver data."""


class UnsupportedInterval(ProviderError):
    """This provider has no bars for the requested interval."""


class DataProvider(Protocol):
    name: str

    def daily(self, symbol: str, lookback_days: int = 400) -> BarSeries: ...

    def intraday(self, symbol: str, interval: str = "15m", lookback_days: int = 10) -> BarSeries: ...
