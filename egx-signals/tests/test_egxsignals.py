"""Comprehensive stdlib unittest suite for egx-signals."""
from __future__ import annotations

import json
import math
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import export_static
from egxsignals import engine, indicators, market
from egxsignals.config import CAIRO, MARKET_CLOSE, MARKET_OPEN
from egxsignals.models import Bar, BarSeries, Rule, Signal
from egxsignals.providers import MarketData, ProviderError, UnsupportedInterval, load_watchlist, tradingview
from egxsignals.providers.csvdrop import CsvDropProvider, _parse_time
from egxsignals.providers.http_json import HttpJsonProvider
from egxsignals.providers.yahoo import YahooProvider


def make_daily_bar(
    day: datetime,
    open_: float,
    high: float,
    low: float,
    close: float,
    volume: float = 1000.0,
) -> Bar:
    d = day.date()
    return Bar(
        start=datetime.combine(d, MARKET_OPEN, tzinfo=CAIRO),
        end=datetime.combine(d, MARKET_CLOSE, tzinfo=CAIRO),
        open=open_,
        high=high,
        low=low,
        close=close,
        volume=volume,
    )


def make_series(
    closes: list[float],
    volumes: list[float] | None = None,
    spread: float = 0.5,
    symbol: str = "TEST",
    interval: str = "1d",
    start_date: datetime | None = None,
) -> BarSeries:
    base = start_date or datetime(2026, 9, 1, tzinfo=CAIRO)
    bars: list[Bar] = []
    for idx, c in enumerate(closes):
        day = base + timedelta(days=idx)
        vol = volumes[idx] if volumes is not None else 1000.0
        bars.append(
            make_daily_bar(
                day,
                open_=max(0.01, c - spread * 0.2),
                high=c + spread,
                low=max(0.01, c - spread),
                close=c,
                volume=vol,
            )
        )
    return BarSeries(
        symbol=symbol,
        interval=interval,
        source="test",
        delay_minutes=0,
        bars=bars,
        fetched_at=base + timedelta(days=len(closes)),
    )


class TestIndicators(unittest.TestCase):
    def test_sma_basic_and_nan_isolation(self) -> None:
        self.assertEqual(indicators.sma([1.0, 2.0, 3.0, 4.0], 2), [None, 1.5, 2.5, 3.5])
        self.assertEqual(indicators.sma([1.0, 2.0], 0), [None, None])
        self.assertEqual(indicators.sma([1.0, 2.0], -3), [None, None])
        self.assertEqual(indicators.sma([1.0], 3), [None])
        # A single NaN must only affect windows containing it, not all later values.
        res = indicators.sma([1.0, float("nan"), 3.0, 4.0, 5.0], 2)
        self.assertIsNone(res[1])
        self.assertIsNone(res[2])
        self.assertAlmostEqual(res[3], 3.5)
        self.assertAlmostEqual(res[4], 4.5)

    def test_ema_exact_and_edge_cases(self) -> None:
        self.assertEqual(indicators.ema([10.0, 20.0, 30.0], 1), [10.0, 20.0, 30.0])
        self.assertEqual(indicators.ema([10.0, 20.0], 0), [None, None])
        self.assertEqual(indicators.ema([10.0, 20.0], 5), [None, None])
        res = indicators.ema([1.0, 2.0, 3.0, 4.0, 5.0], 3)
        self.assertEqual(res[:2], [None, None])
        # Seed = (1+2+3)/3 = 2.0, k = 0.5 -> 4*0.5+2*0.5 = 3.0 -> 5*0.5+3*0.5 = 4.0
        self.assertAlmostEqual(res[2], 2.0)
        self.assertAlmostEqual(res[3], 3.0)
        self.assertAlmostEqual(res[4], 4.0)

    def test_rsi_flat_up_down_and_invalid_period(self) -> None:
        flat = [10.0] * 25
        flat_rsi = indicators.rsi(flat, 14)
        self.assertIsNone(flat_rsi[13])
        self.assertAlmostEqual(flat_rsi[14], 50.0)
        self.assertAlmostEqual(flat_rsi[-1], 50.0)

        up = [float(i) for i in range(1, 25)]
        self.assertAlmostEqual(indicators.rsi(up, 14)[-1], 100.0)

        down = [float(50 - i) for i in range(25)]
        self.assertAlmostEqual(indicators.rsi(down, 14)[-1], 0.0)

        self.assertEqual(indicators.rsi(flat, 0), [None] * len(flat))
        self.assertEqual(indicators.rsi([1.0, 2.0], 14), [None, None])

    def test_macd_alignment(self) -> None:
        vals = [100.0 + i * 0.5 + math.sin(i * 0.4) * 3.0 for i in range(60)]
        line, sig, hist = indicators.macd(vals, fast=12, slow=26, signal=9)
        self.assertIsNone(line[24])
        self.assertIsNotNone(line[25])
        self.assertIsNone(sig[32])
        self.assertIsNotNone(sig[33])
        self.assertIsNotNone(hist[33])
        for l_v, s_v, h_v in zip(line[33:], sig[33:], hist[33:]):
            self.assertAlmostEqual(h_v, l_v - s_v, places=10)

        _, sig0, hist0 = indicators.macd(vals, fast=12, slow=26, signal=0)
        self.assertTrue(all(x is None for x in sig0))
        self.assertTrue(all(x is None for x in hist0))

    def test_true_range_and_atr(self) -> None:
        b0 = make_daily_bar(datetime(2026, 12, 1, tzinfo=CAIRO), 10, 12, 9, 11)
        b1 = make_daily_bar(datetime(2026, 12, 2, tzinfo=CAIRO), 15, 16, 14, 15)  # gap up: |16-11|=5
        tr = indicators.true_range([b0, b1])
        self.assertAlmostEqual(tr[0], 3.0)
        self.assertAlmostEqual(tr[1], 5.0)
        self.assertEqual(indicators.atr([b0, b1], 0), [None, None])
        self.assertEqual(indicators.atr([b0, b1], 3), [None, None])
        atr2 = indicators.atr([b0, b1], 2)
        self.assertIsNone(atr2[0])
        self.assertAlmostEqual(atr2[1], 4.0)

    def test_highest_lowest_guards(self) -> None:
        self.assertEqual(indicators.highest([1.0, 5.0, 3.0], 0), [None, None, None])
        self.assertEqual(indicators.lowest([1.0, 5.0, 3.0], -1), [None, None, None])
        self.assertEqual(indicators.highest([1.0, 5.0, 3.0, 2.0], 2), [None, 5.0, 5.0, 3.0])
        self.assertEqual(indicators.lowest([1.0, 5.0, 3.0, 2.0], 2), [None, 1.0, 3.0, 2.0])


