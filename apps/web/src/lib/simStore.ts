import { z } from "zod";
import type { Sim } from "./simulator";

/** Where the simulator keeps its wallet: this browser only, no account needed. */
export const SIM_STORAGE_KEY = "qp-sim-v1";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().finite();

const tradeSchema = z.object({
  id: z.number().int(),
  ticker: z.string(),
  qty: z.number().int().positive(),
  stop: money,
  target: money,
  orderDate: date,
  refPrice: money,
  status: z.enum(["pending", "open", "closed", "cancelled"]),
  entryDate: date.nullable(),
  entryPrice: money.nullable(),
  entryFee: money,
  mark: money.nullable(),
  exitRequested: z.boolean(),
  exitDate: date.nullable(),
  exitPrice: money.nullable(),
  exitFee: money,
  exitReason: z.enum(["stop", "target", "manual"]).nullable(),
  note: z.string().nullable(),
});

// QP-STD-002: stored state is outside input too (older versions, hand edits).
export const simSchema = z.object({
  version: z.literal(1),
  startDate: date,
  capital: money,
  costPct: money,
  date,
  cash: money,
  trades: z.array(tradeSchema),
  history: z.array(z.object({ date, equity: money, cash: money, realized: money })),
  events: z.array(
    z.object({
      date,
      tradeId: z.number().int(),
      ticker: z.string(),
      kind: z.enum(["filled", "stop", "target", "manual", "cancelled"]),
      qty: z.number(),
      price: money.nullable(),
      pnl: money.nullable(),
    }),
  ),
  nextId: z.number().int(),
}) satisfies z.ZodType<Sim>;

export function parseSim(raw: string | null): Sim | null {
  if (!raw) return null;
  try {
    const parsed = simSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function loadSim(): Sim | null {
  try {
    return parseSim(localStorage.getItem(SIM_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveSim(sim: Sim | null): void {
  try {
    if (sim) localStorage.setItem(SIM_STORAGE_KEY, JSON.stringify(sim));
    else localStorage.removeItem(SIM_STORAGE_KEY);
  } catch {
    // Storage full or disabled: the session still works, it just isn't kept.
  }
}
