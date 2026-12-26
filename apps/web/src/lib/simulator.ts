/**
 * Paper-trading simulator: replay the market from a past date with a virtual wallet.
 *
 * Fill rules follow QP-STD-003, the backtest engine's no-lookahead rule:
 * - An order placed on day D (after D's close) fills at the open of the next trading day
 *   the stock trades.
 * - Its stop loss and target then rest in the market. On each later bar, and on the fill
 *   bar itself:
 *   - an open at or below the stop exits at the open (a gap down fills worse than the
 *     stop); an open at or above the target exits at the open (a gap up fills better);
 *   - otherwise a low reaching the stop exits at the stop, and a high reaching the target
 *     exits at the target. When one bar reaches both, the stop is assumed to have come
 *     first: daily bars cannot tell, and assuming the worse case keeps results honest.
 * - A manual exit fills at the next bar's open.
 * Costs: `costPct` percent of the traded value is charged on every buy and every sell
 * (brokerage, taxes and slippage together), as an explicit setting (QP-STD-004 spirit).
 *
 * Everything here is pure: callers pass bars in and get a new state back.
 */

export type Bar = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type ExitReason = "stop" | "target" | "manual";
export type TradeStatus = "pending" | "open" | "closed" | "cancelled";

export type Trade = {
  id: number;
  ticker: string;
  qty: number;
  stop: number;
  target: number;
  /** Day the order was placed; it fills on the next trading day. */
  orderDate: string;
  /** Close on the order day: the price the order was sized with. */
  refPrice: number;
  status: TradeStatus;
  entryDate: string | null;
  entryPrice: number | null;
  entryFee: number;
  /** Latest close seen while open (or the exit price once closed): marks the position. */
  mark: number | null;
  exitRequested: boolean;
  exitDate: string | null;
  exitPrice: number | null;
  exitFee: number;
  exitReason: ExitReason | null;
  note: string | null;
};

/** Wallet at one day's close. */
export type DayPoint = { date: string; equity: number; cash: number; realized: number };

export type SimEvent = {
  date: string;
  tradeId: number;
  ticker: string;
  kind: "filled" | ExitReason | "cancelled";
  qty: number;
  price: number | null;
  /** Booked profit or loss after both fees, for exits. */
  pnl: number | null;
};

export type Sim = {
  version: 1;
  startDate: string;
  capital: number;
  costPct: number;
  /** The current day: every bar up to and including its close is known. */
  date: string;
  cash: number;
  trades: Trade[];
  history: DayPoint[];
  events: SimEvent[];
  nextId: number;
};

export const DEFAULT_COST_PCT = 0.1;

export function createSim(opts: { startDate: string; capital: number; costPct: number }): Sim {
  return {
    version: 1,
    startDate: opts.startDate,
    capital: opts.capital,
    costPct: opts.costPct,
    date: opts.startDate,
    cash: opts.capital,
    trades: [],
    history: [{ date: opts.startDate, equity: opts.capital, cash: opts.capital, realized: 0 }],
    events: [],
    nextId: 1,
  };
}

const fee = (value: number, costPct: number) => (value * costPct) / 100;

/** Cash set aside for pending orders, at their sizing price plus the buy fee. */
export function reserved(sim: Sim): number {
  return sim.trades
    .filter((t) => t.status === "pending")
    .reduce((sum, t) => sum + t.qty * t.refPrice * (1 + sim.costPct / 100), 0);
}

export function available(sim: Sim): number {
  return sim.cash - reserved(sim);
}

/** Profit or loss after fees: booked for a closed trade, at the mark for an open one. */
export function tradePnl(t: Trade): number | null {
  if (t.entryPrice === null) return null;
  const cost = t.qty * t.entryPrice + t.entryFee;
  if (t.status === "closed" && t.exitPrice !== null) {
    return t.qty * t.exitPrice - t.exitFee - cost;
  }
  if (t.status === "open" && t.mark !== null) return t.qty * t.mark - cost;
  return null;
}

export function equity(sim: Sim): number {
  return (
    sim.cash +
    sim.trades
      .filter((t) => t.status === "open")
      .reduce((sum, t) => sum + t.qty * (t.mark ?? t.entryPrice ?? 0), 0)
  );
}

export function realized(sim: Sim): number {
  return sim.trades
    .filter((t) => t.status === "closed")
    .reduce((sum, t) => sum + (tradePnl(t) ?? 0), 0);
}

export type OrderInput = {
  ticker: string;
  qty: number;
  stop: number;
  target: number;
  refPrice: number;
};

export type Result = { ok: true; sim: Sim } | { ok: false; error: string };

