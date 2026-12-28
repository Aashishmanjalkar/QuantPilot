import Link from "next/link";
import { StrategyForm } from "../../StrategyForm";
import { Icon } from "../../Icon";

export default async function RsiStrategyPage({
  searchParams,
}: {
  searchParams: Promise<{ ticker?: string | string[] }>;
}) {
  const { ticker } = await searchParams;
  const initialTicker = typeof ticker === "string" ? ticker.trim().toUpperCase() : undefined;
  return (
    <>
      <Link
        href={initialTicker ? `/?symbol=${encodeURIComponent(initialTicker)}` : "/"}
        className="back"
      >
        <Icon name="back" size={14} />
        Markets
      </Link>
      <header className="page-head">
        <h1>Backtest an RSI strategy</h1>
        <p className="lede">
          Pick a ticker and the RSI levels to buy and sell at. QuantPilot replays the rules on daily
          prices, fills each order at the next day&apos;s open after costs, and compares the result
          with buying and holding.
        </p>
      </header>
      <StrategyForm initialTicker={initialTicker} />
    </>
  );
}