class TestModelsAndMarket(unittest.TestCase):
    def test_bar_validity_and_yahoo_open_tolerance(self) -> None:
        start = datetime(2026, 12, 24, 10, 0, tzinfo=CAIRO)
        end = datetime(2026, 12, 24, 14, 30, tzinfo=CAIRO)
        # Valid bar where open is slightly above high (observed in real Yahoo EGX data).
        self.assertTrue(Bar(start, end, 129.97, 129.87, 127.75, 127.75, 100.0).is_valid())
        # Invalid bars.
        self.assertFalse(Bar(start, end, float("nan"), 10, 9, 9.5, 10).is_valid())
        self.assertFalse(Bar(start, end, 10, float("inf"), 9, 9.5, 10).is_valid())
        self.assertFalse(Bar(start, end, 0, 10, 9, 9.5, 10).is_valid())
        self.assertFalse(Bar(start, end, 10, 10, 9, 0, 10).is_valid())
        self.assertFalse(Bar(start, end, 10, 8, 9, 8.5, 10).is_valid())
        self.assertFalse(Bar(start, end, 10, 10, 9, 9.5, -1).is_valid())
        self.assertFalse(Bar(end, start, 10, 10, 9, 9.5, 10).is_valid())

    def test_series_dedupes_sorts_and_empty_last_close_is_none(self) -> None:
        d1 = datetime(2026, 12, 23, tzinfo=CAIRO)
        d2 = datetime(2026, 12, 24, tzinfo=CAIRO)
        b1 = make_daily_bar(d1, 10, 11, 9, 10)
        b2_old = make_daily_bar(d2, 10, 12, 10, 11)
        b2_new = make_daily_bar(d2, 10, 13, 10, 12)
        series = BarSeries("COMI", "1d", "test", 0, [b2_old, b1, b2_new], fetched_at=d2)
        self.assertEqual(len(series.bars), 2)
        self.assertAlmostEqual(series.last_close(), 12.0)
        self.assertAlmostEqual(series.change_pct(), 20.0)

        empty = BarSeries("EMPTY", "1d", "test", 0, [], fetched_at=d2)
        self.assertIsNone(empty.last_close())
        self.assertIsNone(empty.to_dict(d2)["last_close"])
        self.assertTrue(empty.is_stale(d2))

    def test_daily_staleness_skips_egx_weekend(self) -> None:
        thu_close = make_daily_bar(datetime(2026, 12, 24, tzinfo=CAIRO), 10, 11, 9, 10)
        series = BarSeries("COMI", "1d", "yahoo", 0, [thu_close], fetched_at=thu_close.end)

        # Sunday morning before open: wall-clock age is ~67h, but 0 sessions missed.
        sun_morning = datetime(2026, 12, 27, 9, 30, tzinfo=CAIRO)
        self.assertFalse(series.is_stale(sun_morning))
        self.assertGreater(series.bar_age_minutes(sun_morning), 4000.0)

        # Tuesday morning: Sun & Mon sessions missed -> stale!
        tue_morning = datetime(2026, 12, 29, 10, 0, tzinfo=CAIRO)
        self.assertTrue(series.is_stale(tue_morning))

    def test_intraday_staleness_respects_interval_prefix(self) -> None:
        bar = Bar(
            start=datetime(2026, 12, 24, 12, 0, tzinfo=CAIRO),
            end=datetime(2026, 12, 24, 12, 5, tzinfo=CAIRO),
            open=10,
            high=10.5,
            low=9.5,
            close=10.2,
            volume=500,
        )
        s5 = BarSeries("COMI", "5m", "test", 0, [bar], fetched_at=bar.end)
        self.assertFalse(s5.is_stale(datetime(2026, 12, 24, 12, 14, tzinfo=CAIRO)))
        self.assertTrue(s5.is_stale(datetime(2026, 12, 24, 12, 16, tzinfo=CAIRO)))

    def test_market_status_pre_open_and_dst(self) -> None:
        # Sunday 08:30 Cairo -> closed, opens TODAY (Sun 10:00), NOT Mon!
        sun_pre = datetime(2026, 12, 27, 8, 30, tzinfo=CAIRO)
        self.assertFalse(market.is_open(sun_pre))
        st_pre = market.status(sun_pre)
        self.assertIn("Sun 10:00", st_pre["detail"])

        # Thursday 08:30 Cairo -> opens Thu 10:00, NOT Sun!
        thu_pre = datetime(2026, 12, 24, 8, 30, tzinfo=CAIRO)
        self.assertIn("Thu 10:00", market.status(thu_pre)["detail"])

        # Exact open & close boundaries.
        self.assertTrue(market.is_open(datetime(2026, 12, 27, 10, 0, tzinfo=CAIRO)))
        self.assertTrue(market.is_open(datetime(2026, 12, 27, 14, 29, 59, tzinfo=CAIRO)))
        self.assertFalse(market.is_open(datetime(2026, 12, 27, 14, 30, tzinfo=CAIRO)))

        # Weekend closed, opens Sunday.
        fri = datetime(2026, 12, 25, 12, 0, tzinfo=CAIRO)
        self.assertFalse(market.is_open(fri))
        self.assertIn("Sun 10:00", market.status(fri)["detail"])

        # Summer DST (UTC+3): 07:30 UTC == 10:30 Cairo -> open.
        summer_utc = datetime(2026, 7, 1, 7, 30, tzinfo=timezone.utc)
        self.assertTrue(market.is_open(summer_utc))
        # Winter (UTC+2): 07:30 UTC == 09:30 Cairo -> closed.
        winter_utc = datetime(2026, 12, 27, 7, 30, tzinfo=timezone.utc)
        self.assertFalse(market.is_open(winter_utc))