export function placeOrder(sim: Sim, o: OrderInput): Result {
  if (!(o.refPrice > 0)) return { ok: false, error: "No price for this stock on this day" };
  if (!(o.stop > 0) || o.stop >= o.refPrice) {
    return { ok: false, error: "Stop loss must be below the current price" };
  }
  if (o.target <= o.refPrice) return { ok: false, error: "Target must be above the current price" };
  if (!Number.isInteger(o.qty) || o.qty < 1) {
    return { ok: false, error: "Quantity must be a whole number of at least 1" };
  }
  const needed = o.qty * o.refPrice * (1 + sim.costPct / 100);
  if (needed > available(sim) + 1e-9) {
    return { ok: false, error: "Not enough cash for this quantity" };
  }
  const trade: Trade = {
    id: sim.nextId,
    ticker: o.ticker,
    qty: o.qty,
    stop: o.stop,
    target: o.target,
    orderDate: sim.date,
    refPrice: o.refPrice,
    status: "pending",
    entryDate: null,
    entryPrice: null,
    entryFee: 0,
    mark: null,
    exitRequested: false,
    exitDate: null,
    exitPrice: null,
    exitFee: 0,
    exitReason: null,
    note: null,
  };
  return { ok: true, sim: { ...sim, trades: [...sim.trades, trade], nextId: sim.nextId + 1 } };
}

function patch(sim: Sim, id: number, f: (t: Trade) => Trade | string): Result {
  const t = sim.trades.find((x) => x.id === id);
  if (!t) return { ok: false, error: "Unknown trade" };
  const next = f(t);
  if (typeof next === "string") return { ok: false, error: next };
  return { ok: true, sim: { ...sim, trades: sim.trades.map((x) => (x.id === id ? next : x)) } };
}

export function cancelOrder(sim: Sim, id: number): Result {
  const r = patch(sim, id, (t) =>
    t.status === "pending"
      ? { ...t, status: "cancelled", note: "Cancelled" }
      : "Only a pending order can be cancelled",
  );
  if (!r.ok) return r;
  const t = r.sim.trades.find((x) => x.id === id)!;
  const event: SimEvent = {
    date: sim.date,
    tradeId: id,
    ticker: t.ticker,
    kind: "cancelled",
    qty: t.qty,
    price: null,
    pnl: null,
  };
  return { ok: true, sim: { ...r.sim, events: [...r.sim.events, event] } };
}

/** Toggles a manual exit at the next open for an open position. */
export function setExitRequested(sim: Sim, id: number, requested: boolean): Result {
  return patch(sim, id, (t) =>
    t.status === "open"
      ? { ...t, exitRequested: requested }
      : "Only an open position can be exited",
  );
}

/** Moves the stop or target of a pending order or open position (e.g. a trailing stop). */
export function updateLevels(sim: Sim, id: number, stop: number, target: number): Result {
  return patch(sim, id, (t) => {
    if (t.status !== "pending" && t.status !== "open") return "This trade is no longer active";
    if (!(stop > 0) || !(target > stop)) return "Stop loss must be above 0 and below the target";
    return { ...t, stop, target };
  });
}

type Exit = { price: number; reason: ExitReason };

/** Which exit, if any, a bar triggers for an open position. */
export function exitOnBar(t: Trade, bar: Bar, isFillBar: boolean): Exit | null {
  if (t.exitRequested && !isFillBar) return { price: bar.open, reason: "manual" };
  if (bar.open <= t.stop) return { price: bar.open, reason: "stop" };
  if (bar.open >= t.target) return { price: bar.open, reason: "target" };
  if (bar.low <= t.stop) return { price: t.stop, reason: "stop" };
  if (bar.high >= t.target) return { price: t.target, reason: "target" };
  return null;
}

/**
 * Plays one trading day: fills pending orders at the open, then checks stops and
 * targets, marks open positions at the close and records the wallet. `barOf` returns the
 * ticker's bar for `date`, or undefined when it did not trade that day.
 */
export function step(sim: Sim, date: string, barOf: (ticker: string) => Bar | undefined): Sim {
  if (date <= sim.date) return sim;
  let cash = sim.cash;
  const events: SimEvent[] = [];
  const trades = sim.trades.map((orig): Trade => {
    let t = orig;
    if (t.status !== "pending" && t.status !== "open") return t;
    const bar = barOf(t.ticker);
    if (!bar) return t;
    let isFillBar = false;

    if (t.status === "pending") {
      const unit = bar.open * (1 + sim.costPct / 100);
      const qty = Math.min(t.qty, Math.floor((cash + 1e-9) / unit));
      if (qty < 1) {
        events.push({
          date,
          tradeId: t.id,
          ticker: t.ticker,
          kind: "cancelled",
          qty: t.qty,
          price: null,
          pnl: null,
        });
        return { ...t, status: "cancelled", note: "Not enough cash at the open" };
      }
      const entryFee = fee(qty * bar.open, sim.costPct);
      cash -= qty * bar.open + entryFee;
      t = {
        ...t,
        qty,
        status: "open",
        entryDate: date,
        entryPrice: bar.open,
        entryFee,
        mark: bar.open,
        note: qty < orig.qty ? `Bought ${qty} of ${orig.qty}: cash ran short at the open` : null,
      };
      events.push({
        date,
        tradeId: t.id,
        ticker: t.ticker,
        kind: "filled",
        qty,
        price: bar.open,
        pnl: null,
      });
      isFillBar = true;
    }

    const exit = exitOnBar(t, bar, isFillBar);
    if (!exit) return { ...t, mark: bar.close };
    const proceeds = t.qty * exit.price;
    const exitFee = fee(proceeds, sim.costPct);
    cash += proceeds - exitFee;
    const closed: Trade = {
      ...t,
      status: "closed",
      mark: exit.price,
      exitDate: date,
      exitPrice: exit.price,
      exitFee,
      exitReason: exit.reason,
      exitRequested: false,
    };
    events.push({
      date,
      tradeId: t.id,
      ticker: t.ticker,
      kind: exit.reason,
      qty: t.qty,
      price: exit.price,
      pnl: tradePnl(closed),
    });
    return closed;
  });

  const next: Sim = { ...sim, date, cash, trades, events: [...sim.events, ...events] };
  const point: DayPoint = { date, equity: equity(next), cash, realized: realized(next) };
  return { ...next, history: [...sim.history, point] };
}

