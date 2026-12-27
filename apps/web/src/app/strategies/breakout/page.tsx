import Link from "next/link";
import { StrategyForm } from "../../StrategyForm";
import { Icon } from "../../Icon";

export default async function BreakoutStrategyPage({
  searchParams,
}: {
  searchParams: Promise<{
    ticker?: string | string[];
    start?: string | string[];
    lookback?: string | string[];
  }>;
}) {
  const { ticker, start, lookback } = await searchParams;
  const initialTicker = typeof ticker === "string" ? ticker.trim().toUpperCase() : undefined;
  const initialStart = typeof start === "string" ? start.trim() : undefined;
  const initialLookback = typeof lookback === "string" ? lookback.trim() : undefined;
  const fromScanner = initialStart !== undefined;
  return (
    <>
      <Link
        href={
          fromScanner
            ? `/scanner?asOf=${encodeURIComponent(initialStart)}`
            : initialTicker
              ? `/?symbol=${encodeURIComponent(initialTicker)}`
              : "/"
        }
        className="back"
      >
        <Icon name="back" size={14} />
        {fromScanner ? "Scanner" : "Markets"}
      </Link>
      <header className="page-head">
        <h1>Backtest a breakout strategy</h1>
        <p className="lede">
          Pick a ticker and the channel lengths. QuantPilot buys when the close breaks above the
          highest high of the previous days, sells when it breaks below the lowest low, fills each
          order at the next day&apos;s open after costs, and compares the result with buying and
          holding.
        </p>
        <p className="lede">
          Not sure which stock?{" "}
          <Link href="/scanner">Scan the Nifty 200 or Nifty 500 for breakouts</Link> on any past
          date.
        </p>
      </header>
      <StrategyForm
        kind="breakout"
        initialTicker={initialTicker}
        initialStart={initialStart}
        initialLookback={initialLookback}
      />
    </>
  );
}
