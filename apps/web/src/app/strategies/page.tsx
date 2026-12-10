import { StrategyCards } from "../StrategyCards";

export default function StrategiesPage() {
  return (
    <>
      <header className="page-head">
        <h1>Strategies</h1>
        <p className="lede">
          Pick a strategy to backtest. Each one replays its rules on daily prices, fills orders at
          the next day&apos;s open after costs, and compares the result with buying and holding.
        </p>
      </header>
      <div className="strategy-grid">
        <StrategyCards />
      </div>
    </>
  );
}
