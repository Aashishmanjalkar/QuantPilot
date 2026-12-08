"""Strategy and backtest-result schema.

Single source of truth for the strategy definition (ADR-0002). JSON Schema for
`packages/shared` is exported from these models by `scripts/export_schema.py`.
"""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

SCHEMA_VERSION: Literal[1] = 1

# Defaults are explicit, documented values, never silently zero (QP-STD-004).
DEFAULT_COMMISSION_BPS = 5.0
DEFAULT_SLIPPAGE_BPS = 5.0


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class RsiCondition(_Model):
    """True on a bar when RSI(period) at that bar's close is below/above threshold."""

    indicator: Literal["rsi"] = "rsi"
    period: int = Field(ge=2, le=100, description="RSI lookback in bars (Wilder smoothing).")
    operator: Literal["below", "above"]
    threshold: float = Field(ge=0, le=100)


class BreakoutCondition(_Model):
    """True on a bar when its close breaks out of the channel of the previous `lookback` bars.

    `up`: close above the highest high of the previous `lookback` bars (the bar itself
    excluded). `down`: close below the lowest low of the previous `lookback` bars.
    """

    indicator: Literal["breakout"]
    lookback: int = Field(ge=2, le=250, description="Channel length in bars, excluding the bar.")
    direction: Literal["up", "down"]


# A plain (non-discriminated) union: a condition without `indicator` stays an RSI
# condition, so strategies stored before breakouts existed remain valid.
Condition = RsiCondition | BreakoutCondition
CONDITION_MODELS = ("RsiCondition", "BreakoutCondition")


class StopLoss(_Model):
    """Sell when the price falls `pct` percent below the entry fill price.

    The stop order rests from the entry fill on. It triggers on the first bar whose low
    reaches the stop price and fills at the stop price, or at that bar's open if the bar
    opens below it (a gap), with the usual adverse slippage and commission.
    """

    kind: Literal["percent_below_entry"] = "percent_below_entry"
    pct: float = Field(gt=0, le=50, description="Percent below the entry fill price.")


class PositionSizing(_Model):
    kind: Literal["fraction_of_equity"] = "fraction_of_equity"
    fraction: float = Field(
        default=1.0, gt=0, le=1, description="Fraction of equity invested on entry."
    )


class Costs(_Model):
    commission_bps: float = Field(
        default=DEFAULT_COMMISSION_BPS,
        ge=0,
        le=1000,
        description="Commission per fill in basis points of traded notional.",
    )
    slippage_bps: float = Field(
        default=DEFAULT_SLIPPAGE_BPS,
        ge=0,
        le=1000,
        description="Adverse price slippage per fill in basis points of the open price.",
    )


# Yahoo-style ticker; an index ticker starts with "^" (e.g. ^NSEI for Nifty 50).
TICKER_PATTERN = r"^\^?[A-Z0-9][A-Z0-9.\-^]{0,19}$"


class Strategy(_Model):
    """A long-only single-ticker strategy driven by RSI or breakout entry/exit conditions."""

    schema_version: Literal[1] = SCHEMA_VERSION
    name: str = Field(min_length=1, max_length=100)
    ticker: str = Field(
        min_length=1,
        max_length=20,
        pattern=TICKER_PATTERN,
        description="Upper-case ticker, e.g. AAPL, RELIANCE.NS or ^NSEI.",
    )
    start_date: dt.date
    end_date: dt.date
    initial_capital: float = Field(gt=0, le=1e12)
    entry: Condition
    exit: Condition
    position_sizing: PositionSizing = PositionSizing()
    costs: Costs = Costs()
    stop_loss: StopLoss | None = Field(default=None, description="Optional; null for none.")

    @model_validator(mode="after")
    def _check_dates(self) -> Strategy:
        if self.end_date <= self.start_date:
            raise ValueError("end_date must be after start_date")
        return self


class Trade(_Model):
    entry_date: dt.date
    entry_price: float = Field(description="Fill price including slippage.")
    exit_date: dt.date | None
    exit_price: float | None
    quantity: float
    pnl: float | None = Field(description="Net of costs; null while the trade is open.")
    return_pct: float | None
    exit_reason: Literal["signal", "stop_loss"] | None = Field(
        default=None,
        description="Why the trade closed; null while open or in older stored results.",
    )


class EquityPoint(_Model):
    date: dt.date
    equity: float
    benchmark: float


class PriceBar(_Model):
    """One daily OHLCV bar of the backtest window, as the engine saw it."""

    date: dt.date
    open: float
    high: float
    low: float
    close: float
    volume: float


class PriceHistory(_Model):
    """Daily bars for one ticker, for charts. Served by GET /bars."""

    ticker: str
    data_source: str
    bars: list[PriceBar]


class RsiSeries(_Model):
    """RSI the strategy's signals used, one value per price bar (null before it is defined)."""

    period: int
    values: list[float | None]


class BreakoutSeries(_Model):
    """The channel level a breakout condition compares the close with, one value per price
    bar (null before `lookback` earlier bars exist)."""

    lookback: int
    direction: Literal["up", "down"]
    values: list[float | None]


class Metrics(_Model):
    total_return_pct: float
    cagr_pct: float
    sharpe: float | None = Field(description="Annualized, risk-free rate 0; null if undefined.")
    max_drawdown_pct: float
    num_trades: int
    win_rate_pct: float | None
    exposure_pct: float
    total_costs: float
    benchmark_total_return_pct: float


class BacktestAssumptions(_Model):
    fill: Literal["next_bar_open"] = "next_bar_open"
    price_adjustment: Literal["split_and_dividend_adjusted"] = "split_and_dividend_adjusted"
    commission_bps: float
    slippage_bps: float
    benchmark: Literal["buy_and_hold_same_ticker"] = "buy_and_hold_same_ticker"
    data_source: str
    warmup_bars: int = Field(
        ge=0, description="Bars before start_date used only to warm up indicators."
    )
    open_position_valuation: Literal["last_close_before_exit_costs"] = (
        "last_close_before_exit_costs"
    )
    stop_loss_pct: float | None = Field(
        default=None, description="Stop loss percent below the entry fill; null for none."
    )


class BacktestResult(_Model):
    schema_version: Literal[1] = SCHEMA_VERSION
    ticker: str
    start_date: dt.date
    end_date: dt.date
    bars: int
    metrics: Metrics
    trades: list[Trade]
    equity_curve: list[EquityPoint]
    price_bars: list[PriceBar] = Field(
        default_factory=list,
        description="Daily OHLCV bars of the window; empty in results stored before it existed.",
    )
    rsi: list[RsiSeries] = Field(
        default_factory=list,
        description="One series per distinct entry/exit RSI period, aligned with price_bars.",
    )
    breakout_levels: list[BreakoutSeries] = Field(
        default_factory=list,
        description="One series per distinct breakout condition, aligned with price_bars.",
    )
    assumptions: BacktestAssumptions


class BacktestRequest(_Model):
    strategy: Strategy
