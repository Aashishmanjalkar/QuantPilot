import Link from "next/link";
import { redirect } from "next/navigation";
import { isScanUniverse } from "@/lib/api";
import { dayLabel } from "@/lib/format";
import { BacktestView } from "./BacktestView";

type Param = string | string[] | undefined;
const text = (v: Param) => (typeof v === "string" ? v.trim() : "");

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

export default async function ScannerBacktestPage({
  searchParams,
}: {
  searchParams: Promise<{ ticker?: Param; date?: Param; universe?: Param; lookback?: Param }>;
}) {
  const params = await searchParams;
  const ticker = text(params.ticker).toUpperCase();
  const date = text(params.date);
  const lookback = text(params.lookback);
  if (!ticker || !isDay(date)) redirect("/scanner");

  const back = new URLSearchParams({ asOf: date });
  if (isScanUniverse(params.universe)) back.set("universe", params.universe);
  const strategy = new URLSearchParams({ ticker, start: date });
  if (lookback) strategy.set("lookback", lookback);

  return (
    <>
      <Link href={`/scanner?${back}`} className="back">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
        Scanner
      </Link>
      <header className="backtest-head">
        <h1>Backtest {ticker.replace(/\.NS$/, "")}</h1>
        <p>
          Starts on {dayLabel(date)}. Take a position, then step forward to see how it plays out, or{" "}
          <Link href={`/strategies/breakout?${strategy}`}>run the breakout strategy on it</Link>.
        </p>
      </header>
      <BacktestView key={`${ticker}|${date}`} ticker={ticker} date={date} />
    </>
  );
}
