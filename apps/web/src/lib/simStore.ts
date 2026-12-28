import { simStateSchema } from "@quantpilot/shared";
import type { z } from "zod";
import type { Sim } from "./simulator";

/**
 * Where the simulator keeps its wallet: this browser, or the user's account once signed in
 * (walletSync.ts). The same keys name the wallets in both.
 */
export const SIM_STORAGE_KEY = "qp-sim-v1";

const BACKTEST_PREFIX = "qp-backtest-v1:";

/** A backtest opened from the scanner keeps its own wallet, apart from the simulator's. */
export const backtestStorageKey = (ticker: string, date: string) =>
  `${BACKTEST_PREFIX}${ticker}:${date}`;

/** The stock and scan day of a backtest's key; null for the simulator's. */
export function parseBacktestKey(key: string): { ticker: string; date: string } | null {
  const m = /^qp-backtest-v1:(.+):(\d{4}-\d{2}-\d{2})$/.exec(key);
  return m ? { ticker: m[1]!, date: m[2]! } : null;
}

// QP-STD-002: stored state is outside input too (older versions, hand edits).
const simSchema = simStateSchema satisfies z.ZodType<Sim>;

export function parseSim(raw: string | null): Sim | null {
  if (!raw) return null;
  try {
    const parsed = simSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function loadSim(key = SIM_STORAGE_KEY): Sim | null {
  try {
    return parseSim(localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function saveSim(sim: Sim | null, key = SIM_STORAGE_KEY): void {
  try {
    if (sim) localStorage.setItem(key, JSON.stringify(sim));
    else localStorage.removeItem(key);
  } catch {
    // Storage full or disabled: the session still works, it just isn't kept.
  }
}

/** Keys of every wallet this browser holds. */
export function localWalletKeys(): string[] {
  try {
    return Object.keys(localStorage).filter(
      (k) => k === SIM_STORAGE_KEY || k.startsWith(BACKTEST_PREFIX),
    );
  } catch {
    return [];
  }
}
