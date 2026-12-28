from __future__ import annotations

import datetime as dt
import subprocess
import sys
from pathlib import Path
from typing import Any

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from quant.app import create_app
from quant.data import (
    CachingProvider,
    DataError,
    DataProviderError,
    FixtureProvider,
    MemoryBarCache,
    SqliteBarCache,
    parse_lookup,
    validate_bars,
)
from quant.schema import BacktestResult

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "fixtures" / "bars"


def demo_strategy(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "name": "RSI mean reversion",
        "ticker": "DEMO",
        "start_date": "2022-01-01",
        "end_date": "2023-12-31",
        "initial_capital": 10000,
        "entry": {"period": 14, "operator": "below", "threshold": 35},
        "exit": {"period": 14, "operator": "above", "threshold": 60},
    }
    body.update(overrides)
    return body


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app(FixtureProvider(FIXTURES)))


def test_health(client: TestClient) -> None:
    assert client.get("/health").json() == {"status": "ok", "data_provider": "fixture"}


def test_validate_normalizes_defaults(client: TestClient) -> None:
    res = client.post("/strategies/validate", json=demo_strategy())
    assert res.status_code == 200
    body = res.json()
    assert body["schema_version"] == 1
    assert body["costs"] == {"commission_bps": 5.0, "slippage_bps": 5.0}
    assert body["position_sizing"] == {"kind": "fraction_of_equity", "fraction": 1.0}


@pytest.mark.parametrize(
    ("overrides", "path"),
    [
        ({"end_date": "2021-01-01"}, ""),
        ({"ticker": "aapl; drop"}, "ticker"),
        ({"entry": {"period": 1, "operator": "below", "threshold": 30}}, "entry.period"),
        ({"unknown": 1}, "unknown"),
        (
            {"entry": {"indicator": "breakout", "lookback": 1, "direction": "up"}},
            "entry.lookback",
        ),
        ({"exit": {"indicator": "macd", "period": 14}}, "exit.indicator"),
        ({"stop_loss": {"pct": 0}}, "stop_loss.pct"),
        ({"stop_loss": {"pct": 60}}, "stop_loss.pct"),
    ],
)
def test_validate_rejects_invalid(client: TestClient, overrides: dict[str, Any], path: str) -> None:
    res = client.post("/strategies/validate", json=demo_strategy(**overrides))
    assert res.status_code == 422
    error = res.json()["error"]
    assert error["code"] == "validation_error"
    assert path in [d["path"] for d in error["details"]]


def test_backtest_on_fixture(client: TestClient) -> None:
    res = client.post("/backtest", json={"strategy": demo_strategy()})
    assert res.status_code == 200
    result = BacktestResult.model_validate(res.json())
    assert result.ticker == "DEMO"
    assert result.bars == 520
    assert len(result.equity_curve) == 520
    assert result.metrics.num_trades >= 2
    assert result.assumptions.data_source == "fixture"
    assert result.assumptions.fill == "next_bar_open"


def test_backtest_unknown_ticker_is_422(client: TestClient) -> None:
    res = client.post("/backtest", json={"strategy": demo_strategy(ticker="NOPE")})
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "no_data"


def test_backtest_provider_failure_is_502() -> None:
    class Broken:
        name = "broken"

        def get_daily_bars(self, ticker: str, start: dt.date, end: dt.date) -> pd.DataFrame:
            raise DataProviderError("market data provider request failed")

    res = TestClient(create_app(Broken())).post("/backtest", json={"strategy": demo_strategy()})
    assert res.status_code == 502
    assert res.json()["error"] == {
        "code": "data_provider_error",
        "message": "market data provider request failed",
    }


def _bars(**cols: list[float]) -> pd.DataFrame:
    base = {"open": [1.0, 2.0], "high": [1.5, 2.5], "low": [0.5, 1.5], "close": [1.2, 2.2]}
    base.update(cols)
    df = pd.DataFrame(base, index=pd.to_datetime(["2024-01-02", "2024-01-03"]))
    df["volume"] = [10, None]
    return df


def test_validate_bars_accepts_and_normalizes() -> None:
    df = validate_bars(_bars(), "X")
    assert list(df.columns) == ["open", "high", "low", "close", "volume"]
    assert df["volume"].tolist() == [10.0, 0.0]


@pytest.mark.parametrize("cols", [{"close": [1.2, -1.0]}, {"high": [0.1, 2.5]}])
def test_validate_bars_rejects_bad_prices(cols: dict[str, list[float]]) -> None:
    with pytest.raises(DataProviderError):
        validate_bars(_bars(**cols), "X")


def test_validate_bars_rejects_empty() -> None:
    with pytest.raises(DataError):
        validate_bars(_bars().iloc[0:0], "X")