class TestEngine(unittest.TestCase):
    def test_requires_min_bars(self) -> None:
        self.assertIsNone(engine.evaluate(make_series([10.0] * 59)))

    def test_flat_series_no_false_rsi_signal(self) -> None:
        closes = [10.0] * 70 + [9.9]
        sig = engine.evaluate(make_series(closes))
        if sig is not None:
            rule_names = {r.name for r in sig.rules}
            self.assertNotIn("rsi_reversal", rule_names)

    def test_cross_state_breaks_on_leading_none(self) -> None:
        fast = [None, None, 1.0, 2.0]
        slow = [None, None, 1.5, 1.5]
        self.assertEqual(engine._cross_state(fast, slow, 3, lookback=3), "up")
        self.assertIsNone(engine._cross_state(fast, slow, 0, lookback=3))
        self.assertIsNone(engine._cross_state(fast, slow, 3, lookback=0))

    def test_bullish_signal_and_prior_volume_ratio(self) -> None:
        # Mild downtrend then steady lift so EMA20 crosses EMA50 on the breakout bar
        # with volume = 1.52x prior avg (self-included 20-bar avg would dilute to 1.48x < 1.5x).
        closes = [40.0 - i * 0.01 for i in range(55)] + [39.5, 39.6, 39.7, 39.9, 40.3, 41.2]
        volumes = [1000.0] * (len(closes) - 1) + [1520.0]
        series = make_series(closes, volumes=volumes, spread=0.2, symbol="BULL")
        sig = engine.evaluate(series, now=series.newest.end)
        self.assertIsNotNone(sig)
        self.assertEqual(sig.direction, "up")
        self.assertGreaterEqual(sig.confirmations, 2)
        self.assertIn("breakout", {r.name for r in sig.rules})
        self.assertIn("ema_cross", {r.name for r in sig.rules})
        self.assertAlmostEqual(sig.indicators["volume_ratio"], 1.52, places=2)
        self.assertLess(sig.stop, sig.entry)
        self.assertGreater(sig.target1, sig.entry)
        self.assertGreater(sig.target2, sig.target1)
        self.assertGreater(sig.risk_reward(), 0)

        # Single-rule case (low volume suppresses breakout): verify only if <2 rules returns None
        low_vol_series = make_series(closes, volumes=[1000.0] * len(closes), spread=0.2, symbol="LOWV")
        low_sig = engine.evaluate(low_vol_series, now=low_vol_series.newest.end)
        if low_sig is not None:
            self.assertNotIn("breakout", {r.name for r in low_sig.rules})

    def test_stop_target_floor_for_penny_stock(self) -> None:
        closes = [1.0 - i * 0.005 for i in range(55)] + [0.75, 0.78, 0.82, 0.88, 1.1, 1.3]
        volumes = [1000.0] * (len(closes) - 1) + [5000.0]
        series = make_series(closes, volumes=volumes, spread=0.5, symbol="PENNY")
        sig = engine.evaluate(series, now=series.newest.end)
        if sig is not None:
            self.assertGreater(sig.stop, 0)
            self.assertGreater(sig.target1, 0)
            self.assertGreater(sig.target2, 0)

    def test_describe_uses_provided_now_and_neutral_tie(self) -> None:
        series = make_series([10.0] * 60)
        fixed_now = series.newest.end + timedelta(minutes=123)
        desc = engine.describe(series, now=fixed_now)
        self.assertAlmostEqual(desc["bar_age_minutes"], 123.0)
        self.assertEqual(desc["trend"], "محايد")

        short_desc = engine.describe(make_series([10.0] * 5), now=fixed_now)
        for key in ("rsi14", "ema20", "ema50", "trend"):
            self.assertIn(key, short_desc)
            self.assertIsNone(short_desc[key])

    def test_signal_risk_reward_zero_risk(self) -> None:
        now = datetime(2026, 12, 24, 14, 30, tzinfo=CAIRO)
        sig = Signal(
            symbol="X",
            timeframe="يومي",
            direction="up",
            price=10,
            entry=10,
            stop=10,
            target1=12,
            target2=14,
            rules=[Rule("a", "up", "a"), Rule("b", "up", "b")],
            indicators={},
            bar_time=now,
            bar_age_minutes=0,
            delay_minutes=0,
            source="test",
            is_stale=False,
        )
        self.assertIsNone(sig.risk_reward())

    def test_scan_skips_and_logs_bad_series(self) -> None:
        good = make_series([50.0 - i * 0.25 for i in range(55)] + [37.0, 38.0, 39.0, 41.0, 46.0, 49.0], symbol="GOOD")
        with mock.patch("egxsignals.engine.evaluate", side_effect=[RuntimeError("boom"), None]):
            with self.assertLogs("egxsignals.engine", level="WARNING"):
                out = engine.scan([good, good])
        self.assertEqual(out, [])


