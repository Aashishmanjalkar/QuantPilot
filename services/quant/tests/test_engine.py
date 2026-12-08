"""Engine tests. Expected values are derived by hand from the execution rules in
docs/engineering.md (QP-STD-003/004/005), never copied from engine output."""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import pandas as pd
import pytest

from quant.data import FixtureProvider
from quant.engine import run_backtest, warmup_bars_needed
from quant.indicators import breakout_level, rsi
from quant.schema import BreakoutCondition, Costs, RsiCondition, StopLoss, Strategy

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "bars"

# Hand scenario. RSI(2) on closes 10, 9, 8, 9, 10, 11, 10:
#   idx2: avg gain 0, avg loss 1        -> RSI 0     (entry: RSI < 30 -> buy at idx3 open)
#   idx3: 0.5 / 0.5                      -> RSI 50
#   idx4: 0.75 / 0.25                    -> RSI 75
#   idx5: 0.875 / 0.125                  -> RSI 87.5  (exit: RSI > 80 -> sell at idx6 open)
#   idx6: 0.4375 / 0.5625                -> RSI 43.75
CLOSES = [10.0, 9.0, 8.0, 9.0, 10.0, 11.0, 10.0]
OPENS = [10.0, 9.5, 8.5, 8.0, 9.5, 10.5, 11.0]
DATES = pd.bdate_range("2024-01-01", periods=len(CLOSES))
CAPITAL = 1000.0
COMM = 0.001  # 10 bps
SLIP = 0.002  # 20 bps


def hand_bars(closes: list[float] = CLOSES, opens: list[float] = OPENS) -> pd.DataFrame:
    return pd.DataFrame(
        {
            "open": opens,
            "high": [max(o, c) for o, c in zip(opens, closes, strict=True)],
            "low": [min(o, c) for o, c in zip(opens, closes, strict=True)],
            "close": closes,
            "volume": [1000.0] * len(closes),
        },
        index=pd.bdate_range("2024-01-01", periods=len(closes)),
    )


def strategy(**overrides: object) -> Strategy:
    base: dict[str, object] = {
        "name": "hand",
        "ticker": "HAND",
        "start_date": dt.date(2024, 1, 1),
        "end_date": dt.date(2024, 12, 31),
        "initial_capital": CAPITAL,
        "entry": RsiCondition(period=2, operator="below", threshold=30),
        "exit": RsiCondition(period=2, operator="above", threshold=80),
        "costs": Costs(commission_bps=COMM * 10_000, slippage_bps=SLIP * 10_000),
    }
    base.update(overrides)
    return Strategy.model_validate(base)


def test_rsi_matches_hand_computation() -> None:
    values = rsi(pd.Series([10.0, 11.0, 10.0, 12.0, 12.0]), 2).tolist()
    assert pd.isna(values[0]) and pd.isna(values[1])
    assert values[2] == pytest.approx(50.0)
    assert values[3] == pytest.approx(100 - 100 / 6)  # rs = 1.25 / 0.25 = 5
    assert values[4] == pytest.approx(100 - 100 / 6)  # rs = 0.625 / 0.125 = 5


def test_rsi_of_scenario() -> None:
    values = rsi(pd.Series(CLOSES), 2).tolist()
    assert values[2:] == pytest.approx([0.0, 50.0, 75.0, 87.5, 43.75])


def test_signal_fills_at_next_bar_open_with_costs() -> None:
    """QP-STD-003 + QP-STD-005: signal at idx2 close fills at idx3 open; exit signal at
    idx5 close fills at idx6 open. Prices include adverse slippage."""
    result = run_backtest(strategy(), hand_bars(), data_source="test")

    assert len(result.trades) == 1
    trade = result.trades[0]
    assert trade.entry_date == DATES[3].date()
    assert trade.entry_price == pytest.approx(8.0 * (1 + SLIP))
    assert trade.exit_date == DATES[6].date()
    assert trade.exit_price == pytest.approx(11.0 * (1 - SLIP))

    qty = CAPITAL / (1 + COMM) / (8.0 * (1 + SLIP))  # 124.6258...
    assert trade.quantity == pytest.approx(qty)
    final = qty * 11.0 * (1 - SLIP) * (1 - COMM)  # ~1366.7747
    assert final == pytest.approx(1366.7747, abs=1e-3)
    assert trade.pnl == pytest.approx(final - CAPITAL)
    assert trade.return_pct == pytest.approx((final / CAPITAL - 1) * 100)

    equity = [p.equity for p in result.equity_curve]
    assert equity == pytest.approx([1000, 1000, 1000, qty * 9, qty * 10, qty * 11, final])
    assert result.metrics.total_return_pct == pytest.approx((final / CAPITAL - 1) * 100)
    assert result.metrics.max_drawdown_pct == pytest.approx((1 - final / (qty * 11)) * 100)
    assert result.metrics.num_trades == 1
    assert result.metrics.win_rate_pct == pytest.approx(100.0)
    assert result.metrics.exposure_pct == pytest.approx(3 / 7 * 100)  # held at idx3..5 closes


