import { z } from "zod";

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

/**
 * A simulator wallet as stored, in the browser and in an account (QP-STD-002). Saved
 * wallets must keep loading, so a changed shape needs a default or a new version.
 */
export const simStateSchema = z.object({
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
});
export type SimState = z.infer<typeof simStateSchema>;
