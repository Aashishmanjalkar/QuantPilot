"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  SCAN_MODES,
  SCAN_UNIVERSES,
  isScanMode,
  isScanUniverse,
  scanBreakouts,
  type BreakoutScan,
  type ScanMode,
  type ScanRow,
  type ScanUniverse,
} from "@/lib/api";
import type { Interval } from "@/lib/candles";
import { dayLabel, inr, num, pct } from "@/lib/format";
import {
  DEFAULT_COST_PCT,
  advance,
  available,
  cancelOrder,
  createSim,
  datesFor,
  equity,
  futureWeekdays,
  placeOrder,
  realized,
  setExitRequested,
  suggestedQty,
  tick,
  tradePnl,
  updateLevels,
  type Bar,
  type Result,
  type Sim,
  type SimEvent,
  type Span,
  type Trade,
} from "@/lib/simulator";
import { exchangeOf } from "@/lib/market";
import { Icon } from "../Icon";
import { TickerSearch } from "../TickerSearch";
import { SimChart, type DraftLevels, type PickMode } from "./SimChart";
import { CALENDAR_SYMBOL, LOOKBACK_DAYS, latestDay, shiftDays, useBars, useSim } from "./useSim";

/** A stock's last bar older than this (calendar days) means it was not trading then. */
const STALE_DAYS = 10;
/** Default position size: lose at most this share of the wallet if the stop is hit. */
const RISK_PCT = 1;

const INTERVALS: { value: Interval; label: string; short: string; lookbackDays: number }[] = [
  { value: "D", label: "Daily", short: "1D", lookbackDays: LOOKBACK_DAYS },
  { value: "W", label: "Weekly", short: "1W", lookbackDays: 365 * 5 },
  { value: "M", label: "Monthly", short: "1M", lookbackDays: 365 * 10 },
];

const short = (ticker: string) => ticker.replace(/\.NS$/, "");

export function SimulatorView() {
  const [sim, setSim] = useSim();
  if (sim === undefined) return <p className="muted">Loading your simulation…</p>;
  if (sim === null) return <SetupForm onStart={setSim} />;
  return <Simulator sim={sim} setSim={setSim} />;
}

function SetupForm({ onStart }: { onStart: (sim: Sim) => void }) {
  const [startDate, setStartDate] = useState("2021-01-01");
  const [capital, setCapital] = useState("100000");
  const [costPct, setCostPct] = useState(String(DEFAULT_COST_PCT));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { ensure } = useBars();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const cap = Number(capital);
    const cost = Number(costPct);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
      startDate < "2001-01-01" ||
      startDate > latestDay()
    ) {
      setError(`Pick a start date between 2001-01-01 and ${latestDay()}`);
      return;
    }
    if (!(cap >= 1000 && cap <= 1e9))
      return setError("Virtual capital must be between ₹1,000 and ₹100 crore");
    if (!(cost >= 0 && cost <= 2)) return setError("Cost per trade must be between 0% and 2%");
    setError(null);
    setBusy(true);
    // Start on a trading day: the last Nifty session on or before the chosen date.
    let day = startDate;
    try {
      const cal = await ensure(CALENDAR_SYMBOL, shiftDays(startDate, -LOOKBACK_DAYS), startDate);
      const before = cal.bars.filter((b) => b.date <= startDate);
      if (before.length > 0) day = before[before.length - 1]!.date;
    } catch {
      // No calendar: start on the date as given.
    }
    setBusy(false);
    onStart(createSim({ startDate: day, capital: cap, costPct: cost }));
  }

  return (
    <form className="card sim-setup" onSubmit={submit} noValidate aria-label="Start a simulation">
      <h2>Start a simulation</h2>
      <p className="section-note">
        Travel back to a day, get a virtual wallet and trade with only what was known then. Each
        step forward reveals the next day&apos;s prices and settles your stops and targets.
      </p>
      <div className="form-grid">
        <label className="field span-2">
          <span className="field-label">Start on</span>
          <span className="field-control">
            <input
              name="startDate"
              type="date"
              min="2001-01-01"
              max={latestDay()}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </span>
        </label>
        <label className="field span-2">
          <span className="field-label">Virtual capital</span>
          <span className="field-control">
            <input
              name="capital"
              type="number"
              step="1000"
              value={capital}
              onChange={(e) => setCapital(e.target.value)}
            />
            <span className="suffix">₹</span>
          </span>
        </label>
        <label className="field span-2">
          <span className="field-label">Cost per buy and per sell</span>
          <span className="field-control">
            <input
              name="costPct"
              type="number"
              step="0.01"
              value={costPct}
              onChange={(e) => setCostPct(e.target.value)}
            />
            <span className="suffix">%</span>
          </span>
        </label>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="form-actions">
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? "Finding the trading day…" : "Start simulation"}
        </button>
      </div>
    </form>
  );
}