def test_costs_are_charged_on_every_fill() -> None:
    """QP-STD-004 + QP-STD-005: costs = commissions + slippage, worked out by hand."""
    result = run_backtest(strategy(), hand_bars(), data_source="test")
    qty = CAPITAL / (1 + COMM) / (8.0 * (1 + SLIP))
    buy_comm = CAPITAL / (1 + COMM) * COMM
    buy_slip = qty * 8.0 * SLIP
    sell_comm = qty * 11.0 * (1 - SLIP) * COMM
    sell_slip = qty * 11.0 * SLIP
    assert result.metrics.total_costs == pytest.approx(buy_comm + buy_slip + sell_comm + sell_slip)

    free = run_backtest(
        strategy(costs=Costs(commission_bps=0, slippage_bps=0)), hand_bars(), data_source="test"
    )
    # Without costs: buy 125 shares at 8, sell at 11.
    assert free.equity_curve[-1].equity == pytest.approx(125 * 11.0)
    assert free.metrics.total_costs == 0
    assert result.equity_curve[-1].equity < free.equity_curve[-1].equity


def test_default_costs_are_explicit_and_non_zero() -> None:
    s = Strategy.model_validate(strategy().model_dump(exclude={"costs"}))
    assert s.costs.commission_bps > 0
    assert s.costs.slippage_bps > 0


def test_signal_on_last_bar_does_not_fill() -> None:
    """Entry signal fires only at the final bar (idx2 of a 3-bar series): no next open."""
    result = run_backtest(strategy(), hand_bars(CLOSES[:3], OPENS[:3]), data_source="test")
    assert result.trades == []
    assert [p.equity for p in result.equity_curve] == pytest.approx([CAPITAL] * 3)


def test_open_position_is_reported_and_marked_to_close() -> None:
    result = run_backtest(strategy(), hand_bars(CLOSES[:5], OPENS[:5]), data_source="test")
    assert len(result.trades) == 1
    assert result.trades[0].exit_date is None and result.trades[0].pnl is None
    qty = CAPITAL / (1 + COMM) / (8.0 * (1 + SLIP))
    assert result.equity_curve[-1].equity == pytest.approx(qty * 10.0)
    assert result.metrics.win_rate_pct is None


def test_benchmark_is_buy_and_hold_from_first_open() -> None:
    result = run_backtest(strategy(), hand_bars(), data_source="test")
    qty = CAPITAL / (1 + COMM) / (10.0 * (1 + SLIP))
    assert [p.benchmark for p in result.equity_curve] == pytest.approx([qty * c for c in CLOSES])
    assert result.metrics.benchmark_total_return_pct == pytest.approx(
        (qty * 10.0 / CAPITAL - 1) * 100
    )


def test_no_trades_gives_flat_metrics() -> None:
    s = strategy(entry=RsiCondition(period=2, operator="below", threshold=0))
    result = run_backtest(s, hand_bars(), data_source="test")
    assert result.trades == []
    assert result.metrics.total_return_pct == 0
    assert result.metrics.cagr_pct == 0
    assert result.metrics.sharpe is None
    assert result.metrics.max_drawdown_pct == 0


def test_future_bars_do_not_change_the_past() -> None:
    """QP-STD-003 property: results through bar k depend only on bars 0..k."""
    bars = FixtureProvider(FIXTURES).get_daily_bars(
        "DEMO", dt.date(2022, 1, 1), dt.date(2023, 12, 31)
    )
    s = strategy(
        ticker="DEMO",
        start_date=dt.date(2022, 1, 1),
        end_date=dt.date(2023, 12, 31),
        entry=RsiCondition(period=14, operator="below", threshold=35),
        exit=RsiCondition(period=14, operator="above", threshold=60),
    )
    full = run_backtest(s, bars, data_source="test")
    assert full.metrics.num_trades >= 2, "fixture should produce trades"

    for k in (100, 250, 400):
        part = run_backtest(s, bars.iloc[:k], data_source="test")
        assert [p.equity for p in part.equity_curve] == pytest.approx(
            [p.equity for p in full.equity_curve[:k]]
        )
        cutoff = bars.index[k - 1].date()
        closed_full = [t for t in full.trades if t.exit_date is not None and t.exit_date <= cutoff]
        closed_part = [t for t in part.trades if t.exit_date is not None]
        assert closed_part == closed_full