def test_caching_provider_fetches_once() -> None:
    calls: list[str] = []
    inner = FixtureProvider(FIXTURES)

    class Counting:
        name = "fixture"

        def get_daily_bars(self, ticker: str, start: dt.date, end: dt.date) -> pd.DataFrame:
            calls.append(ticker)
            return inner.get_daily_bars(ticker, start, end)

    provider = CachingProvider(Counting(), MemoryBarCache())
    a = provider.get_daily_bars("DEMO", dt.date(2022, 1, 1), dt.date(2022, 6, 30))
    b = provider.get_daily_bars("DEMO", dt.date(2022, 1, 1), dt.date(2022, 6, 30))
    assert calls == ["DEMO"]
    pd.testing.assert_frame_equal(a, b)


def test_generated_schema_is_current() -> None:
    """ADR-0002: committed packages/shared schema matches the Pydantic models."""
    proc = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "export_schema.py"), "--check"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr


def test_validate_reports_only_the_meant_condition_branch(client: TestClient) -> None:
    entry = {"indicator": "breakout", "lookback": 1, "direction": "sideways"}
    res = client.post("/strategies/validate", json=demo_strategy(entry=entry))
    paths = sorted(d["path"] for d in res.json()["error"]["details"])
    assert paths == ["entry.direction", "entry.lookback"]


def test_backtest_breakout_on_fixture(client: TestClient) -> None:
    strategy = demo_strategy(
        name="Channel breakout",
        start_date="2022-06-01",
        entry={"indicator": "breakout", "lookback": 55, "direction": "up"},
        exit={"indicator": "breakout", "lookback": 20, "direction": "down"},
    )
    res = client.post("/backtest", json={"strategy": strategy})
    assert res.status_code == 200
    result = BacktestResult.model_validate(res.json())
    assert result.assumptions.warmup_bars >= 55
    # Warm-up covers the longest channel, so its level exists from the first window bar.
    assert result.breakout_levels[0].lookback == 55
    assert result.breakout_levels[0].values[0] is not None
    assert result.rsi == []


def test_validate_stop_loss_is_optional(client: TestClient) -> None:
    assert client.post("/strategies/validate", json=demo_strategy()).json()["stop_loss"] is None
    res = client.post("/strategies/validate", json=demo_strategy(stop_loss={"pct": 5}))
    assert res.json()["stop_loss"] == {"kind": "percent_below_entry", "pct": 5.0}


def test_backtest_fetches_warmup_history(client: TestClient) -> None:
    res = client.post("/backtest", json={"strategy": demo_strategy(start_date="2022-06-01")})
    assert res.status_code == 200
    result = BacktestResult.model_validate(res.json())
    assert result.assumptions.warmup_bars >= 3 * 14
    assert result.start_date >= dt.date(2022, 6, 1)
    assert result.equity_curve[0].date == result.start_date


def test_caching_provider_skips_ranges_reaching_today() -> None:
    calls: list[str] = []
    inner = FixtureProvider(FIXTURES)

    class Counting:
        name = "fixture"

        def get_daily_bars(self, ticker: str, start: dt.date, end: dt.date) -> pd.DataFrame:
            calls.append(ticker)
            return inner.get_daily_bars(ticker, start, end)

    cache = MemoryBarCache()
    provider = CachingProvider(Counting(), cache, today=lambda: dt.date(2022, 6, 30))
    for _ in range(2):
        provider.get_daily_bars("DEMO", dt.date(2022, 1, 1), dt.date(2022, 6, 30))
    assert calls == ["DEMO", "DEMO"]
    assert cache.get("fixture:DEMO:2022-01-01:2022-06-30") is None


def test_yfinance_missing_ticker_is_input_error(monkeypatch: pytest.MonkeyPatch) -> None:
    import yfinance as yf
    from yfinance.exceptions import YFPricesMissingError

    from quant.data import YFinanceProvider

    class FakeTicker:
        def __init__(self, ticker: str) -> None: ...

        def history(self, **_: Any) -> pd.DataFrame:
            raise YFPricesMissingError("ZZZZ", "")

    monkeypatch.setattr(yf, "Ticker", FakeTicker)
    with pytest.raises(DataError):
        YFinanceProvider().get_daily_bars("ZZZZ", dt.date(2022, 1, 1), dt.date(2022, 2, 1))


def test_yfinance_network_failure_is_provider_error(monkeypatch: pytest.MonkeyPatch) -> None:
    import yfinance as yf

    from quant.data import YFinanceProvider

    class FakeTicker:
        def __init__(self, ticker: str) -> None: ...

        def history(self, **_: Any) -> pd.DataFrame:
            raise ConnectionError("connection reset")

    monkeypatch.setattr(yf, "Ticker", FakeTicker)
    with pytest.raises(DataProviderError):
        YFinanceProvider().get_daily_bars("AAPL", dt.date(2022, 1, 1), dt.date(2022, 2, 1))


def test_symbol_search_matches_fixture_tickers(client: TestClient) -> None:
    res = client.get("/symbols/search", params={"q": "dem"})
    assert res.status_code == 200
    assert res.json()["results"] == [
        {"symbol": "DEMO", "name": "DEMO (fixture)", "exchange": "Fixture", "type": "equity"}
    ]


def test_symbol_search_with_no_match_is_empty(client: TestClient) -> None:
    res = client.get("/symbols/search", params={"q": "zzz"})
    assert res.status_code == 200
    assert res.json() == {"results": []}


