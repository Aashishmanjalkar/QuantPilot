from __future__ import annotations

import datetime as dt
from pathlib import Path
from typing import Any

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from quant.app import create_app
from quant.data import DataProviderError, FixtureProvider
from quant.scanner import SkippedTicker, classify, run_scan
from quant.universes import NIFTY_200, NIFTY_500, UNIVERSES, Universe

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "bars"


def flat_bars(last: dict[str, float], n: int = 24, extra: list[dict[str, float]] | None = None):
    """n-1 identical bars (high 10, low 9, close 9.5, volume 100), then `last`, then `extra`.

    With every earlier bar the same, the expected values are easy to work out by hand:
    resistance 10, support 9, average volume 100.
    """
    rows = [{"open": 9.5, "high": 10.0, "low": 9.0, "close": 9.5, "volume": 100.0}] * (n - 1)
    rows = [*rows, {"open": 9.5, **last}, *(extra or [])]
    index = pd.bdate_range("2021-01-04", periods=len(rows))
    return pd.DataFrame(rows, index=index)


def scan_day(bars: pd.DataFrame, n: int = 24) -> dt.date:
    return bars.index[n - 1].date()


BREAKOUT = {"high": 10.6, "low": 9.8, "close": 10.5, "volume": 200.0}


def test_breakout_with_volume_is_broke_out() -> None:
    bars = flat_bars(BREAKOUT)
    outcome = classify("X.NS", bars, scan_day(bars), lookback=3, near_pct=3, min_volume_ratio=1.5)
    assert not isinstance(outcome, SkippedTicker)
    kind, row = outcome
    assert kind == "broke_out"
    assert row.resistance == 10.0
    assert row.support == 9.0
    assert row.distance_pct == pytest.approx(5.0)  # 10.5 / 10 - 1
    assert row.channel_pct == pytest.approx(100 / 9)  # 10 / 9 - 1
    assert row.volume_ratio == pytest.approx(2.0)  # 200 / 100
    assert row.date == scan_day(bars)


def test_breakout_without_enough_volume_is_dropped() -> None:
    bars = flat_bars({**BREAKOUT, "volume": 120.0})
    outcome = classify("X.NS", bars, scan_day(bars), lookback=3, near_pct=3, min_volume_ratio=1.5)
    assert not isinstance(outcome, SkippedTicker)
    assert outcome[0] == "none"
    # A ratio of 0 turns the volume filter off.
    outcome = classify("X.NS", bars, scan_day(bars), lookback=3, near_pct=3, min_volume_ratio=0)
    assert not isinstance(outcome, SkippedTicker)
    assert outcome[0] == "broke_out"


def test_close_equal_to_resistance_is_near_not_breakout() -> None:
    # Same strict ">" as the breakout entry condition.
    bars = flat_bars({"high": 10.0, "low": 9.5, "close": 10.0, "volume": 500.0})
    outcome = classify("X.NS", bars, scan_day(bars), lookback=3, near_pct=3, min_volume_ratio=1.5)
    assert not isinstance(outcome, SkippedTicker)
    assert outcome[0] == "near"
    assert outcome[1].distance_pct == 0.0


@pytest.mark.parametrize(("close", "kind"), [(9.8, "near"), (9.7, "near"), (9.6, "none")])
def test_near_uses_distance_below_resistance(close: float, kind: str) -> None:
    # 9.7 is exactly 3% below 10; 9.6 is 4% below.
    bars = flat_bars({"high": 9.9, "low": 9.4, "close": close, "volume": 100.0})
    outcome = classify("X.NS", bars, scan_day(bars), lookback=3, near_pct=3, min_volume_ratio=1.5)
    assert not isinstance(outcome, SkippedTicker)
    assert outcome[0] == kind


def test_bars_after_as_of_are_ignored() -> None:
    """QP-STD-003: a later breakout must not leak into an earlier scan."""
    later = [{"open": 11.0, "high": 30.0, "low": 11.0, "close": 29.0, "volume": 9e9}]
    bars = flat_bars({"high": 9.9, "low": 9.4, "close": 9.8, "volume": 100.0}, extra=later)
    outcome = classify("X.NS", bars, scan_day(bars), lookback=3, near_pct=3, min_volume_ratio=1.5)
    assert not isinstance(outcome, SkippedTicker)
    kind, row = outcome
    assert (kind, row.close, row.resistance, row.volume_ratio) == ("near", 9.8, 10.0, 1.0)