def test_warmup_bars_feed_indicators_but_not_trading() -> None:
    """F7: bars before start_date only warm up RSI; the window starts at start_date."""
    bars = hand_bars()
    s = strategy(start_date=DATES[3].date())
    result = run_backtest(s, bars, data_source="test")

    assert result.assumptions.warmup_bars == 3
    assert result.start_date == DATES[3].date()
    assert result.bars == 4
    # RSI at idx2 (=0) is a warm-up signal and must not trade. In the window, RSI is
    # 50, 75, 87.5, 43.75: never below 30, so no entry.
    assert result.trades == []
    assert [p.equity for p in result.equity_curve] == pytest.approx([CAPITAL] * 4)
    # Benchmark buys at the first window bar's open (8.0), not bar 0's.
    qty = CAPITAL / (1 + COMM) / (8.0 * (1 + SLIP))
    assert result.equity_curve[0].benchmark == pytest.approx(qty * 9.0)


def test_warmup_makes_rsi_available_on_the_first_window_bar() -> None:
    """With warm-up, an entry signal on the first window bar fills on the second."""
    s = strategy(
        start_date=DATES[2].date(),
        entry=RsiCondition(period=2, operator="below", threshold=30),
    )
    result = run_backtest(s, hand_bars(), data_source="test")
    assert result.trades[0].entry_date == DATES[3].date()


def test_price_bars_are_the_window_bars_only() -> None:
    bars = hand_bars()
    result = run_backtest(strategy(start_date=dt.date(2024, 1, 3)), bars, data_source="hand")
    # 2024-01-01 and 01-02 are warm-up: indicators only, not charted.
    assert [b.date for b in result.price_bars] == [d.date() for d in DATES[2:]]
    first = result.price_bars[0]
    assert (first.open, first.high, first.low, first.close, first.volume) == (
        8.5,
        8.5,
        8.0,
        8.0,
        1000.0,
    )


def test_rsi_series_match_the_signals_rsi_over_the_window() -> None:
    # Entry and exit share period 2: one series. Window starts at idx2 (RSI 0, see top).
    result = run_backtest(strategy(start_date=dt.date(2024, 1, 3)), hand_bars(), data_source="hand")
    assert [s.period for s in result.rsi] == [2]
    assert result.rsi[0].values == pytest.approx([0.0, 50.0, 75.0, 87.5, 43.75])


def test_rsi_is_null_until_defined_and_one_series_per_period() -> None:
    s = strategy(exit=RsiCondition(period=3, operator="above", threshold=80))
    result = run_backtest(s, hand_bars(), data_source="hand")
    assert [x.period for x in result.rsi] == [2, 3]
    assert result.rsi[0].values[:2] == [None, None]
    assert result.rsi[1].values[:3] == [None, None, None]
    assert len(result.rsi[1].values) == len(result.price_bars)


# Breakout hand scenario, channel of 2 bars (the signal bar itself excluded):
#   idx  open  high  low   close   up level (max prev 2 highs)   down level (min prev 2 lows)
#   0    10.0  10.5   9.5  10.0    -                             -
#   1    10.0  10.4   9.6  10.2    -                             -
#   2    10.2  11.0  10.1  10.8    10.5  close > 10.5 -> buy     9.5
#   3    11.0  11.5  10.9  11.2    11.0  (fills at 11.0)         9.6
#   4    11.2  11.3  10.0  10.2    11.5                          10.1  close 10.2 not below
#   5    10.2  10.3   9.8   9.9    11.5                          10.0  close < 10.0 -> sell
#   6     9.7   9.9   9.5   9.6    11.3  (fills at 9.7)          9.8
# Including bar 2's own high (11.0) in its level would hide the idx2 breakout.
BREAKOUT_OHLC = [
    (10.0, 10.5, 9.5, 10.0),
    (10.0, 10.4, 9.6, 10.2),
    (10.2, 11.0, 10.1, 10.8),
    (11.0, 11.5, 10.9, 11.2),
    (11.2, 11.3, 10.0, 10.2),
    (10.2, 10.3, 9.8, 9.9),
    (9.7, 9.9, 9.5, 9.6),
]