class TestProviders(unittest.TestCase):
    def test_load_watchlist_dedupes_and_strips(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            wl = Path(tmp) / "watchlist.txt"
            wl.write_text("# header\ncomi,CIB\n\nHRHO # comment\nCOMI\n", encoding="utf-8")
            self.assertEqual(load_watchlist(wl), ["COMI", "HRHO"])
            self.assertEqual(load_watchlist(Path(tmp) / "missing.txt"), [])

    def test_market_data_preserves_empty_watchlist_and_freshness(self) -> None:
        md = MarketData(symbols=[])
        self.assertEqual(md.symbols, [])
        self.assertEqual(md.scan(), [])
        s_summer = make_series([10.0, 11.0], symbol="COMI", start_date=datetime(2026, 9, 1, tzinfo=CAIRO))
        summary = md.freshness_summary_from([s_summer], now=s_summer.newest.end + timedelta(minutes=60))
        self.assertAlmostEqual(summary["bar_age_minutes"], 60.0)
        self.assertEqual(summary["delay_minutes"], 0)
        self.assertIn("+03:00", summary["bar_time"])

        s_winter = make_series([10.0, 11.0], symbol="COMI", start_date=datetime(2026, 12, 1, tzinfo=CAIRO))
        summary_w = md.freshness_summary_from([s_winter], now=s_winter.newest.end + timedelta(minutes=30))
        self.assertIn("+02:00", summary_w["bar_time"])

    def test_csvdrop_parsing_and_path_traversal_guard(self) -> None:
        self.assertEqual(_parse_time("2026-12-24").tzinfo, CAIRO)
        self.assertEqual(_parse_time("2026-12-24T10:00:00Z").hour, 12)
        with self.assertRaises(ProviderError):
            _parse_time("not-a-date")

        with tempfile.TemporaryDirectory() as tmp:
            drop = Path(tmp)
            csv_file = drop / "COMI.csv"
            csv_file.write_text(
                "\ufeffDate,Open,High,Low,Close,Volume\n"
                "2026-12-23,100,105,99,104,5000\n"
                "bad-date,100,105,99,104,5000\n"
                "2026-12-24,104,108,103,107,NaN\n"
                "2026-12-25,107,110,106,109,\n",
                encoding="utf-8",
            )
            bad_file = drop / "BAD.csv"
            bad_file.write_text("date,open,high,low,close,volume\n2026-12-24,0,0,0,0,0\n", encoding="utf-8")

            provider = CsvDropProvider()
            with mock.patch("egxsignals.providers.csvdrop.DAILY_DROP_DIR", drop):
                series = provider.daily("comi")
                self.assertEqual(len(series.bars), 2)
                self.assertEqual(series.bars[-1].volume, 0.0)
                with self.assertRaises(ProviderError):
                    provider.daily("../COMI")
                with self.assertRaises(ProviderError):
                    provider.daily("BAD")

    def test_http_json_validation_and_mock_fetch(self) -> None:
        provider = HttpJsonProvider()
        with mock.patch.dict("os.environ", {}, clear=True):
            with self.assertRaises(UnsupportedInterval):
                provider.intraday("COMI")
        with mock.patch.dict("os.environ", {"EGX_INTRADAY_FEED_URL": "file:///etc/passwd"}):
            with self.assertRaises(ProviderError):
                provider.intraday("COMI")

        class FakeResp:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "bars": [
                        {"t": "2026-12-24T08:00:00Z", "o": 10, "h": 11, "l": 9.5, "c": 10.5, "v": 100},
                        {"t": "bad", "o": 10, "h": 11, "l": 9.5, "c": 10.5},
                    ]
                }

        fake_requests = mock.MagicMock()
        fake_requests.get.return_value = FakeResp()
        with mock.patch.dict(
            "os.environ",
            {"EGX_INTRADAY_FEED_URL": "https://example.com/bars?s={symbol}", "EGX_INTRADAY_DELAY_MINUTES": "-5"},
        ):
            with mock.patch.dict(sys.modules, {"requests": fake_requests}):
                series = provider.intraday("comi&x=1")
                self.assertEqual(series.delay_minutes, 0)
                self.assertEqual(len(series.bars), 1)
                called_url = fake_requests.get.call_args.args[0]
                self.assertIn("COMI%26X%3D1", called_url)

    def test_yahoo_provider_skips_nan_and_handles_utc_index(self) -> None:
        class FakeFrame:
            def __init__(self, rows):
                self._rows = rows

            def iterrows(self):
                return iter(self._rows)

        ts_utc = datetime(2026, 12, 23, 22, 0, tzinfo=timezone.utc)  # 2026-12-24 00:00 Cairo
        frame = FakeFrame(
            [
                (ts_utc, {"Open": 10.0, "High": 12.0, "Low": 9.0, "Close": 11.0, "Volume": float("nan")}),
                (ts_utc + timedelta(days=1), {"Open": float("nan"), "High": 12.0, "Low": 9.0, "Close": 11.0, "Volume": 100.0}),
            ]
        )
        provider = YahooProvider()
        with mock.patch.object(provider, "_history", return_value=frame):
            series = provider.daily("comi")
        self.assertEqual(series.symbol, "COMI")
        self.assertEqual(len(series.bars), 1)
        self.assertEqual(series.bars[0].start.date().isoformat(), "2026-12-24")
        self.assertEqual(series.bars[0].volume, 0.0)


