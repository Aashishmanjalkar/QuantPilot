import Link from "next/link";
import { StrategyForm } from "../../StrategyForm";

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
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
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