def breakout_bars() -> pd.DataFrame:
    o, h, lo, c = zip(*BREAKOUT_OHLC, strict=True)
    return pd.DataFrame(
        {"open": o, "high": h, "low": lo, "close": c, "volume": [1000.0] * len(o)},
        index=pd.bdate_range("2024-01-01", periods=len(o)),
    )


def breakout_strategy(**overrides: object) -> Strategy:
    base: dict[str, object] = {
        "entry": BreakoutCondition(indicator="breakout", lookback=2, direction="up"),
        "exit": BreakoutCondition(indicator="breakout", lookback=2, direction="down"),
        "costs": Costs(commission_bps=0, slippage_bps=0),
    }
    base.update(overrides)
    return strategy(**base)


def test_breakout_levels_exclude_the_current_bar() -> None:
    bars = breakout_bars()
    up = breakout_level(bars, 2, "up").tolist()
    down = breakout_level(bars, 2, "down").tolist()
    assert pd.isna(up[0]) and pd.isna(up[1])
    assert up[2:] == pytest.approx([10.5, 11.0, 11.5, 11.5, 11.3])
    assert down[2:] == pytest.approx([9.5, 9.6, 10.1, 10.0, 9.8])


def test_breakout_enters_and_exits_at_next_bar_open() -> None:
    """QP-STD-003 + QP-STD-005: breakout at idx2 close buys at idx3 open (11.0); the
    breakdown at idx5 close sells at idx6 open (9.7)."""
    result = run_backtest(breakout_strategy(), breakout_bars(), data_source="test")

    assert len(result.trades) == 1
    trade = result.trades[0]
    assert trade.entry_date == DATES[3].date()
    assert trade.entry_price == pytest.approx(11.0)
    assert trade.exit_date == DATES[6].date()
    assert trade.exit_price == pytest.approx(9.7)
    qty = CAPITAL / 11.0
    assert trade.quantity == pytest.approx(qty)
    assert trade.pnl == pytest.approx(qty * 9.7 - CAPITAL)
    equity = [p.equity for p in result.equity_curve]
    assert equity == pytest.approx([1000, 1000, 1000, qty * 11.2, qty * 10.2, qty * 9.9, qty * 9.7])


def test_breakout_with_costs() -> None:
    """QP-STD-004: the same trade pays slippage and commission on both fills."""
    s = breakout_strategy(costs=Costs(commission_bps=COMM * 10_000, slippage_bps=SLIP * 10_000))
    trade = run_backtest(s, breakout_bars(), data_source="test").trades[0]
    assert trade.entry_price == pytest.approx(11.0 * (1 + SLIP))
    assert trade.exit_price == pytest.approx(9.7 * (1 - SLIP))
    qty = CAPITAL / (1 + COMM) / (11.0 * (1 + SLIP))
    assert trade.pnl == pytest.approx(qty * 9.7 * (1 - SLIP) * (1 - COMM) - CAPITAL)


def test_breakout_series_are_charted_and_rsi_is_not() -> None:
    result = run_backtest(breakout_strategy(), breakout_bars(), data_source="test")
    assert result.rsi == []
    assert [(s.lookback, s.direction) for s in result.breakout_levels] == [(2, "up"), (2, "down")]
    assert result.breakout_levels[0].values == pytest.approx(
        [None, None, 10.5, 11.0, 11.5, 11.5, 11.3]
    )
    assert result.breakout_levels[1].values[:2] == [None, None]


def test_rsi_entry_can_pair_with_breakout_exit() -> None:
    """Conditions mix: RSI(2) < 30 buys (idx2 -> idx3 open, see the RSI scenario); the
    exit is a 2-bar breakdown, which the rising RSI-scenario closes never trigger."""
    s = strategy(exit=BreakoutCondition(indicator="breakout", lookback=2, direction="down"))
    result = run_backtest(s, hand_bars(), data_source="test")
    assert [x.period for x in result.rsi] == [2]
    assert [(x.lookback, x.direction) for x in result.breakout_levels] == [(2, "down")]
    assert result.trades[0].entry_date == DATES[3].date()
    assert result.trades[0].exit_date is None


def test_condition_without_indicator_is_rsi() -> None:
    s = Strategy.model_validate(
        strategy().model_dump(mode="json")
        | {"entry": {"period": 14, "operator": "below", "threshold": 30}}
    )
    assert isinstance(s.entry, RsiCondition)