class TestExportStatic(unittest.TestCase):
    def test_safe_json_for_script_and_nan_rejected(self) -> None:
        blob = export_static.safe_json_for_script({"x": "</script><ScRiPt><!--\u2028\u2029"})
        self.assertNotIn("<", blob)
        self.assertNotIn(">", blob)
        self.assertNotIn("\u2028", blob)
        self.assertNotIn("\u2029", blob)
        self.assertEqual(json.loads(blob)["x"], "</script><ScRiPt><!--\u2028\u2029")
        with self.assertRaises(ValueError):
            export_static.safe_json_for_script({"bad": float("nan")})

    def test_write_site_honors_out_dir_and_escapes_html(self) -> None:
        payload = {
            "generated_at": "2026-12-26T06:00:00+02:00",
            "generated_at_label": "<b>2026-12-26</b>",
            "market": {"is_open": False, "label": "closed", "detail": "test", "now": "", "timezone": "Africa/Cairo"},
            "sources": {"daily": {"provider": "yahoo"}, "intraday": {"available": False, "reason": "__DISCLAIMER__"}},
            "freshness": {"bar_time": None, "bar_time_label": None, "bar_age_minutes": None},
            "symbols": [],
            "failed": [],
            "quotes": [],
            "signals": [],
            "timeframes": [],
            "charts": {},
            "disclaimer": '<img src=x onerror="alert(1)">',
        }
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "out_site"
            idx = export_static.write_site(payload, out_dir=out_dir)
            self.assertEqual(idx, out_dir / "index.html")
            html = idx.read_text(encoding="utf-8")
            self.assertNotIn("<img src=x", html)
            self.assertIn("&lt;img src=x", html)
            self.assertNotIn("<b>2026-12-26</b>", html)
            self.assertIn("./static/static_app.js", html)
            self.assertIn("./data.js", html)

            data_js = (out_dir / "data.js").read_text(encoding="utf-8")
            self.assertTrue(data_js.startswith("window.__DATA__ = "))
            parsed_js = json.loads(data_js[len("window.__DATA__ = ") :].rstrip().rstrip(";"))
            self.assertEqual(parsed_js["sources"]["intraday"]["reason"], "__DISCLAIMER__")
            self.assertTrue((out_dir / "static" / "static_app.js").is_file())
            self.assertTrue((out_dir / "static" / "style.css").is_file())

    def test_recompute_from_payload_fixes_flat_rsi_and_trend(self) -> None:
        base_ts = int(datetime(2026, 9, 1, 10, 0, tzinfo=CAIRO).timestamp())
        bars = [
            {"time": base_ts + i * 86400, "open": 71.05, "high": 71.05, "low": 71.05, "close": 71.05, "volume": 100.0}
            for i in range(60)
        ]
        stale_payload = {
            "generated_at": "2026-12-26T06:00:00+02:00",
            "symbols": ["FLAT"],
            "failed": [],
            "quotes": [{"symbol": "FLAT", "rsi14": 100.0, "trend": "هابط", "last_close": 71.05}],
            "signals": [],
            "charts": {
                "FLAT": {
                    "symbol": "FLAT",
                    "interval": "1d",
                    "source": "yahoo",
                    "delay_minutes": 0,
                    "fetched_at": "2026-12-26T06:00:00+02:00",
                    "note": "",
                    "bars": bars,
                    "ema20": [],
                    "ema50": [],
                }
            },
        }
        rebuilt = export_static.recompute_from_payload(stale_payload)
        q = rebuilt["quotes"][0]
        self.assertAlmostEqual(q["rsi14"], 50.0)
        self.assertEqual(q["trend"], "محايد")
        self.assertGreater(len(rebuilt["charts"]["FLAT"]["ema20"]), 0)
        self.assertGreater(len(rebuilt["charts"]["FLAT"]["ema50"]), 0)

    def test_existing_site_data_integrity(self) -> None:
        data_path = ROOT / "site" / "data.json"
        if not data_path.is_file():
            alt = ROOT.parent / "signals" / "data.json"
            data_path = alt if alt.is_file() else data_path
        if not data_path.is_file():
            self.skipTest("data.json not present")
        raw = data_path.read_text(encoding="utf-8")
        self.assertNotIn("openrouter", raw.lower())
        data = json.loads(raw)
        self.assertGreaterEqual(len(data["quotes"]), 30)
        for quote in data["quotes"]:
            sym = quote["symbol"]
            self.assertIn(sym, data["charts"])
            self.assertGreater(quote["last_close"], 0)
            self.assertTrue(math.isfinite(quote["last_close"]))
            self.assertIsInstance(quote.get("data_quality", []), list)
            self.assertIn(quote.get("price_source", "yahoo"), ("yahoo", "tradingview", "csv-drop"))
            bars = data["charts"][sym]["bars"]
            times = [b["time"] for b in bars]
            self.assertEqual(times, sorted(times))
            self.assertEqual(len(times), len(set(times)))
            if (
                len({b["close"] for b in bars}) == 1
                and len(bars) >= 50
                and quote.get("price_source", "yahoo") != "tradingview"
            ):
                self.assertAlmostEqual(quote["rsi14"], 50.0)
                self.assertEqual(quote["trend"], "محايد")


