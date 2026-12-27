"""Historical breakout scanner.

For each ticker of a universe, looks at the last trading day on or before `as_of` (the
scan bar) and classifies it:

- broke_out: the close is above the highest high of the previous `lookback` bars, the
  same test a breakout strategy's entry uses (`indicators.breakout_level`), and the bar's
  volume is at least `min_volume_ratio` times the average of the previous 20 bars.
- near: the close is at or below that resistance, by at most `near_pct` percent.

In `ath` mode the resistance is the all-time high instead: the highest high of every
fetched bar before the scan bar (the scan fetches from 2000, so "all-time" means since
2000 or since listing). `support` is then the lowest low of the previous `lookback`
bars, the base the stock built under that high, which is a natural stop-loss level.

Only bars up to and including the scan bar are used (QP-STD-003), so a scan dated in
the past shows what was knowable on that day, not what happened next.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import Literal

import pandas as pd
from pydantic import BaseModel, ConfigDict, Field

from quant.data import DataError, DataProvider, DataProviderError
from quant.indicators import breakout_level

VOLUME_WINDOW = 20
# A scan bar older than this (calendar days before as_of) means the ticker was not
# trading then (not yet listed, suspended or delisted), so it is skipped.
MAX_STALE_DAYS = 10
MAX_WORKERS = 8
# An all-time high needs real history behind it; a stock listed last month is always
# "at its high". Tickers with fewer earlier bars are skipped as not_enough_history.
ATH_MIN_BARS = 250

ScanMode = Literal["range", "ath"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class ScanRow(_Model):
    ticker: str
    date: dt.date
    close: float
    change_pct: float = Field(description="Close vs the previous bar's close in percent.")
    resistance: float
    support: float
    distance_pct: float = Field(description="Close vs resistance in percent; positive above.")
    channel_pct: float = Field(description="Resistance vs support in percent: range width.")
    volume_ratio: float | None = Field(
        description="Scan-bar volume over the previous 20 bars' average; null if that is 0."
    )


class SkippedTicker(_Model):
    ticker: str
    reason: Literal["no_data", "not_enough_history", "provider_error"]


class BreakoutScan(_Model):
    mode: ScanMode
    universe: str
    universe_name: str
    as_of: dt.date
    lookback: int
    near_pct: float
    min_volume_ratio: float
    volume_window: int
    data_source: str
    scanned: int
    broke_out: list[ScanRow]
    near: list[ScanRow]
    skipped: list[SkippedTicker]


Outcome = tuple[Literal["broke_out", "near", "none"], ScanRow] | SkippedTicker


def classify(
    ticker: str,
    bars: pd.DataFrame,
    as_of: dt.date,
    lookback: int,
    near_pct: float,
    min_volume_ratio: float,
    mode: ScanMode = "range",
) -> Outcome:
    """Classifies one ticker's scan bar. `bars` may extend past as_of; those bars are ignored."""
    bars = bars.loc[bars.index <= pd.Timestamp(as_of)]
    needed = max(lookback, VOLUME_WINDOW, ATH_MIN_BARS if mode == "ath" else 0)
    if len(bars) < needed + 1:
        return SkippedTicker(ticker=ticker, reason="not_enough_history")
    scan_date = bars.index[-1].date()
    if (as_of - scan_date).days > MAX_STALE_DAYS:
        return SkippedTicker(ticker=ticker, reason="no_data")

    support = float(breakout_level(bars, lookback, "down").iloc[-1])
    if mode == "ath":
        resistance = float(bars["high"].iloc[:-1].max())
    else:
        resistance = float(breakout_level(bars, lookback, "up").iloc[-1])
    close = float(bars["close"].iloc[-1])
    prev_close = float(bars["close"].iloc[-2])
    avg_volume = float(bars["volume"].iloc[-VOLUME_WINDOW - 1 : -1].mean())
    volume = float(bars["volume"].iloc[-1])
    volume_ratio = volume / avg_volume if avg_volume > 0 else None

    row = ScanRow(
        ticker=ticker,
        date=scan_date,
        close=close,
        change_pct=(close / prev_close - 1) * 100,
        resistance=resistance,
        support=support,
        distance_pct=(close / resistance - 1) * 100,
        channel_pct=(resistance / support - 1) * 100,
        volume_ratio=volume_ratio,
    )
    if close > resistance:
        confirmed = min_volume_ratio <= 0 or (
            volume_ratio is not None and volume_ratio >= min_volume_ratio
        )
        return ("broke_out" if confirmed else "none", row)
    if row.distance_pct >= -near_pct - 1e-9:  # tolerance: 9.7 vs 10 is "exactly 3% below"
        return ("near", row)
    return ("none", row)


def run_scan(
    data: DataProvider,
    universe_key: str,
    universe_name: str,
    tickers: Sequence[str],
    *,
    as_of: dt.date,
    fetch_start: dt.date,
    lookback: int,
    near_pct: float,
    min_volume_ratio: float,
    mode: ScanMode = "range",
) -> BreakoutScan:
    """Scans `tickers` concurrently. Raises DataProviderError only if every fetch failed."""

    def one(ticker: str) -> Outcome:
        try:
            bars = data.get_daily_bars(ticker, fetch_start, as_of)
        except DataError:
            return SkippedTicker(ticker=ticker, reason="no_data")
        except DataProviderError:
            return SkippedTicker(ticker=ticker, reason="provider_error")
        return classify(ticker, bars, as_of, lookback, near_pct, min_volume_ratio, mode)

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        outcomes = list(pool.map(one, tickers))
    # Provider failures are often transient under concurrency (yfinance's shared SQLite
    # timezone cache raises OperationalError); retry those once, one at a time.
    outcomes = [
        one(o.ticker) if isinstance(o, SkippedTicker) and o.reason == "provider_error" else o
        for o in outcomes
    ]

    broke_out: list[ScanRow] = []
    near: list[ScanRow] = []
    skipped: list[SkippedTicker] = []
    for outcome in outcomes:
        if isinstance(outcome, SkippedTicker):
            skipped.append(outcome)
        elif outcome[0] == "broke_out":
            broke_out.append(outcome[1])
        elif outcome[0] == "near":
            near.append(outcome[1])

    failed = sum(s.reason == "provider_error" for s in skipped)
    if tickers and failed == len(tickers):
        raise DataProviderError("market data provider request failed")

    # Strongest volume first; closest to resistance first.
    broke_out.sort(key=lambda r: -(r.volume_ratio or 0.0))
    near.sort(key=lambda r: -r.distance_pct)
    return BreakoutScan(
        mode=mode,
        universe=universe_key,
        universe_name=universe_name,
        as_of=as_of,
        lookback=lookback,
        near_pct=near_pct,
        min_volume_ratio=min_volume_ratio,
        volume_window=VOLUME_WINDOW,
        data_source=data.name,
        scanned=len(tickers) - len(skipped),
        broke_out=broke_out,
        near=near,
        skipped=skipped,
    )
