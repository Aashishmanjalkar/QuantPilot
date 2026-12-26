import { isScanUniverse } from "@/lib/api";
import { ScannerView } from "./ScannerView";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function ScannerPage({
  searchParams,
}: {
  searchParams: Promise<{ asOf?: string | string[]; universe?: string | string[] }>;
}) {
  const { asOf, universe } = await searchParams;
  const initialAsOf = typeof asOf === "string" && ISO_DATE.test(asOf) ? asOf : undefined;
  const initialUniverse = isScanUniverse(universe) ? universe : undefined;
  return (
    <>
      <header className="page-head">
        <h1>Breakout scanner</h1>
        <p className="lede">
          Go back to any trading day and see which Nifty 200 or Nifty 500 stocks were breaking out
          of their range, or sitting just below resistance, using only the prices known that day.
          Pick one to open its chart as of that day and trade it forward with a virtual wallet.
        </p>
      </header>
      <ScannerView initialAsOf={initialAsOf} initialUniverse={initialUniverse} />
    </>
  );
}
