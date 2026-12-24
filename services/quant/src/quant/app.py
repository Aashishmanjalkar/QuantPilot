"""FastAPI app. Internal service: only apps/api calls it (docs/architecture.md).

Error responses use one shape: {"error": {"code": str, "message": str, "details"?: list}}.
"""

from __future__ import annotations

import datetime as dt
import logging
import math
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any, Literal

import pandas as pd
from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic_settings import BaseSettings, SettingsConfigDict

from quant.data import (
    CachingProvider,
    DataError,
    DataProvider,
    DataProviderError,
    FixtureProvider,
    PostgresBarCache,
    SymbolMatch,
    YFinanceProvider,
)
from quant.engine import run_backtest, warmup_bars_needed
from quant.scanner import ATH_MIN_BARS, VOLUME_WINDOW, BreakoutScan, ScanMode, run_scan
from quant.schema import (
    CONDITION_MODELS,
    TICKER_PATTERN,
    BacktestRequest,
    BacktestResult,
    PriceBar,
    PriceHistory,
    Strategy,
)
from quant.universes import UNIVERSES, Universe

log = logging.getLogger("quant")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="QUANT_", extra="ignore")

    data_provider: Literal["yfinance", "fixture"] = "yfinance"
    fixture_dir: Path = Path(__file__).resolve().parents[2] / "fixtures" / "bars"
    cache_database_url: str | None = None


def build_provider(settings: Settings) -> DataProvider:
    inner: DataProvider
    if settings.data_provider == "fixture":
        inner = FixtureProvider(settings.fixture_dir)
    else:
        inner = YFinanceProvider()
    if settings.cache_database_url:
        return CachingProvider(inner, PostgresBarCache(settings.cache_database_url))
    return inner


# Longest span GET /bars serves in one request (about 20 years of daily bars).
MAX_HISTORY_DAYS = 366 * 20
# Earliest date a scan may look at.
MIN_SCAN_DATE = dt.date(2000, 1, 1)


class QueryError(Exception):
    """Query parameters that are individually valid but inconsistent together."""


def warmup_days(bars: int) -> dt.timedelta:
    """Calendar days to fetch before start_date to get at least `bars` trading days."""
    return dt.timedelta(days=math.ceil(bars * 7 / 5) + 10)


def flatten_union_errors(errors: list[Any]) -> list[dict[str, str]]:
    """Error details with condition-union branches folded away.

    Pydantic reports a failed `RsiCondition | BreakoutCondition` once per branch, with
    the branch's class name in the location. Keep the branch the input meant (the one
    whose `indicator` matched) and drop the class name, so paths read `entry.period`.
    """
    plain: list[tuple[tuple[str, ...], str]] = []
    unions: dict[tuple[str, ...], dict[str, list[tuple[tuple[str, ...], str]]]] = {}
    for err in errors:
        loc = tuple(str(p) for p in err.get("loc", ()) if p != "body")
        msg = str(err.get("msg", "invalid value"))
        i = next((k for k, p in enumerate(loc) if p in CONDITION_MODELS), None)
        if i is None:
            plain.append((loc, msg))
            continue
        branches = unions.setdefault(loc[:i], {})
        branches.setdefault(loc[i], []).append((loc[:i] + loc[i + 1 :], msg))

    out = list(plain)
    for prefix, branches in unions.items():
        tag = (*prefix, "indicator")
        meant = [b for b in branches.values() if all(loc != tag for loc, _ in b)]
        if meant:
            out.extend(e for b in meant for e in b)
        else:  # no branch's indicator matched: that is the error to report
            out.extend(e for b in branches.values() for e in b if e[0] == tag)
    seen: set[tuple[tuple[str, ...], str]] = set()
    details = []
    for loc, msg in out:
        if (loc, msg) not in seen:
            seen.add((loc, msg))
            details.append({"path": ".".join(loc), "message": msg})
    return details


def _error(status: int, code: str, message: str, details: Any = None) -> JSONResponse:
    body: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        body["details"] = details
    return JSONResponse(status_code=status, content={"error": body})


def _utc_today() -> dt.date:
    return dt.datetime.now(dt.UTC).date()


