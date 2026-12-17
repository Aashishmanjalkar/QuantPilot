import { ScannerView } from "./ScannerView";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function ScannerPage({
  searchParams,
}: {
  searchParams: Promise<{ asOf?: string | string[] }>;
}) {
  const { asOf } = await searchParams;
  const initialAsOf = typeof asOf === "string" && ISO_DATE.test(asOf) ? asOf : undefined;
  return (
    <>
      <header className="page-head">
        <h1>Breakout scanner</h1>
        <p className="lede">
          Go back to any trading day and see which Nifty 200 stocks were breaking out of their
          range, or sitting just below resistance, using only the prices known that day. Pick one to
          backtest the breakout strategy from that day on.
        </p>
      </header>
      <ScannerView initialAsOf={initialAsOf} />
    </>
  );
}
