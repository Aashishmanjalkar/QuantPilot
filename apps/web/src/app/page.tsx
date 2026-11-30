import { StrategyForm } from "./StrategyForm";

export default function HomePage() {
  return (
    <>
      <header className="page-head">
        <h1>Backtest an RSI strategy</h1>
        <p className="lede">
          Pick a ticker and the RSI levels to buy and sell at. QuantPilot replays the rules on daily
          prices, fills each order at the next day&apos;s open after costs, and compares the result
          with buying and holding.
        </p>
      </header>
      <StrategyForm />
    </>
  );
}