def create_app(
    provider: DataProvider | None = None,
    universes: Mapping[str, Universe] = UNIVERSES,
    today: Callable[[], dt.date] = _utc_today,
) -> FastAPI:
    data = provider if provider is not None else build_provider(Settings())
    app = FastAPI(title="QuantPilot quant service", version="0.1.0")

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        details = flatten_union_errors(list(exc.errors()))
        is_strategy = request.url.path in ("/strategies/validate", "/backtest")
        message = "Strategy is invalid" if is_strategy else "Request is invalid"
        return _error(422, "validation_error", message, details)

    @app.exception_handler(QueryError)
    async def _query_error(_: Request, exc: QueryError) -> JSONResponse:
        return _error(422, "validation_error", str(exc))

    @app.exception_handler(DataError)
    async def _data_error(_: Request, exc: DataError) -> JSONResponse:
        return _error(422, "no_data", str(exc))

    @app.exception_handler(DataProviderError)
    async def _provider_error(_: Request, exc: DataProviderError) -> JSONResponse:
        return _error(502, "data_provider_error", str(exc))

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "data_provider": data.name}

    @app.post("/strategies/validate")
    def validate_strategy(strategy: Strategy) -> Strategy:
        return strategy

    @app.get("/symbols/search")
    def search_symbols(
        q: str = Query(min_length=1, max_length=50),
        limit: int = Query(default=10, ge=1, le=25),
    ) -> dict[str, list[SymbolMatch]]:
        query = q.strip()
        if not query:
            return {"results": []}
        return {"results": data.search_symbols(query, limit)}

    @app.get("/bars")
    def price_history(
        start: dt.date,
        end: dt.date,
        ticker: str = Query(min_length=1, max_length=20, pattern=TICKER_PATTERN),
    ) -> PriceHistory:
        if end < start:
            raise QueryError("end must not be before start")
        if (end - start).days > MAX_HISTORY_DAYS:
            raise QueryError(f"range must be at most {MAX_HISTORY_DAYS} days")
        bars = data.get_daily_bars(ticker, start, end)
        return PriceHistory(
            ticker=ticker,
            data_source=data.name,
            bars=[
                PriceBar(
                    date=ts.date(),
                    open=row.open,
                    high=row.high,
                    low=row.low,
                    close=row.close,
                    volume=row.volume,
                )
                for ts, row in zip(bars.index, bars.itertuples(index=False), strict=True)
            ],
        )

    @app.post("/backtest")
    def backtest(request: BacktestRequest) -> BacktestResult:
        s = request.strategy
        needed = max(warmup_bars_needed(s.entry), warmup_bars_needed(s.exit))
        fetch_start = s.start_date - warmup_days(needed)
        bars = data.get_daily_bars(s.ticker, fetch_start, s.end_date)
        if not (bars.index >= pd.Timestamp(s.start_date)).any():
            raise DataError(f"no price data for {s.ticker} in the requested range")
        return run_backtest(s, bars, data_source=data.name)

    @app.get("/scan/breakout")
    def scan_breakout(
        as_of: dt.date,
        universe: str = Query(default="nifty200", min_length=1, max_length=30),
        lookback: int = Query(default=20, ge=2, le=250),
        near_pct: float = Query(default=3.0, ge=0, le=20),
        min_volume_ratio: float = Query(default=1.5, ge=0, le=10),
        mode: ScanMode = "range",
    ) -> BreakoutScan:
        u = universes.get(universe)
        if u is None:
            raise QueryError(f"unknown universe; expected one of {sorted(universes)}")
        if as_of > today():
            raise QueryError("as_of must not be in the future")
        if as_of < MIN_SCAN_DATE:
            raise QueryError(f"as_of must be on or after {MIN_SCAN_DATE.isoformat()}")
        if mode == "ath":
            # All-time high: everything since MIN_SCAN_DATE; one fixed start per as_of
            # keeps the bar cache key stable across scans of the same date.
            fetch_start = MIN_SCAN_DATE
            if (as_of - fetch_start) < warmup_days(ATH_MIN_BARS + 1):
                raise QueryError("an all-time-high scan needs about a year of history first")
        else:
            fetch_start = as_of - warmup_days(max(lookback, VOLUME_WINDOW) + 1)
        return run_scan(
            data,
            u.key,
            u.name,
            u.tickers,
            as_of=as_of,
            fetch_start=fetch_start,
            lookback=lookback,
            near_pct=near_pct,
            min_volume_ratio=min_volume_ratio,
            mode=mode,
        )

    return app
