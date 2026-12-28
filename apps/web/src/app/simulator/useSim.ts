"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, getMarketHistory } from "@/lib/api";
import { SIM_STORAGE_KEY, loadSim, saveSim } from "@/lib/simStore";
import type { Bar, Sim } from "@/lib/simulator";
import { accountWallet } from "@/lib/walletSync";
import { useAuth } from "../AuthProvider";

/** Trading calendar source: the Nifty 50 trades on every NSE session. */
export const CALENDAR_SYMBOL = "^NSEI";

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export function shiftDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDay(d);
}

/** Last day the simulator may reach: yesterday, whose bars are complete. */
export function latestDay(): string {
  return shiftDays(isoDay(new Date()), -1);
}

const noSubscription = () => () => {};

/**
 * The saved simulation: from the user's account when signed in, otherwise from this
 * browser. `undefined` until it is known.
 */
export function useSim(
  key = SIM_STORAGE_KEY,
): [Sim | null | undefined, (next: Sim | null) => void] {
  const { user } = useAuth();
  const [local, setLocal] = useState<Sim | null | undefined>(undefined);
  useEffect(() => {
    setLocal(loadSim(key));
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) setLocal(loadSim(key));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);

  const remote = user ? accountWallet(user.id, key) : null;
  const stored = useSyncExternalStore(
    remote ? remote.subscribe : noSubscription,
    () => remote?.sim,
    () => undefined,
  );
  useEffect(() => void remote?.load(), [remote]);

  const update = useCallback(
    (next: Sim | null) => {
      if (remote) return remote.set(next);
      saveSim(next, key);
      setLocal(next);
    },
    [key, remote],
  );
  return [user === undefined ? undefined : remote ? stored : local, update];
}

type Loaded = { from: string; to: string; bars: Bar[]; byDate: Map<string, Bar> };

/** About 19 years: under the API's 20-year limit for one request. */
const MAX_SPAN_DAYS = 365 * 19;
/** History shown before the day a stock is first looked at. */
export const LOOKBACK_DAYS = 450;

/**
 * Daily bars per ticker, fetched once over a wide window and kept in memory. The window
 * reaches past the simulator's day so that playing forward needs no new requests; the
 * UI only ever shows or trades on bars up to the current day.
 */
export function useBars() {
  const cache = useRef(new Map<string, Loaded>());
  const inflight = useRef(new Map<string, Promise<Loaded>>());
  const [version, setVersion] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const ensure = useCallback(async (ticker: string, from: string, to: string): Promise<Loaded> => {
    const have = cache.current.get(ticker);
    if (have && have.from <= from && have.to >= to) return have;
    const key = `${ticker}|${from}|${to}`;
    const pending = inflight.current.get(key);
    if (pending) return pending;

    const latest = latestDay();
    const start = have ? (have.from < from ? have.from : from) : from;
    let end = shiftDays(start, MAX_SPAN_DAYS);
    if (end > latest) end = latest;
    if (end < to) end = to; // a window wider than one request: drop the early part
    const begin = shiftDays(end, -MAX_SPAN_DAYS) > start ? shiftDays(end, -MAX_SPAN_DAYS) : start;

    const job = getMarketHistory(ticker, begin, end)
      .then((bars) => {
        const loaded: Loaded = {
          from: begin,
          to: end,
          bars,
          byDate: new Map(bars.map((b) => [b.date, b])),
        };
        cache.current.set(ticker, loaded);
        setErrors(({ [ticker]: _, ...rest }) => rest);
        setVersion((v) => v + 1);
        return loaded;
      })
      .catch((err: unknown) => {
        const message = err instanceof ApiError ? err.message : "Could not load prices";
        setErrors((e) => ({ ...e, [ticker]: message }));
        throw err;
      })
      .finally(() => inflight.current.delete(key));
    inflight.current.set(key, job);
    return job;
  }, []);

  const get = useCallback((ticker: string) => cache.current.get(ticker), []);

  return { ensure, get, version, errors };
}
