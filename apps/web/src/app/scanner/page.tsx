import { isScanUniverse } from "@/lib/api";
import { Icon } from "../Icon";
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
        <div className="page-title">
          <h1>Breakout scanner</h1>
          <span className="tag">
            <Icon name="history" size={13} />
            Point-in-time replay
          </span>
        </div>
        <p className="lede">
          Scan Nifty 200 or Nifty 500 stocks as of any past trading day using only prices known that
          day, then open a chart to trade forward.
        </p>
      </header>
      <ScannerView initialAsOf={initialAsOf} initialUniverse={initialUniverse} />
    </>
  );
}