/** Plays every day of `dates` after the current day, in order. */
export function advance(
  sim: Sim,
  dates: string[],
  bars: ReadonlyMap<string, ReadonlyMap<string, Bar>>,
): Sim {
  let s = sim;
  for (const d of [...dates].sort()) {
    if (d <= s.date) continue;
    s = step(s, d, (ticker) => bars.get(ticker)?.get(d));
  }
  return s;
}

export type Span = "day" | "week" | "month";

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonth(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

/**
 * Trading days a "go ahead" button plays, from a sorted calendar of trading days:
 * the next one for a day, or every one up to 7 days / 1 calendar month ahead.
 * Never past `latest`, the last day with data.
 */
export function datesFor(calendar: string[], from: string, span: Span, latest: string): string[] {
  const later = calendar.filter((d) => d > from && d <= latest);
  if (span === "day") return later.slice(0, 1);
  const until = span === "week" ? addDays(from, 7) : addMonth(from);
  return later.filter((d) => d <= until);
}

/** Rounds to the 0.05 steps NSE prices move in. */
export const tick = (v: number) => Math.round(v * 20) / 20;

/**
 * Levels set by a stroke drawn on the chart from price `from` to price `to`: the part
 * below the entry is the stop loss, the part above it the target. A stroke (or a click)
 * that stays on one side sets only that side, where it ended.
 */
export function drawnLevels(
  entry: number,
  from: number,
  to: number,
): { stop?: number; target?: number } {
  const a = tick(from);
  const b = tick(to);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (lo > 0 && lo < entry && hi > entry) return { stop: lo, target: hi };
  if (b > entry) return { target: b };
  if (b > 0 && b < entry) return { stop: b };
  return {};
}

/**
 * Shares to buy so that a hit stop loses about `riskPct` percent of the wallet, capped by
 * the free cash. Null without a stop below the entry.
 */
export function suggestedQty(
  sim: Sim,
  entry: number,
  stop: number,
  riskPct: number,
): number | null {
  if (!(stop > 0) || stop >= entry) return null;
  const byRisk = Math.floor((equity(sim) * riskPct) / 100 / (entry - stop));
  const byCash = Math.floor(available(sim) / (entry * (1 + sim.costPct / 100)));
  return Math.max(0, Math.min(byRisk, byCash));
}

/** Weekdays after `date`, for drawing a position's zone into the not-yet-seen future. */
export function futureWeekdays(date: string, count: number): string[] {
  const out: string[] = [];
  let d = date;
  while (out.length < count) {
    d = addDays(d, 1);
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d);
  }
  return out;
}

/** Each recorded day's change in wallet value (booked and unbooked) and booked P&L. */
export function dailyPnl(
  sim: Sim,
): Map<string, { change: number; booked: number; equity: number }> {
  const booked = new Map<string, number>();
  for (const e of sim.events) {
    if (e.pnl !== null) booked.set(e.date, (booked.get(e.date) ?? 0) + e.pnl);
  }
  const out = new Map<string, { change: number; booked: number; equity: number }>();
  sim.history.forEach((p, i) => {
    if (i === 0) return;
    const prev = sim.history[i - 1]!;
    out.set(p.date, {
      change: p.equity - prev.equity,
      booked: booked.get(p.date) ?? 0,
      equity: p.equity,
    });
  });
  return out;
}

/** Largest fall from a running peak of the recorded wallet value, in percent (<= 0). */
export function maxDrawdownPct(history: DayPoint[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const p of history) {
    peak = Math.max(peak, p.equity);
    if (peak > 0) worst = Math.min(worst, (p.equity / peak - 1) * 100);
  }
  return worst;
}

/** A month as calendar weeks (Monday first); days outside the month are null. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) {
    cells.push(new Date(Date.UTC(year, month, d)).toISOString().slice(0, 10));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