def test_warmup_bars_per_condition() -> None:
    assert warmup_bars_needed(RsiCondition(period=14, operator="below", threshold=30)) == 42
    assert (
        warmup_bars_needed(BreakoutCondition(indicator="breakout", lookback=55, direction="up"))
        == 55
    )


# Stop loss on the breakout scenario (zero costs unless stated). The buy fills at idx3's
# open, 11.0. Lows from idx3: 10.9, 10.0, 9.8, 9.5. Without a stop, the breakdown signal
# sells at idx6's open, 9.7.


def test_without_stop_loss_exits_are_signals() -> None:
    result = run_backtest(breakout_strategy(), breakout_bars(), data_source="test")
    assert [t.exit_reason for t in result.trades] == ["signal"]
    assert result.assumptions.stop_loss_pct is None


def test_stop_loss_sells_on_the_bar_whose_low_reaches_it() -> None:
    """10% stop = 9.9. idx4 low 10.0 does not reach it; idx5 low 9.8 does, and idx5
    opened at 10.2 (above the stop), so the sale fills at 9.9 on idx5, a day earlier
    than the signal exit."""
    s = breakout_strategy(stop_loss=StopLoss(pct=10))
    result = run_backtest(s, breakout_bars(), data_source="test")
    assert len(result.trades) == 1
    trade = result.trades[0]
    assert trade.exit_reason == "stop_loss"
    assert trade.exit_date == DATES[5].date()
    assert trade.exit_price == pytest.approx(9.9)
    qty = CAPITAL / 11.0
    assert trade.pnl == pytest.approx(qty * 9.9 - CAPITAL)  # -100
    equity = [p.equity for p in result.equity_curve]
    assert equity == pytest.approx([1000, 1000, 1000, qty * 11.2, qty * 10.2, 900, 900])
    assert result.assumptions.stop_loss_pct == 10


def test_stop_loss_gap_fills_at_the_open() -> None:
    """5% stop = 10.45. idx4 opens at 9.0, already below the stop: the sale fills at the
    open, 9.0, not at the stop price."""
    bars = breakout_bars()
    bars.iloc[4, bars.columns.get_loc("open")] = 9.0
    bars.iloc[4, bars.columns.get_loc("low")] = 9.0
    result = run_backtest(breakout_strategy(stop_loss=StopLoss(pct=5)), bars, data_source="test")
    trade = result.trades[0]
    assert trade.exit_reason == "stop_loss"
    assert trade.exit_date == DATES[4].date()
    assert trade.exit_price == pytest.approx(9.0)
    assert trade.pnl == pytest.approx(CAPITAL / 11.0 * 9.0 - CAPITAL)


def test_stop_loss_can_trigger_on_the_entry_bar() -> None:
    """0.5% stop = 10.945, above idx3's low of 10.9: the stop fills the same day."""
    result = run_backtest(
        breakout_strategy(stop_loss=StopLoss(pct=0.5)), breakout_bars(), data_source="test"
    )
    trade = result.trades[0]
    assert (trade.entry_date, trade.exit_date) == (DATES[3].date(), DATES[3].date())
    assert trade.exit_price == pytest.approx(10.945)


def test_stop_loss_pays_costs() -> None:
    """QP-STD-004 + QP-STD-005: the stop is 10% below the slipped entry fill,
    11.0 * (1 + SLIP) * 0.9 = 9.9198 (idx4 low 10.0 is above it, idx5 low 9.8 below);
    the sale pays adverse slippage and commission from there."""
    s = breakout_strategy(
        stop_loss=StopLoss(pct=10),
        costs=Costs(commission_bps=COMM * 10_000, slippage_bps=SLIP * 10_000),
    )
    result = run_backtest(s, breakout_bars(), data_source="test")
    trade = result.trades[0]
    stop = 11.0 * (1 + SLIP) * 0.9
    assert trade.exit_date == DATES[5].date()
    assert trade.exit_price == pytest.approx(stop * (1 - SLIP))
    qty = CAPITAL / (1 + COMM) / (11.0 * (1 + SLIP))
    assert trade.pnl == pytest.approx(qty * stop * (1 - SLIP) * (1 - COMM) - CAPITAL)
    buy_costs = CAPITAL / (1 + COMM) * COMM + qty * 11.0 * SLIP
    sell_costs = qty * stop * (1 - SLIP) * COMM + qty * stop * SLIP
    assert result.metrics.total_costs == pytest.approx(buy_costs + sell_costs)
