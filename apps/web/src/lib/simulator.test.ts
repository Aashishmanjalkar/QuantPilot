import { describe, expect, it } from "vitest";
import {
  advance,
  available,
  cancelOrder,
  createSim,
  dailyPnl,
  datesFor,
  drawnLevels,
  equity,
  futureWeekdays,
  maxDrawdownPct,
  monthGrid,
  placeOrder,
  realized,
  setExitRequested,
  suggestedQty,
  type Bar,
  type Sim,
} from "./simulator";

const bar = (date: string, open: number, high: number, low: number, close: number): Bar => ({
  date,
  open,
  high,
  low,
  close,
  volume: 1000,
});

const barMap = (...bars: Bar[]) => new Map([["X.NS", new Map(bars.map((b) => [b.date, b]))]]);

function ok(r: ReturnType<typeof placeOrder>): Sim {
  if (!r.ok) throw new Error(r.error);
  return r.sim;
}

/** 10,000 capital, 0.1% cost per side, a buy of 10 shares sized at 100, stop 95, target 110. */
function withOrder(costPct = 0.1): Sim {
  const sim = createSim({ startDate: "2021-01-04", capital: 10_000, costPct });
  return ok(placeOrder(sim, { ticker: "X.NS", qty: 10, stop: 95, target: 110, refPrice: 100 }));
}

