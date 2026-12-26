"use client";

import { useMemo, useState } from "react";
import { backtestStorageKey } from "@/lib/simStore";
import { DEFAULT_COST_PCT, createSim, type Sim } from "@/lib/simulator";
import { Simulator } from "../../simulator/SimulatorView";
import { useSim } from "../../simulator/useSim";

const CAPITAL = 100_000;

/** Replays one stock from the scanned day, with a wallet of its own. */
export function BacktestView({ ticker, date }: { ticker: string; date: string }) {
  const [saved, setSaved] = useSim(backtestStorageKey(ticker, date));
  const [runs, setRuns] = useState(0);
  const fresh = useMemo(
    () => createSim({ startDate: date, capital: CAPITAL, costPct: DEFAULT_COST_PCT }),
    [date],
  );
  if (saved === undefined) return <p className="muted">Loading the chart…</p>;

  function update(next: Sim | null) {
    setSaved(next);
    if (next === null) setRuns((n) => n + 1); // a reset also clears the ticket and messages
  }
  return <Simulator key={runs} sim={saved ?? fresh} setSim={update} focus={ticker} />;
}