@pytest.mark.parametrize("params", [{}, {"q": ""}, {"q": "x" * 51}, {"q": "a", "limit": 0}])
def test_symbol_search_rejects_bad_query(client: TestClient, params: dict[str, Any]) -> None:
    res = client.get("/symbols/search", params=params)
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "validation_error"


def test_parse_lookup_keeps_tradeable_valid_symbols_in_order() -> None:
    found = pd.DataFrame(
        {
            "exchange": ["NSI", "BSE", "NSI", "NSI", "NMS"],
            "quoteType": ["equity", "equity", "mutualfund", "equity", "etf"],
            "shortName": ["TATA STEEL LIMITED", None, "Some fund", "Bad", "QQQ Trust"],
        },
        index=pd.Index(["TATASTEEL.NS", "TATASTEEL.BO", "0P0000X.BO", "bad symbol", "QQQ"]),
    )
    matches = parse_lookup(found, limit=2)
    assert [m.model_dump() for m in matches] == [
        {
            "symbol": "TATASTEEL.NS",
            "name": "TATA STEEL LIMITED",
            "exchange": "NSE",
            "type": "equity",
        },
        {"symbol": "TATASTEEL.BO", "name": "TATASTEEL.BO", "exchange": "BSE", "type": "equity"},
    ]
    assert parse_lookup(None, 5) == []


def test_parse_lookup_keeps_index_tickers() -> None:
    found = pd.DataFrame(
        {"exchange": ["NSI"], "quoteType": ["index"], "shortName": ["NIFTY 50"]},
        index=pd.Index(["^NSEI"]),
    )
    assert [m.symbol for m in parse_lookup(found, limit=5)] == ["^NSEI"]


@pytest.mark.parametrize("ticker", ["^NSEI", "^GSPC", "RELIANCE.NS", "BRK-B"])
def test_validate_accepts_index_and_listed_tickers(client: TestClient, ticker: str) -> None:
    res = client.post("/strategies/validate", json=demo_strategy(ticker=ticker))
    assert res.status_code == 200
    assert res.json()["ticker"] == ticker


@pytest.mark.parametrize("ticker", ["^", "^^NSEI", "nsei", "^NSEI X"])
def test_validate_rejects_malformed_tickers(client: TestClient, ticker: str) -> None:
    res = client.post("/strategies/validate", json=demo_strategy(ticker=ticker))
    assert res.status_code == 422


def test_bars_returns_fixture_bars_within_inclusive_range(client: TestClient) -> None:
    res = client.get("/bars", params={"ticker": "DEMO", "start": "2022-01-03", "end": "2022-01-04"})
    assert res.status_code == 200
    body = res.json()
    assert body["ticker"] == "DEMO"
    assert body["data_source"] == "fixture"
    # Values copied from fixtures/bars/DEMO.csv (the first two rows).
    assert body["bars"] == [
        {
            "date": "2022-01-03",
            "open": 100.0636,
            "high": 100.8948,
            "low": 99.4621,
            "close": 100.2813,
            "volume": 1448780.0,
        },
        {
            "date": "2022-01-04",
            "open": 104.2252,
            "high": 105.1016,
            "low": 103.4423,
            "close": 104.4478,
            "volume": 1895883.0,
        },
    ]


def test_bars_unknown_ticker_is_no_data(client: TestClient) -> None:
    res = client.get(
        "/bars", params={"ticker": "NOSUCH", "start": "2022-01-01", "end": "2022-02-01"}
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "no_data"


@pytest.mark.parametrize(
    "params",
    [
        {"start": "2022-01-01", "end": "2022-02-01"},
        {"ticker": "demo", "start": "2022-01-01", "end": "2022-02-01"},
        {"ticker": "DEMO", "start": "2022-02-01", "end": "2022-01-01"},
        {"ticker": "DEMO", "start": "1990-01-01", "end": "2022-01-01"},
        {"ticker": "DEMO", "start": "not-a-date", "end": "2022-01-01"},
    ],
)
def test_bars_rejects_bad_query(client: TestClient, params: dict[str, Any]) -> None:
    res = client.get("/bars", params=params)
    assert res.status_code == 422
    error = res.json()["error"]
    assert error["code"] == "validation_error"
    assert error["message"] != "Strategy is invalid"


def test_sqlite_cache_keeps_bars_across_restarts(tmp_path: Path) -> None:
    bars = FixtureProvider(FIXTURES).get_daily_bars(
        "DEMO", dt.date(2022, 1, 1), dt.date(2022, 3, 31)
    )
    path = tmp_path / "new" / "bars.db"
    SqliteBarCache(path).put("k", bars)
    again = SqliteBarCache(path)
    cached = again.get("k")
    assert cached is not None
    pd.testing.assert_frame_equal(cached, bars, check_freq=False, check_names=False)
    assert again.get("other") is None


def test_sqlite_cache_failure_is_a_miss(tmp_path: Path) -> None:
    path = tmp_path / "bars.db"
    path.write_text("this is not a database, just some text")
    assert SqliteBarCache(path).get("k") is None