type Selected = { ticker: string; row: ScanRow | null };
/** `qty` null: sized from the stop loss until the user types a quantity. */
type Ticket = { qty: string | null; stop: string; target: string };
const EMPTY_TICKET: Ticket = { qty: null, stop: "", target: "" };

/**
 * The replay itself. With `focus` it is a backtest of that one stock: the chart comes first,
 * with the wallet and the order ticket beside it instead of the scanner.
 */
export function Simulator({
  sim,
  setSim,
  focus,
}: {
  sim: Sim;
  setSim: (s: Sim | null) => void;
  focus?: string;
}) {
  const bars = useBars();
  const { ensure, get } = bars;
  const [selected, setSelected] = useState<Selected | null>(
    focus ? { ticker: focus, row: null } : null,
  );
  const [interval, setChartInterval] = useState<Interval>("D");
  const [ticket, setTicket] = useState<Ticket>(EMPTY_TICKET);
  const [ticketFor, setTicketFor] = useState<string | null>(null);
  const [pickMode, setPickMode] = useState<PickMode>(null);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [lastEvents, setLastEvents] = useState<SimEvent[]>([]);
  const [search, setSearch] = useState("");
  const chartRef = useRef<HTMLDivElement>(null);

  const apply = useCallback(
    (r: Result) => {
      if (r.ok) {
        setSim(r.sim);
        setNotice(null);
      } else setNotice({ tone: "error", text: r.error });
      return r.ok;
    },
    [setSim],
  );

  // Calendar and every held stock, loaded up front so stepping forward is instant.
  const held = useMemo(
    () => [
      ...new Set(
        sim.trades
          .filter((t) => t.status === "pending" || t.status === "open")
          .map((t) => t.ticker),
      ),
    ],
    [sim.trades],
  );
  useEffect(() => {
    for (const t of [CALENDAR_SYMBOL, ...held]) {
      ensure(t, shiftDays(sim.date, -LOOKBACK_DAYS), sim.date).catch(() => {});
    }
  }, [ensure, held, sim.date]);

  // Weekly and monthly candles need more years behind them than daily ones.
  const selTicker = selected?.ticker;
  useEffect(() => {
    if (!selTicker) return;
    const { lookbackDays } = INTERVALS.find((i) => i.value === interval)!;
    ensure(selTicker, shiftDays(sim.date, -lookbackDays), sim.date).catch(() => {});
  }, [ensure, selTicker, interval, sim.date]);

  const selLoaded = selected ? get(selected.ticker) : undefined;
  const selBars = useMemo(
    // A new load replaces the cached object, so `selLoaded` changes when bars arrive.
    () => (selLoaded ? selLoaded.bars.filter((b) => b.date <= sim.date) : []),
    [selLoaded, sim.date],
  );
  const lastBar = selBars[selBars.length - 1];
  const stale =
    !lastBar || (Date.parse(sim.date) - Date.parse(lastBar.date)) / 86_400_000 > STALE_DAYS;
  const refPrice = lastBar && !stale ? lastBar.close : null;
  const active = selected
    ? sim.trades.find(
        (t) => t.ticker === selected.ticker && (t.status === "pending" || t.status === "open"),
      )
    : undefined;
  const chartTrades = useMemo(
    () =>
      selected
        ? sim.trades.filter((t) => t.ticker === selected.ticker && t.entryDate !== null)
        : [],
    [sim.trades, selected],
  );

  // A stock starts with no levels: the user draws them. An active trade shows its own.
  const ticketKey = selected ? `${selected.ticker}|${active ? active.id : "new"}` : null;
  useEffect(() => {
    if (!selected || ticketKey === null || ticketFor === ticketKey || refPrice === null) return;
    setTicketFor(ticketKey);
    setDrawing(false);
    setTicket(
      active
        ? { qty: String(active.qty), stop: String(active.stop), target: String(active.target) }
        : EMPTY_TICKET,
    );
  }, [selected, ticketKey, ticketFor, refPrice, active]);

  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawing(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawing]);

  /** Stop under the scanned base (or recent low), target at twice the risk. */
  function suggestLevels() {
    if (!selected || refPrice === null) return;
    const recentLow = Math.min(...selBars.slice(-10).map((b) => b.low));
    const base = selected.row ? selected.row.support : recentLow;
    const stop = tick(base < refPrice && base >= refPrice * 0.85 ? base : refPrice * 0.95);
    const target = tick(refPrice + 2 * (refPrice - stop));
    setTicket((t) => ({ ...t, stop: String(stop), target: String(target) }));
    setDrawing(false);
    setPickMode(null);
  }

  const select = useCallback(
    (ticker: string, row: ScanRow | null) => {
      setSelected({ ticker, row });
      setTicketFor(null);
      setPickMode(null);
      setDrawing(false);
      setNotice(null);
      ensure(ticker, shiftDays(sim.date, -LOOKBACK_DAYS), sim.date).catch(() => {});
      requestAnimationFrame(() =>
        chartRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    },
    [ensure, sim.date],
  );

  const stop = Number(ticket.stop);
  const target = Number(ticket.target);
  const autoQty = refPrice === null ? null : suggestedQty(sim, refPrice, stop, RISK_PCT);
  const qtyText = ticket.qty ?? (autoQty === null ? "" : String(autoQty));
  const qty = Number(qtyText);
  const entryRef = active?.entryPrice ?? refPrice;
  const hasLevels = stop > 0 || target > 0;
  const draft: DraftLevels | null =
    entryRef !== null && (hasLevels || drawing)
      ? { entry: entryRef, stop: stop > 0 ? stop : null, target: target > 0 ? target : null }
      : null;

  const onPick = useCallback((mode: "stop" | "target", value: number) => {
    setTicket((t) => ({ ...t, [mode]: String(tick(value)) }));
    setPickMode(null);
  }, []);

  const onLevels = useCallback((l: { stop: number | null; target: number | null }) => {
    setTicket((t) => ({
      ...t,
      stop: l.stop === null ? "" : String(l.stop),
      target: l.target === null ? "" : String(l.target),
    }));
  }, []);
  const onDrawn = useCallback(() => setDrawing(false), []);

  function toggleDrawing() {
    setPickMode(null);
    if (!drawing) setTicket((t) => ({ ...t, stop: "", target: "" }));
    setDrawing(!drawing);
  }

  function setRMultiple(r: number) {
    if (entryRef === null || !(stop > 0) || stop >= entryRef) return;
    setTicket((t) => ({ ...t, target: String(tick(entryRef + r * (entryRef - stop))) }));
  }

  function submitOrder(e: FormEvent) {
    e.preventDefault();
    if (!selected || refPrice === null) return;
    if (active) {
      if (apply(updateLevels(sim, active.id, stop, target))) {
        setNotice({ tone: "info", text: `Levels updated for ${short(active.ticker)}` });
      }
      return;
    }
    if (!hasLevels) {
      setNotice({ tone: "error", text: "Draw your stop loss and target on the chart first" });
      return;
    }
    if (apply(placeOrder(sim, { ticker: selected.ticker, qty, stop, target, refPrice }))) {
      setNotice({
        tone: "info",
        text: `Buy order placed: ${qty} ${short(selected.ticker)} at the next open`,
      });
    }
  }

  async function go(span: Span) {
    setBusy(true);
    setNotice(null);
    const latest = latestDay();
    const until = shiftDays(sim.date, span === "day" ? 10 : span === "week" ? 12 : 40);
    const horizon = until > latest ? latest : until;
    const tickers = [CALENDAR_SYMBOL, ...held];
    const loaded = await Promise.all(
      tickers.map((t) =>
        ensure(t, shiftDays(sim.date, -LOOKBACK_DAYS), horizon).catch(() => undefined),
      ),
    );
    const heldLoaded = loaded.slice(1);
    if (heldLoaded.some((l) => l === undefined)) {
      setBusy(false);
      setNotice({ tone: "error", text: "Could not load prices for a stock you hold. Try again." });
      return;
    }
    const days = new Set<string>();
    for (const l of loaded) l?.bars.forEach((b) => days.add(b.date));
    // Without the index calendar and with nothing held, fall back to weekdays.
    if (days.size === 0) futureWeekdays(sim.date, 23).forEach((d) => days.add(d));
    const dates = datesFor([...days].sort(), sim.date, span, latest);
    if (dates.length === 0) {
      setBusy(false);
      setNotice({ tone: "info", text: "You have reached the latest day with prices." });
      return;
    }
    const map = new Map<string, Map<string, Bar>>();
    held.forEach((t, i) => map.set(t, heldLoaded[i]!.byDate));
    const next = advance(sim, dates, map);
    setLastEvents(next.events.slice(sim.events.length));
    setSim(next);
    setBusy(false);
  }

  function reset() {
    if (
      window.confirm(
        focus
          ? "Start this backtest again from its first day? Its trades will be cleared."
          : "End this simulation and clear the wallet? This cannot be undone.",
      )
    ) {
      setSim(null);
    }
  }

  const eq = equity(sim);
  const prevEq = sim.history.length > 1 ? sim.history[sim.history.length - 2]!.equity : sim.capital;
  const dayChange = eq - prevEq;
  const total = eq - sim.capital;
  const atEnd = sim.date >= latestDay();

  const showChart = selected !== null && selBars.length > 0 && !stale;
  const deck = (
    <section className="sim-deck" aria-label="Simulation controls">
      <div className="sim-day">
        <span className="muted-sm">Simulated day</span>
        <strong data-testid="sim-date">{dayLabel(sim.date)}</strong>
      </div>
      <dl className="sim-figures num">
        <div>
          <dt>Wallet value</dt>
          <dd data-testid="sim-equity">{inr(eq)}</dd>
        </div>
        <div>
          <dt>Today</dt>
          <dd className={dayChange > 0 ? "pos" : dayChange < 0 ? "neg" : ""}>
            {inr(dayChange, true)}
          </dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd className={total > 0 ? "pos" : total < 0 ? "neg" : ""}>
            {inr(total, true)} <span className="muted-sm">{pct((total / sim.capital) * 100)}</span>
          </dd>
        </div>
        <div>
          <dt>Free cash</dt>
          <dd>{inr(available(sim))}</dd>
        </div>
      </dl>
      <div className="sim-go" role="group" aria-label="Go ahead">
        {(["day", "week", "month"] as const).map((span) => (
          <button
            key={span}
            type="button"
            className="btn-secondary sim-go-btn"
            disabled={busy || atEnd}
            onClick={() => void go(span)}
          >
            +1 {span[0]!.toUpperCase() + span.slice(1)}
          </button>
        ))}
      </div>
      <div className="sim-links">
        {!focus && (
          <Link href="/simulator/wallet" className="seg-btn">
            Wallet &amp; calendar
          </Link>
        )}
        <button type="button" className="seg-btn" onClick={reset}>
          <Icon name="restart" size={14} />
          Reset
        </button>
      </div>
    </section>
  );
  const messages = (
    <>
      {busy && (
        <p className="muted-sm" role="status">
          Playing forward…
        </p>
      )}
      {notice && (
        <div
          className={notice.tone === "error" ? "error" : "sim-note"}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.text}
        </div>
      )}
      {lastEvents.length > 0 && (
        <EventList events={lastEvents} onDismiss={() => setLastEvents([])} />
      )}
    </>
  );
  const orderTicket = showChart && (
    <OrderTicket
      sim={sim}
      active={active}
      refPrice={refPrice}
      ticket={ticket}
      qtyText={qtyText}
      setTicket={setTicket}
      pickMode={pickMode}
      setPickMode={(m) => {
        setDrawing(false);
        setPickMode(m);
      }}
      setRMultiple={setRMultiple}
      onSubmit={submitOrder}
      onCancel={() => active && apply(cancelOrder(sim, active.id))}
      onExit={() => active && apply(setExitRequested(sim, active.id, !active.exitRequested))}
    />
  );

  const positions = (
    <Positions sim={sim} onView={focus ? undefined : (t) => select(t, null)} apply={apply} />
  );

  return (
    <>
      {!focus && deck}

      {!focus && messages}

      <div className="sim-workspace">
        <div className="sim-main">
          <section className="card sim-chart-card" ref={chartRef}>
            <div className="card-head sim-toolbar">
              {!focus && (
                <div className="sim-pick">
                  <TickerSearch
                    inputId="sim-ticker"
                    value={search}
                    onChange={setSearch}
                    onSelect={(m) => {
                      setSearch("");
                      select(m.symbol, null);
                    }}
                    placeholder="Search any stock, e.g. Infosys"
                    ariaLabel="Search a stock to trade"
                  />
                </div>
              )}
              {selected && (
                <div className="sim-stock">
                  <h2>{short(selected.ticker)}</h2>
                  {exchangeOf(selected.ticker) && (
                    <span className="tag">{exchangeOf(selected.ticker)}</span>
                  )}
                </div>
              )}
              {showChart && (
                <div className="seg" role="group" aria-label="Candle interval">
                  {INTERVALS.map((i) => (
                    <button
                      key={i.value}
                      type="button"
                      aria-pressed={interval === i.value}
                      onClick={() => setChartInterval(i.value)}
                    >
                      <span className="wide">{i.label}</span>
                      <span className="narrow">{i.short}</span>
                    </button>
                  ))}
                </div>
              )}
              {selected && refPrice !== null && (
                <span className="sim-last muted-sm num">
                  <span className="wide">last close</span>
                  <span className="narrow">Close</span> <b>{inr(refPrice)}</b>
                </span>
              )}
              {showChart && !active && (
                <div className="sim-draw-tools" role="group" aria-label="Profit and loss zones">
                  <button
                    type="button"
                    className="seg-btn"
                    aria-pressed={drawing}
                    onClick={toggleDrawing}
                  >
                    <Icon name="candles" size={14} />
                    <span className="wide">Draw profit &amp; loss</span>
                    <span className="narrow">P&amp;L</span>
                  </button>
                  <button type="button" className="seg-btn" onClick={suggestLevels}>
                    <Icon name="sparkle" size={14} />
                    <span className="wide">Suggest levels</span>
                    <span className="narrow">Levels</span>
                  </button>
                  {hasLevels && (
                    <button
                      type="button"
                      className="seg-btn"
                      onClick={() => setTicket((t) => ({ ...t, stop: "", target: "" }))}
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>
            {!selected && (
              <p className="muted chart-state">
                Scan for a setup, or search a stock, to see its chart as of this day.
              </p>
            )}
            {selected && bars.errors[selected.ticker] && (
              <div className="error" role="alert">
                {bars.errors[selected.ticker]}
              </div>
            )}
            {selected && !selLoaded && !bars.errors[selected.ticker] && (
              <p className="muted chart-state">Loading prices…</p>
            )}
            {selected && selLoaded && stale && (
              <p className="muted chart-state">
                {short(selected.ticker)} was not trading around {sim.date}.
              </p>
            )}
            {showChart && (
              <>
                <SimChart
                  ticker={selected.ticker}
                  bars={selBars}
                  interval={interval}
                  trades={chartTrades}
                  draft={draft}
                  drawing={drawing}
                  onLevels={onLevels}
                  onDrawn={onDrawn}
                  pickMode={pickMode}
                  onPick={onPick}
                />
                {!focus && orderTicket}
              </>
            )}
          </section>
          {focus && positions}
        </div>

        {focus ? (
          <aside className="sim-side" aria-label="Wallet and position">
            {deck}
            {messages}
            {orderTicket && <div className="card">{orderTicket}</div>}
          </aside>
        ) : (
          <ScanPanel date={sim.date} selected={selected?.ticker ?? null} onSelect={select} />
        )}
      </div>

      {!focus && positions}
    </>
  );
}

function OrderTicket({
  sim,
  active,
  refPrice,
  ticket,
  qtyText,
  setTicket,
  pickMode,
  setPickMode,
  setRMultiple,
  onSubmit,
  onCancel,
  onExit,
}: {
  sim: Sim;
  active: Trade | undefined;
  refPrice: number | null;
  ticket: Ticket;
  /** The typed quantity, or the one sized from the stop loss. */
  qtyText: string;
  setTicket: (f: (t: Ticket) => Ticket) => void;
  pickMode: PickMode;
  setPickMode: (m: PickMode) => void;
  setRMultiple: (r: number) => void;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  onExit: () => void;
}) {
  const entry = active?.entryPrice ?? refPrice ?? 0;
  const qty = active ? active.qty : Number(qtyText);
  const stop = Number(ticket.stop);
  const target = Number(ticket.target);
  const risk = qty * (entry - stop);
  const reward = qty * (target - entry);
  const rr = stop > 0 && target > 0 && entry - stop > 0 ? (target - entry) / (entry - stop) : null;
  const set = (field: keyof Ticket) => (e: { target: { value: string } }) =>
    setTicket((t) => ({ ...t, [field]: e.target.value }));
  const pickBtn = (mode: "stop" | "target") => (
    <button
      type="button"
      className="seg-btn pick-btn"
      aria-pressed={pickMode === mode}
      title={`Click the chart to set the ${mode === "stop" ? "stop loss" : "target"}`}
      onClick={() => setPickMode(pickMode === mode ? null : mode)}
    >
      Pick on chart
    </button>
  );

  return (
    <form className="sim-ticket" onSubmit={onSubmit} noValidate aria-label="Order ticket">
      <div className="sim-ticket-head">
        <h3>
          {active
            ? active.status === "pending"
              ? "Pending buy order"
              : "Open position"
            : "Buy at the next open"}
        </h3>
        {active?.status === "open" && (
          <span className="muted-sm">
            {active.qty} shares at {inr(active.entryPrice)} since {active.entryDate}
          </span>
        )}
      </div>
      <div className="form-grid">
        <label className="field span-2">
          <span className="field-label">Quantity</span>
          <span className="field-control">
            <input
              name="qty"
              type="number"
              step="1"
              min="1"
              placeholder="0"
              value={active ? String(active.qty) : qtyText}
              disabled={!!active}
              onChange={set("qty")}
            />
            <span className="suffix">shares</span>
          </span>
          {!active && (
            <span className="field-hint">
              {ticket.qty !== null
                ? `Costs ${inr(qty * entry)}.`
                : qty > 0
                  ? `Sized to risk ${RISK_PCT}% of the wallet; costs ${inr(qty * entry)}.`
                  : `Set a stop loss to size this at ${RISK_PCT}% risk, or type a quantity.`}
            </span>
          )}
        </label>
        <div className="field span-2 field-stack">
          <div className="field-label-row">
            <label className="field-label zone-stop" htmlFor="sim-stop">
              Stop loss
            </label>
            {pickBtn("stop")}
          </div>
          <span className="field-control">
            <input
              id="sim-stop"
              name="stop"
              type="number"
              step="0.05"
              value={ticket.stop}
              onChange={set("stop")}
            />
            <span className="suffix">₹</span>
          </span>
          <span className="field-hint">
            {entry > 0 && stop > 0
              ? `${pct(((stop - entry) / entry) * 100, 1)} · risk ${inr(-risk)}`
              : " "}
          </span>
        </div>
        <div className="field span-2 field-stack">
          <div className="field-label-row">
            <label className="field-label zone-target" htmlFor="sim-target">
              Target
            </label>
            {pickBtn("target")}
          </div>
          <span className="field-control">
            <input
              id="sim-target"
              name="target"
              type="number"
              step="0.05"
              value={ticket.target}
              onChange={set("target")}
            />
            <span className="suffix">₹</span>
          </span>
          <span className="field-hint">
            {entry > 0 && target > 0
              ? `${pct(((target - entry) / entry) * 100, 1)} · reward ${inr(reward, true)}`
              : " "}
          </span>
        </div>
      </div>
      <div className="form-actions sim-ticket-actions">
        <div className="seg" role="group" aria-label="Target as a multiple of risk">
          {[1.5, 2, 3].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRMultiple(r)}
              title={`Target ${r}× the risk`}
            >
              {r}R
            </button>
          ))}
        </div>
        <span className="muted-sm num">
          Reward : risk {rr === null ? "—" : `${num(rr, 2)} : 1`}
        </span>
        <span className="sim-ticket-spacer" />
        {active?.status === "pending" && (
          <button type="button" className="seg-btn" onClick={onCancel}>
            Cancel order
          </button>
        )}
        {active?.status === "open" && (
          <button
            type="button"
            className="seg-btn"
            aria-pressed={active.exitRequested}
            onClick={onExit}
          >
            {active.exitRequested ? "Keep position" : "Sell at next open"}
          </button>
        )}
        <button type="submit" className="btn-primary" disabled={refPrice === null}>
          {active ? "Save levels" : "Place buy order"}
        </button>
      </div>
      {!active && (
        <p className="muted-sm">
          Fills at {sim.date < latestDay() ? "the next trading day's" : "the next"} open plus{" "}
          {sim.costPct}% costs. The stop and target then work on every later day; a gap past either
          fills at the open.
        </p>
      )}
    </form>
  );
}