class TestTradingViewAndQuality(unittest.TestCase):
    def test_parse_scan_response_and_filters(self) -> None:
        payload = {
            "totalCount": 4,
            "data": [
                {
                    "s": "EGX:ORAS",
                    "d": ["ORAS", 729.32, 710.01, 730, 710.01, 448833, 2.7197, "EGP", "delayed_streaming_900", 45.1954, 733.7002, 764.4712],
                },
                {
                    "s": "NASDAQ:AAPL",
                    "d": ["AAPL", 200.0, 199.0, 201.0, 198.0, 1000, 0.5, "USD", "streaming", 55.0, 198.0, 195.0],
                },
                {
                    "s": "EGX:BAD",
                    "d": ["BAD", float("nan"), 1.0, 1.0, 1.0, -5, 0.0, "EGP", "delayed_streaming_900", 50.0, 1.0, 1.0],
                },
                {"s": "EGX:SHORT", "d": ["SHORT", 10.0]},
            ],
        }
        parsed = tradingview.parse_scan_response(payload)
        self.assertEqual(list(parsed.keys()), ["ORAS"])
        oras = parsed["ORAS"]
        self.assertAlmostEqual(oras["close"], 729.32)
        self.assertAlmostEqual(oras["change_pct"], 2.72)
        self.assertEqual(oras["delay_minutes"], 15)
        self.assertEqual(oras["currency"], "EGP")
        self.assertAlmostEqual(oras["rsi14"], 45.195)
        self.assertAlmostEqual(oras["ema20"], 733.7)
        self.assertAlmostEqual(oras["ema50"], 764.471)
        self.assertEqual(tradingview.parse_scan_response([]), {})
        self.assertEqual(tradingview.parse_scan_response({"data": "bad"}), {})

    def test_fetch_quotes_graceful_on_network_error(self) -> None:
        with mock.patch("urllib.request.urlopen", side_effect=OSError("network down")):
            self.assertEqual(tradingview.fetch_quotes(["ORAS"]), {})
        self.assertEqual(tradingview.fetch_quotes([]), {})

    def test_stale_feed_detection_and_signal_suppression(self) -> None:
        # Frozen closes (ORAS pattern) -> flagged stale_feed, no signal
        frozen = make_series([71.05] * 70, volumes=[0.0] * 70, spread=0.0, symbol="ORAS")
        q = engine.inspect_quality(frozen)
        self.assertTrue(q["stale_feed"])
        self.assertIn("stale_feed", q["flags"])
        self.assertIsNone(engine.evaluate(frozen))

        # Moving closes but zero volume in last 20 bars -> flagged stale_feed, signal suppressed
        closes = [40.0 - i * 0.01 for i in range(55)] + [39.5, 39.6, 39.7, 39.9, 40.3, 41.2]
        vols = [1000.0] * 41 + [0.0] * 20
        zero_vol_series = make_series(closes, volumes=vols, spread=0.2, symbol="ZVOL")
        self.assertTrue(engine.inspect_quality(zero_vol_series)["stale_feed"])
        self.assertIsNone(engine.evaluate(zero_vol_series))

    def test_possible_split_detection_and_rsi_suppression(self) -> None:
        # Simulate POUL unadjusted -74.6% cliff followed by recovery from oversold RSI
        closes = [38.2] * 30 + [9.71] * 20 + [9.0, 8.5, 8.0, 7.5, 7.0, 6.5, 6.2, 6.0, 6.1, 6.3]
        series = make_series(closes, volumes=[5000.0] * len(closes), spread=0.1, symbol="POUL")
        q = engine.inspect_quality(series)
        self.assertTrue(q["possible_split"])
        self.assertIn("possible_split", q["flags"])
        self.assertIsNotNone(q["split_event"])
        self.assertAlmostEqual(q["split_event"]["change_pct"], -74.6, places=1)
        sig = engine.evaluate(series, now=series.newest.end)
        if sig is not None:
            self.assertNotIn("rsi_reversal", {r.name for r in sig.rules})

    def test_recompute_with_mocked_tradingview_overlay(self) -> None:
        base_ts = int(datetime(2026, 9, 1, 10, 0, tzinfo=CAIRO).timestamp())

        def make_chart(sym: str, closes: list[float], volumes: list[float], bad_ohlc: bool = False) -> dict:
            bars = []
            for i, (c, v) in enumerate(zip(closes, volumes)):
                hi = c - 0.1 if (bad_ohlc and i == 0) else c + 0.2
                bars.append({"time": base_ts + i * 86400, "open": c, "high": hi, "low": max(0.01, c - 0.2), "close": c, "volume": v})
            return {
                "symbol": sym,
                "interval": "1d",
                "source": "yahoo",
                "delay_minutes": 0,
                "fetched_at": "2026-12-26T06:00:00+02:00",
                "note": "End-of-day bars",
                "bars": bars,
                "ema20": [],
                "ema50": [],
            }

        payload = {
            "generated_at": "2026-12-26T06:00:00+02:00",
            "symbols": ["ORAS", "POUL", "BINV", "COMI"],
            "failed": [],
            "quotes": [],
            "signals": [],
            "sources": {"daily": {"provider": "yahoo", "interval": "1d", "delay_minutes": 0}},
            "charts": {
                "ORAS": make_chart("ORAS", [71.05] * 60, [0.0] * 60),
                "POUL": make_chart("POUL", [38.2] * 30 + [9.71] * 29 + [6.3], [1000.0] * 60),
                "BINV": make_chart("BINV", [49.0 + i * (0.82 / 59) for i in range(60)], [1000.0] * 60),
                "COMI": make_chart("COMI", [125.0 + i * (2.75 / 59) for i in range(60)], [1000.0] * 60, bad_ohlc=True),
            },
        }
        tv_mock = {
            "ORAS": {"symbol": "ORAS", "close": 729.32, "change_pct": 2.72, "currency": "EGP", "delay_minutes": 15, "rsi14": 45.2, "ema20": 733.7, "ema50": 764.47},
            "POUL": {"symbol": "POUL", "close": 6.3, "change_pct": 0.8, "currency": "EGP", "delay_minutes": 15, "rsi14": 32.18, "ema20": 6.61, "ema50": 7.67},
            "BINV": {"symbol": "BINV", "close": 49.3, "change_pct": -1.1, "currency": "EGP", "delay_minutes": 15, "rsi14": 41.52, "ema20": 50.34, "ema50": 51.81},
            "COMI": {"symbol": "COMI", "close": 127.75, "change_pct": -1.71, "currency": "EGP", "delay_minutes": 15, "rsi14": 54.5, "ema20": 126.3, "ema50": 126.7},
        }
        rebuilt = export_static.recompute_from_payload(payload, tv_quotes=tv_mock)
        qmap = {q["symbol"]: q for q in rebuilt["quotes"]}

        # ORAS frozen -> overlaid from TV
        self.assertEqual(qmap["ORAS"]["last_close"], 729.32)
        self.assertEqual(qmap["ORAS"]["price_source"], "tradingview")
        self.assertEqual(qmap["ORAS"]["trend"], "هابط")
        self.assertIn("stale_feed", qmap["ORAS"]["data_quality"])
        self.assertIn("729.32", qmap["ORAS"]["warning"])
        self.assertIn("71.05", rebuilt["charts"]["ORAS"]["chart_warning"])
        self.assertEqual(rebuilt["charts"]["ORAS"]["bars"][-1]["close"], 71.05)  # raw bar untouched!

        # POUL split -> overlaid from TV, raw bars preserved
        self.assertIn("possible_split", qmap["POUL"]["data_quality"])
        self.assertEqual(qmap["POUL"]["ema50"], 7.67)
        self.assertEqual(qmap["POUL"]["rsi14"], 32.18)
        self.assertEqual(qmap["POUL"]["price_source"], "tradingview")
        self.assertIsNotNone(rebuilt["charts"]["POUL"]["split_event"])
        self.assertIn("live_quote", rebuilt["charts"]["POUL"])

        # BINV >0.2% diff -> overlaid from TV
        self.assertEqual(qmap["BINV"]["last_close"], 49.3)
        self.assertEqual(qmap["BINV"]["price_source"], "tradingview")
        self.assertIsNotNone(qmap["BINV"]["warning"])

        # COMI matches Yahoo exactly -> stays yahoo, OHLC anomaly counted
        self.assertEqual(qmap["COMI"]["price_source"], "yahoo")
        self.assertIsNone(qmap["COMI"]["warning"])
        self.assertEqual(rebuilt["charts"]["COMI"]["ohlc_anomalies"], 1)
        self.assertEqual(rebuilt["sources"]["daily"]["ohlc_anomalies"], 1)

        # Live overlay metadata accurate
        overlay = rebuilt["sources"]["live_overlay"]
        self.assertTrue(overlay["active"])
        self.assertEqual(overlay["provider"], "tradingview")
        self.assertEqual(overlay["overlaid_symbols"], ["BINV", "ORAS", "POUL"])
        self.assertEqual(overlay["stale_symbols"], ["ORAS"])
        self.assertEqual(overlay["split_symbols"], ["POUL"])


if __name__ == "__main__":
    unittest.main()