describe("placeOrder", () => {
  it("reserves the sized cost plus the buy fee", () => {
    const sim = withOrder();
    // 10 * 100 * 1.001 = 1,001 reserved; cash itself is only spent at the fill.
    expect(sim.cash).toBe(10_000);
    expect(available(sim)).toBeCloseTo(8_999, 6);
    expect(sim.trades[0]).toMatchObject({ status: "pending", orderDate: "2021-01-04" });
  });

  it.each([
    [{ qty: 0 }, "Quantity"],
    [{ qty: 1.5 }, "Quantity"],
    [{ stop: 100 }, "Stop loss"],
    [{ target: 99 }, "Target"],
    [{ qty: 100 }, "Not enough cash"], // 100 * 100 * 1.001 = 10,010 > 10,000
  ])("rejects %o", (change, message) => {
    const sim = createSim({ startDate: "2021-01-04", capital: 10_000, costPct: 0.1 });
    const r = placeOrder(sim, {
      ticker: "X.NS",
      qty: 10,
      stop: 95,
      target: 110,
      refPrice: 100,
      ...change,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });
});

describe("advance: fills and exits (QP-STD-003)", () => {
  it("fills at the next open and books the target with both fees", () => {
    const sim = advance(
      withOrder(),
      ["2021-01-05", "2021-01-06"],
      barMap(bar("2021-01-05", 101, 104, 99, 103), bar("2021-01-06", 104, 111, 103, 109)),
    );
    const t = sim.trades[0]!;
    expect(t).toMatchObject({
      status: "closed",
      entryDate: "2021-01-05",
      entryPrice: 101,
      exitDate: "2021-01-06",
      exitPrice: 110,
      exitReason: "target",
    });
    // Buy 10 @ 101 = 1,010 + fee 1.01; sell 10 @ 110 = 1,100 - fee 1.10.
    // Cash 10,000 - 1,011.01 + 1,098.90 = 10,087.89; P&L 87.89.
    expect(sim.cash).toBeCloseTo(10_087.89, 6);
    expect(realized(sim)).toBeCloseTo(87.89, 6);
    // Day 1 marks at the close: 8,988.99 + 10 * 103 = 10,018.99.
    expect(sim.history.map((p) => p.date)).toEqual(["2021-01-04", "2021-01-05", "2021-01-06"]);
    expect(sim.history[1]!.equity).toBeCloseTo(10_018.99, 6);
    expect(sim.history[2]!.equity).toBeCloseTo(10_087.89, 6);
    expect(sim.events.map((e) => e.kind)).toEqual(["filled", "target"]);
  });

  it("exits a stop at the stop price, or at the open on a gap down", () => {
    const touched = advance(
      withOrder(0),
      ["2021-01-05", "2021-01-06"],
      barMap(bar("2021-01-05", 100, 101, 98, 99), bar("2021-01-06", 98, 99, 94, 96)),
    );
    expect(touched.trades[0]).toMatchObject({ exitPrice: 95, exitReason: "stop" });
    expect(realized(touched)).toBeCloseTo(-50, 6); // 10 * (95 - 100)

    const gapped = advance(
      withOrder(0),
      ["2021-01-05", "2021-01-06"],
      barMap(bar("2021-01-05", 100, 101, 98, 99), bar("2021-01-06", 90, 92, 88, 91)),
    );
    expect(gapped.trades[0]).toMatchObject({ exitPrice: 90, exitReason: "stop" });
    expect(realized(gapped)).toBeCloseTo(-100, 6);
  });

  it("takes a gap up over the target at the open", () => {
    const sim = advance(
      withOrder(0),
      ["2021-01-05", "2021-01-06"],
      barMap(bar("2021-01-05", 100, 101, 98, 99), bar("2021-01-06", 115, 118, 112, 117)),
    );
    expect(sim.trades[0]).toMatchObject({ exitPrice: 115, exitReason: "target" });
  });

  it("assumes the stop came first when one bar reaches both levels", () => {
    const sim = advance(withOrder(0), ["2021-01-05"], barMap(bar("2021-01-05", 100, 112, 94, 105)));
    expect(sim.trades[0]).toMatchObject({ entryPrice: 100, exitPrice: 95, exitReason: "stop" });
  });

  it("can stop out on the fill bar itself", () => {
    const sim = advance(withOrder(0), ["2021-01-05"], barMap(bar("2021-01-05", 99, 100, 94, 96)));
    expect(sim.trades[0]).toMatchObject({ entryPrice: 99, exitPrice: 95, exitDate: "2021-01-05" });
  });

  it("does not use bars after the days played", () => {
    // The stop is hit only on 01-07, which this advance does not reach.
    const sim = advance(
      withOrder(0),
      ["2021-01-05", "2021-01-06"],
      barMap(
        bar("2021-01-05", 100, 101, 98, 99),
        bar("2021-01-06", 99, 100, 97, 98),
        bar("2021-01-07", 98, 98, 80, 81),
      ),
    );
    expect(sim.date).toBe("2021-01-06");
    expect(sim.trades[0]).toMatchObject({ status: "open", mark: 98 });
    expect(equity(sim)).toBeCloseTo(9_000 + 980, 6);
  });

  it("stays pending while the stock does not trade", () => {
    const sim = advance(withOrder(), ["2021-01-05"], new Map());
    expect(sim.trades[0]!.status).toBe("pending");
    expect(sim.history[1]!.equity).toBe(10_000);
  });

  it("exits manually at the next open", () => {
    let sim = advance(withOrder(0), ["2021-01-05"], barMap(bar("2021-01-05", 100, 102, 99, 101)));
    const r = setExitRequested(sim, 1, true);
    if (!r.ok) throw new Error(r.error);
    sim = advance(r.sim, ["2021-01-06"], barMap(bar("2021-01-06", 103, 104, 96, 97)));
    expect(sim.trades[0]).toMatchObject({ exitPrice: 103, exitReason: "manual" });
    expect(realized(sim)).toBeCloseTo(30, 6);
  });

  it("buys fewer shares when the open leaves too little cash, and cancels at zero", () => {
    const sim = createSim({ startDate: "2021-01-04", capital: 1_000, costPct: 0 });
    const placed = ok(
      placeOrder(sim, { ticker: "X.NS", qty: 10, stop: 90, target: 120, refPrice: 100 }),
    );
    const partial = advance(placed, ["2021-01-05"], barMap(bar("2021-01-05", 125, 126, 124, 125)));
    // 1,000 / 125 = 8 shares; the open is above the target, so it books at the open.
    expect(partial.trades[0]).toMatchObject({ qty: 8, entryPrice: 125 });
    const none = advance(
      placed,
      ["2021-01-05"],
      barMap(bar("2021-01-05", 2_000, 2_000, 2_000, 2_000)),
    );
    expect(none.trades[0]).toMatchObject({ status: "cancelled" });
  });

  it("cancels a pending order and frees its cash", () => {
    const r = cancelOrder(withOrder(), 1);
    if (!r.ok) throw new Error(r.error);
    expect(r.sim.trades[0]!.status).toBe("cancelled");
    expect(available(r.sim)).toBe(10_000);
  });
});

describe("datesFor", () => {
  const cal = [
    "2021-01-04",
    "2021-01-05",
    "2021-01-06",
    "2021-01-08",
    "2021-01-11",
    "2021-01-12",
    "2021-02-04",
    "2021-02-05",
  ];

  it("plays the next trading day, a week, or a month", () => {
    expect(datesFor(cal, "2021-01-06", "day", "2021-12-31")).toEqual(["2021-01-08"]);
    expect(datesFor(cal, "2021-01-05", "week", "2021-12-31")).toEqual([
      "2021-01-06",
      "2021-01-08",
      "2021-01-11",
      "2021-01-12",
    ]);
    expect(datesFor(cal, "2021-01-05", "month", "2021-12-31").at(-1)).toBe("2021-02-05");
  });

  it("stops at the latest day with data", () => {
    expect(datesFor(cal, "2021-01-05", "week", "2021-01-08")).toEqual(["2021-01-06", "2021-01-08"]);
    expect(datesFor(cal, "2021-02-05", "day", "2021-02-05")).toEqual([]);
  });
});

describe("wallet helpers", () => {
  it("reports each day's change and booked P&L", () => {
    const sim = advance(
      withOrder(0),
      ["2021-01-05", "2021-01-06"],
      barMap(bar("2021-01-05", 100, 104, 99, 103), bar("2021-01-06", 104, 111, 103, 109)),
    );
    const days = dailyPnl(sim);
    expect(days.get("2021-01-05")).toEqual({ change: 30, booked: 0, equity: 10_030 });
    expect(days.get("2021-01-06")).toEqual({ change: 70, booked: 100, equity: 10_100 });
  });

  it("measures drawdown from the running peak", () => {
    const h = [100, 120, 90, 130].map((equity, i) => ({
      date: `d${i}`,
      equity,
      cash: 0,
      realized: 0,
    }));
    expect(maxDrawdownPct(h)).toBeCloseTo(-25, 6); // 120 -> 90
  });

  it("lays a month out in Monday-first weeks", () => {
    const weeks = monthGrid(2021, 1); // February 2021 starts on a Monday
    expect(weeks).toHaveLength(4);
    expect(weeks[0]![0]).toBe("2021-02-01");
    expect(monthGrid(2021, 4)[0]!.slice(0, 5)).toEqual([null, null, null, null, null]); // May 1 is a Saturday
  });

  it("lists future weekdays only", () => {
    expect(futureWeekdays("2021-01-08", 3)).toEqual(["2021-01-11", "2021-01-12", "2021-01-13"]);
  });
});

describe("drawing levels", () => {
  it("splits a stroke across the entry into stop and target, in either direction", () => {
    expect(drawnLevels(100, 95.02, 110.04)).toEqual({ stop: 95, target: 110.05 });
    expect(drawnLevels(100, 110, 95)).toEqual({ stop: 95, target: 110 });
  });

  it("sets one side, where the stroke ended, when it stays on that side", () => {
    expect(drawnLevels(100, 92, 95)).toEqual({ stop: 95 });
    expect(drawnLevels(100, 120, 110)).toEqual({ target: 110 });
    expect(drawnLevels(100, 100, 100)).toEqual({});
  });

  it("sizes the order from the drawn stop, capped by cash", () => {
    const sim = createSim({ startDate: "2021-01-04", capital: 10_000, costPct: 0 });
    // Risk 1% of 10,000 = 100: at 5 a share that is 20 shares.
    expect(suggestedQty(sim, 100, 95, 1)).toBe(20);
    // At 0.5 a share risk allows 200, but cash buys only 100.
    expect(suggestedQty(sim, 100, 99.5, 1)).toBe(100);
    expect(suggestedQty(sim, 100, 0, 1)).toBeNull();
    expect(suggestedQty(sim, 100, 101, 1)).toBeNull();
  });
});