function ScanPanel({
  date,
  selected,
  onSelect,
}: {
  date: string;
  selected: string | null;
  onSelect: (ticker: string, row: ScanRow) => void;
}) {
  const [mode, setMode] = useState<ScanMode>("ath");
  const [universe, setUniverse] = useState<ScanUniverse>("nifty200");
  const [nearPct, setNearPct] = useState("5");
  const [minVolumeRatio, setMinVolumeRatio] = useState("1.5");
  const [scan, setScan] = useState<BreakoutScan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const abort = useRef<AbortController | null>(null);

  async function run(e?: FormEvent) {
    e?.preventDefault();
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setLoading(true);
    setError(null);
    try {
      setScan(
        await scanBreakouts(
          { mode, universe, asOf: date, lookback: "20", nearPct, minVolumeRatio },
          controller.signal,
        ),
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setScan(null);
      setError(err instanceof ApiError ? err.message : "The scan failed");
    }
    if (!controller.signal.aborted) setLoading(false);
  }
  useEffect(() => () => abort.current?.abort(), []);

  const outdated = scan !== null && scan.as_of !== date;

  return (
    <aside className="card sim-scan" aria-label="Scanner">
      <form onSubmit={run} noValidate>
        <h2>Scan this day</h2>
        <p className="section-note">
          {mode === "ath"
            ? "Stocks closing above their all-time high (since 2000) on heavy volume, or just below it."
            : "Stocks closing above their 20-day high on heavy volume, or just below it."}
        </p>
        <div className="sim-scan-fields">
          <select
            aria-label="Setup"
            value={mode}
            onChange={(e) => isScanMode(e.target.value) && setMode(e.target.value)}
          >
            {Object.entries(SCAN_MODES).map(([k, m]) => (
              <option key={k} value={k}>
                {m.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Stocks"
            value={universe}
            onChange={(e) => isScanUniverse(e.target.value) && setUniverse(e.target.value)}
          >
            {Object.entries(SCAN_UNIVERSES).map(([k, u]) => (
              <option key={k} value={k}>
                {u.name}
              </option>
            ))}
          </select>
          <label className="field-control">
            <input
              aria-label="Near: within percent below the high"
              type="number"
              step="any"
              value={nearPct}
              onChange={(e) => setNearPct(e.target.value)}
            />
            <span className="suffix">% near</span>
          </label>
          <label className="field-control">
            <input
              aria-label="Breakout volume at least times average"
              type="number"
              step="any"
              value={minVolumeRatio}
              onChange={(e) => setMinVolumeRatio(e.target.value)}
            />
            <span className="suffix">× vol</span>
          </label>
        </div>
        <button type="submit" className="btn-primary sim-scan-btn" disabled={loading}>
          {loading ? `Scanning ${SCAN_UNIVERSES[universe].size} stocks…` : `Scan as of ${date}`}
        </button>
        {loading && mode === "ath" && (
          <p className="muted-sm">
            The first all-time-high scan loads every stock&apos;s history since 2000 and can take a
            few minutes.
          </p>
        )}
      </form>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {scan && (
        <div className="sim-scan-results" data-testid="sim-scan-results">
          {outdated && (
            <p className="muted-sm">Results are for {scan.as_of}; scan again for today.</p>
          )}
          <ScanList
            title="Broke out"
            rows={scan.broke_out}
            selected={selected}
            onSelect={onSelect}
          />
          <ScanList
            title={`Within ${scan.near_pct}% of the high`}
            rows={scan.near}
            selected={selected}
            onSelect={onSelect}
          />
        </div>
      )}
    </aside>
  );
}

function ScanList({
  title,
  rows,
  selected,
  onSelect,
}: {
  title: string;
  rows: ScanRow[];
  selected: string | null;
  onSelect: (ticker: string, row: ScanRow) => void;
}) {
  return (
    <section>
      <h3 className="sim-scan-title">
        {title} <span className="muted-sm num">{rows.length}</span>
      </h3>
      {rows.length === 0 ? (
        <p className="muted-sm">None.</p>
      ) : (
        <ul className="sim-scan-list">
          {rows.map((r) => (
            <li key={r.ticker}>
              <button
                type="button"
                aria-pressed={selected === r.ticker}
                onClick={() => onSelect(r.ticker, r)}
              >
                <span className="sim-scan-name">{short(r.ticker)}</span>
                <span className="num">{inr(r.close)}</span>
                <span className={`pill num ${r.distance_pct > 0 ? "pos" : ""}`}>
                  {pct(r.distance_pct, 1)}
                </span>
                <span className="muted-sm num">
                  {r.volume_ratio === null ? "—" : `${num(r.volume_ratio, 1)}×`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const EVENT_TEXT: Record<SimEvent["kind"], string> = {
  filled: "Bought",
  target: "Target hit",
  stop: "Stop loss hit",
  manual: "Sold",
  cancelled: "Order cancelled",
};

function EventList({ events, onDismiss }: { events: SimEvent[]; onDismiss: () => void }) {
  return (
    <section className="card sim-events" aria-label="What happened" data-testid="sim-events">
      <div className="card-head">
        <h2>What happened</h2>
        <button type="button" className="seg-btn" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
      <ul>
        {events.map((e, i) => (
          <li key={i} className={e.pnl === null ? "" : e.pnl >= 0 ? "pos" : "neg"}>
            <span className="muted-sm num">{e.date}</span>
            <strong>{EVENT_TEXT[e.kind]}</strong>
            <span>
              {e.qty} {short(e.ticker)}
              {e.price !== null && <> at {inr(e.price)}</>}
            </span>
            {e.pnl !== null && <b className="num">{inr(e.pnl, true)}</b>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Positions({
  sim,
  onView,
  apply,
}: {
  sim: Sim;
  /** Opens a stock's chart; absent when the page is about one stock. */
  onView?: (ticker: string) => void;
  apply: (r: Result) => boolean;
}) {
  const active = sim.trades.filter((t) => t.status === "pending" || t.status === "open");
  const booked = realized(sim);
  return (
    <section className="card" data-testid="sim-positions">
      <div className="card-head">
        <div>
          <h2>Positions</h2>
          <p className="section-note">
            Booked so far:{" "}
            <b className={booked > 0 ? "pos" : booked < 0 ? "neg" : ""}>{inr(booked, true)}</b>
            {onView && (
              <>
                {" "}
                · <Link href="/simulator/wallet">full history</Link>
              </>
            )}
          </p>
        </div>
        <span className="muted-sm num">{active.length}</span>
      </div>
      {active.length === 0 ? (
        <p className="muted">No open positions or orders.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="left">Stock</th>
                <th className="left">Status</th>
                <th>Qty</th>
                <th>Entry</th>
                <th>Last</th>
                <th>Stop</th>
                <th>Target</th>
                <th>P&amp;L</th>
                <th />
              </tr>
            </thead>
            <tbody className="num">
              {active.map((t) => {
                const pnl = tradePnl(t);
                return (
                  <tr key={t.id}>
                    <td className="left stock-name">{short(t.ticker)}</td>
                    <td className="left muted-cell">
                      {t.status === "pending"
                        ? "Buys at next open"
                        : t.exitRequested
                          ? "Sells at next open"
                          : `Since ${t.entryDate}`}
                    </td>
                    <td>{t.qty}</td>
                    <td>{inr(t.entryPrice ?? t.refPrice)}</td>
                    <td>{inr(t.mark)}</td>
                    <td className="neg">{inr(t.stop)}</td>
                    <td className="pos">{inr(t.target)}</td>
                    <td>
                      <span className={`pill ${pnl === null ? "" : pnl >= 0 ? "pos" : "neg"}`}>
                        {inr(pnl, true)}
                      </span>
                    </td>
                    <td className="sim-row-actions">
                      {onView && (
                        <button type="button" className="seg-btn" onClick={() => onView(t.ticker)}>
                          Chart
                        </button>
                      )}
                      {t.status === "pending" ? (
                        <button
                          type="button"
                          className="seg-btn"
                          onClick={() => apply(cancelOrder(sim, t.id))}
                        >
                          Cancel
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="seg-btn"
                          aria-pressed={t.exitRequested}
                          onClick={() => apply(setExitRequested(sim, t.id, !t.exitRequested))}
                        >
                          {t.exitRequested ? "Keep" : "Sell"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
