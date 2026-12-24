import { SimulatorView } from "./SimulatorView";

export default function SimulatorPage() {
  return (
    <>
      <header className="page-head">
        <h1>Trading simulator</h1>
        <p className="lede">
          Go back to any day, scan for stocks breaking out to all-time highs, mark a stop loss and a
          target, and step forward a day, a week or a month at a time. Your virtual wallet settles
          every stop and target as the prices come in.
        </p>
      </header>
      <SimulatorView />
    </>
  );
}