def test_scan_bar_too_old_is_skipped() -> None:
    bars = flat_bars(BREAKOUT)
    as_of = scan_day(bars) + dt.timedelta(days=30)
    outcome = classify("X.NS", bars, as_of, lookback=3, near_pct=3, min_volume_ratio=1.5)
    assert outcome == SkippedTicker(ticker="X.NS", reason="no_data")


def test_short_history_is_skipped() -> None:
    bars = flat_bars(BREAKOUT, n=20)  # needs 21 bars: 20 for the volume average + the scan bar
    outcome = classify("X.NS", bars, bars.index[-1].date(), 3, 3, 1.5)
    assert outcome == SkippedTicker(ticker="X.NS", reason="not_enough_history")


def test_nifty_200_tickers_are_nse_symbols() -> None:
    assert 190 <= len(NIFTY_200.tickers) <= 200
    assert all(t.endswith(".NS") for t in NIFTY_200.tickers)


def test_nifty_500_tickers_are_nse_symbols() -> None:
    # 500 constituents less the five whose symbol contains "&".
    assert len(NIFTY_500.tickers) == 495
    assert all(t.endswith(".NS") and "&" not in t for t in NIFTY_500.tickers)


def test_scanner_offers_nifty_200_and_500() -> None:
    assert set(UNIVERSES) == {"nifty200", "nifty500"}


FIXTURE_UNIVERSE = {"test": Universe(key="test", name="Test", tickers=("DEMO", "NOPE"))}


@pytest.fixture
def client() -> TestClient:
    return TestClient(
        create_app(
            FixtureProvider(FIXTURES),
            universes=FIXTURE_UNIVERSE,
            today=lambda: dt.date(2024, 1, 31),
        )
    )


def test_scan_endpoint_reports_scanned_and_skipped(client: TestClient) -> None:
    res = client.get(
        "/scan/breakout",
        params={"universe": "test", "as_of": "2022-09-01", "min_volume_ratio": 0, "near_pct": 20},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["universe"] == "test"
    assert body["universe_name"] == "Test"
    assert body["data_source"] == "fixture"
    assert body["lookback"] == 20
    assert body["volume_window"] == 20
    assert body["scanned"] == 1
    assert body["skipped"] == [{"ticker": "NOPE", "reason": "no_data"}]
    # A 20% band with no volume filter puts DEMO in one of the two groups.
    rows = body["broke_out"] + body["near"]
    assert [r["ticker"] for r in rows] == ["DEMO"]
    assert dt.date.fromisoformat(rows[0]["date"]) <= dt.date(2022, 9, 1)


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"as_of": "2024-02-01"},
        {"as_of": "1999-12-31"},
        {"as_of": "2022-01-03", "universe": "sp500"},
        {"as_of": "2022-01-03", "lookback": 1},
        {"as_of": "2022-01-03", "near_pct": -1},
        {"as_of": "2022-01-03", "min_volume_ratio": 11},
    ],
)
def test_scan_endpoint_rejects_bad_query(client: TestClient, params: dict[str, Any]) -> None:
    res = client.get("/scan/breakout", params={"universe": "test", **params})
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "validation_error"


def test_scan_endpoint_502_when_every_fetch_fails() -> None:
    class Broken:
        name = "broken"

        def get_daily_bars(self, ticker: str, start: dt.date, end: dt.date) -> pd.DataFrame:
            raise DataProviderError("market data provider request failed")

    app = create_app(Broken(), universes=FIXTURE_UNIVERSE, today=lambda: dt.date(2024, 1, 31))
    res = TestClient(app).get("/scan/breakout", params={"universe": "test", "as_of": "2022-09-01"})
    assert res.status_code == 502
    assert res.json()["error"]["code"] == "data_provider_error"


def test_scan_retries_provider_failures_once() -> None:
    calls: list[str] = []
    bars = flat_bars(BREAKOUT)

    class Flaky:
        name = "flaky"

        def get_daily_bars(self, ticker: str, start: dt.date, end: dt.date) -> pd.DataFrame:
            calls.append(ticker)
            if calls.count(ticker) == 1:
                raise DataProviderError("database is locked")
            return bars

    scan = run_scan(
        Flaky(),
        "t",
        "T",
        ["A.NS", "B.NS"],
        as_of=scan_day(bars),
        fetch_start=bars.index[0].date(),
        lookback=3,
        near_pct=3,
        min_volume_ratio=1.5,
    )
    assert sorted(calls) == ["A.NS", "A.NS", "B.NS", "B.NS"]
    assert scan.skipped == []
    assert [r.ticker for r in scan.broke_out] == ["A.NS", "B.NS"]
