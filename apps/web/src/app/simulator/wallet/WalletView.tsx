"use client";

import {
  AreaSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type Time,
} from "lightweight-charts";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { dayLabel, inr, pct } from "@/lib/format";
import {
  available,
  dailyPnl,
  equity,
  maxDrawdownPct,
  monthGrid,
  realized,
  tradePnl,
  type DayPoint,
  type Sim,
  type Trade,
} from "@/lib/simulator";
import { useSim } from "../useSim";

const short = (ticker: string) => ticker.replace(/\.NS$/, "");
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const REASON: Record<string, string> = { target: "Target", stop: "Stop loss", manual: "Sold" };

export function WalletView() {
  const [sim] = useSim();
  if (sim === undefined) return <p className="muted">Loading your wallet…</p>;
  if (sim === null) {
    return (
      <div className="card">
        <p className="muted">
          No simulation yet. <Link href="/simulator">Start one</Link> to get a virtual wallet.
        </p>
      </div>
    );
  }
  return <Wallet sim={sim} />;
}

function Wallet({ sim }: { sim: Sim }) {
  const eq = equity(sim);
  const booked = realized(sim);
  const open = sim.trades.filter((t) => t.status === "open");
  const unbooked = open.reduce((s, t) => s + (tradePnl(t) ?? 0), 0);
  const closed = sim.trades.filter((t) => t.status === "closed");
  const pnls = closed.map((t) => tradePnl(t) ?? 0);
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p <= 0);
  const fees = sim.trades.reduce((s, t) => s + t.entryFee + t.exitFee, 0);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const total = eq - sim.capital;
  const tone = (v: number) => (v > 0 ? "pos" : v < 0 ? "neg" : "");

  return (
    <>
      <p className="muted" data-testid="wallet-summary">
        From {dayLabel(sim.startDate)} to {dayLabel(sim.date)} · {sim.history.length - 1} trading
        days played · <Link href="/simulator">back to the simulator</Link>
      </p>
      <section className="card">
        <dl className="stats wallet-stats num">
          <Stat label="Starting capital" value={inr(sim.capital)} />
          <Stat label="Wallet value" value={inr(eq)} />
          <Stat
            label="Total return"
            value={`${inr(total, true)}`}
            sub={pct((total / sim.capital) * 100)}
            tone={tone(total)}
          />
          <Stat label="Booked P&L" value={inr(booked, true)} tone={tone(booked)} />
          <Stat label="Open P&L" value={inr(unbooked, true)} tone={tone(unbooked)} />
          <Stat label="Free cash" value={inr(available(sim))} />
          <Stat
            label="Closed trades"
            value={String(closed.length)}
            sub={closed.length ? `${wins.length} won · ${losses.length} lost` : undefined}
          />
          <Stat
            label="Win rate"
            value={
              closed.length ? pct((wins.length / closed.length) * 100, 0).replace("+", "") : "—"
            }
          />
          <Stat label="Average win" value={inr(avg(wins), true)} tone="pos" />
          <Stat
            label="Average loss"
            value={inr(avg(losses), true)}
            tone={losses.length ? "neg" : ""}
          />
          <Stat label="Max drawdown" value={pct(maxDrawdownPct(sim.history), 1)} />
          <Stat label="Costs paid" value={inr(fees)} />
        </dl>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Wallet value</h2>
            <p className="section-note">Cash plus open positions at each day&apos;s close.</p>
          </div>
        </div>
        {sim.history.length < 2 ? (
          <p className="muted">Go ahead at least one day to see the curve.</p>
        ) : (
          <EquityCurve history={sim.history} capital={sim.capital} />
        )}
      </section>

      <PnlCalendar sim={sim} />
      <TradeHistory trades={sim.trades} />
    </>
  );
}

function Stat({
  label,
  value,
  sub,
  tone = "",
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd className={tone}>
        {value}
        {sub && <span className="stat-sub muted-sm">{sub}</span>}
      </dd>
    </div>
  );
}

function EquityCurve({ history, capital }: { history: DayPoint[]; capital: number }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const c = createChart(node, {
      autoSize: true,
      crosshair: { mode: CrosshairMode.Magnet },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      localization: { priceFormatter: (v: number) => inr(v) },
    });
    const s = c.addSeries(AreaSeries, { lineWidth: 2, priceLineVisible: false });
    const style = () => {
      const css = getComputedStyle(document.documentElement);
      const v = (n: string) => css.getPropertyValue(n).trim();
      const last = history[history.length - 1]!.equity;
      c.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: v("--axis"),
          fontFamily: getComputedStyle(node).fontFamily,
          fontSize: 11,
          attributionLogo: false,
        },
        grid: { vertLines: { visible: false }, horzLines: { color: v("--grid") } },
      });
      const up = last >= capital;
      s.applyOptions({
        lineColor: v(up ? "--candle-up" : "--candle-down"),
        topColor: v(up ? "--area-up-top" : "--area-down-top"),
        bottomColor: v("--area-bottom"),
      });
    };
    style();
    s.setData(history.map((p) => ({ time: p.date as Time, value: p.equity })));
    s.createPriceLine({
      price: capital,
      color: getComputedStyle(document.documentElement).getPropertyValue("--muted").trim(),
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
      title: "Start",
    });
    c.timeScale().fitContent();
    const observer = new MutationObserver(style);
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => {
      observer.disconnect();
      c.remove();
    };
  }, [history, capital]);
  return <div ref={el} className="price-canvas" data-testid="wallet-equity" />;
}

/** Compact signed amount for a calendar cell: +850, −1.2k, +2.4L. */
function compact(v: number): string {
  const a = Math.abs(v);
  const text =
    a >= 1e5 ? `${(a / 1e5).toFixed(1)}L` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}k` : a.toFixed(0);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${text}`;
}

function PnlCalendar({ sim }: { sim: Sim }) {
  const days = useMemo(() => dailyPnl(sim), [sim]);
  const [hover, setHover] = useState<string | null>(null);
  const scale = useMemo(
    () => Math.max(1, ...[...days.values()].map((d) => Math.abs(d.change))),
    [days],
  );
  const months = useMemo(() => {
    const out: { year: number; month: number }[] = [];
    const [sy, sm] = sim.startDate.split("-").map(Number) as [number, number];
    const [ey, em] = sim.date.split("-").map(Number) as [number, number];
    // Start month to the current month, in reading order.
    let [y, m] = [sy, sm - 1];
    while (y < ey || (y === ey && m <= em - 1)) {
      out.push({ year: y, month: m });
      m += 1;
      if (m > 11) [y, m] = [y + 1, 0];
    }
    return out;
  }, [sim.startDate, sim.date]);

  const hovered = hover ? days.get(hover) : undefined;
  const level = (change: number) => {
    const r = Math.abs(change) / scale;
    return r > 0.66 ? 4 : r > 0.33 ? 3 : r > 0.1 ? 2 : 1;
  };

  return (
    <section className="card" data-testid="wallet-calendar">
      <div className="card-head">
        <div>
          <h2>Daily P&amp;L calendar</h2>
          <p className="section-note">
            Each trading day colored by how much the wallet gained (green) or lost (red), darker for
            bigger moves. A ring marks days a trade was booked.
          </p>
        </div>
        <div className="cal-legend muted-sm" aria-hidden="true">
          Loss
          {[4, 3, 2, 1].map((l) => (
            <span key={`n${l}`} className={`cal-swatch neg l${l}`} />
          ))}
          <span className="cal-swatch flat" />
          {[1, 2, 3, 4].map((l) => (
            <span key={`p${l}`} className={`cal-swatch pos l${l}`} />
          ))}
          Gain
        </div>
      </div>
      <p className="cal-readout num" aria-live="polite">
        {hover && hovered ? (
          <>
            <b>{dayLabel(hover)}</b> · day {inr(hovered.change, true)}
            {hovered.booked !== 0 && <> · booked {inr(hovered.booked, true)}</>} · wallet{" "}
            {inr(hovered.equity)}
          </>
        ) : (
          <span className="muted">Hover or focus a day for details.</span>
        )}
      </p>
      {sim.history.length < 2 ? (
        <p className="muted">Go ahead at least one day to fill the calendar.</p>
      ) : (
        <div className="cal-months">
          {months.map(({ year, month }) => {
            const weeks = monthGrid(year, month);
            const monthTotal = weeks
              .flat()
              .reduce((s, d) => s + (d ? (days.get(d)?.change ?? 0) : 0), 0);
            const name = new Date(Date.UTC(year, month, 1)).toLocaleDateString("en-GB", {
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            });
            return (
              <div key={`${year}-${month}`} className="cal-month">
                <div className="cal-month-head">
                  <span>{name}</span>
                  <span
                    className={`num ${monthTotal > 0 ? "pos" : monthTotal < 0 ? "neg" : "muted"}`}
                  >
                    {inr(monthTotal, true)}
                  </span>
                </div>
                <div className="cal-grid" role="grid" aria-label={name}>
                  {WEEKDAYS.map((w) => (
                    <span key={w} className="cal-wd" role="columnheader">
                      {w[0]}
                    </span>
                  ))}
                  {weeks.flat().map((d, i) => {
                    if (!d) return <span key={i} className="cal-cell empty" />;
                    const info = days.get(d);
                    const dayNum = Number(d.slice(8));
                    if (!info) {
                      return (
                        <span key={d} className="cal-cell off">
                          <span className="cal-day">{dayNum}</span>
                        </span>
                      );
                    }
                    const cls =
                      info.change > 0.005
                        ? `pos l${level(info.change)}`
                        : info.change < -0.005
                          ? `neg l${level(info.change)}`
                          : "flat";
                    return (
                      <button
                        key={d}
                        type="button"
                        role="gridcell"
                        className={`cal-cell ${cls}${info.booked !== 0 ? " booked" : ""}`}
                        aria-label={`${dayLabel(d)}: ${inr(info.change, true)}${info.booked ? `, booked ${inr(info.booked, true)}` : ""}`}
                        onMouseEnter={() => setHover(d)}
                        onFocus={() => setHover(d)}
                        onMouseLeave={() => setHover(null)}
                      >
                        <span className="cal-day">{dayNum}</span>
                        <span className="cal-amt num">
                          {Math.abs(info.change) < 0.5 ? "" : compact(info.change)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function TradeHistory({ trades }: { trades: Trade[] }) {
  const rows = [...trades].reverse();
  return (
    <section className="card" data-testid="wallet-trades">
      <div className="card-head">
        <div>
          <h2>Trades</h2>
          <p className="section-note">
            Every order, newest first. P&amp;L is after costs on both sides.
          </p>
        </div>
        <span className="muted-sm num">{trades.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="muted">No trades yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="left">Stock</th>
                <th className="left">Bought</th>
                <th>Qty</th>
                <th>Entry</th>
                <th>Stop</th>
                <th>Target</th>
                <th className="left">Closed</th>
                <th>Exit</th>
                <th className="left">Result</th>
                <th>P&amp;L</th>
                <th>Return</th>
              </tr>
            </thead>
            <tbody className="num">
              {rows.map((t) => {
                const pnl = tradePnl(t);
                const cost = t.entryPrice !== null ? t.qty * t.entryPrice + t.entryFee : null;
                const status =
                  t.status === "closed"
                    ? REASON[t.exitReason ?? "manual"]
                    : t.status === "open"
                      ? "Open"
                      : t.status === "pending"
                        ? "Pending"
                        : (t.note ?? "Cancelled");
                return (
                  <tr key={t.id}>
                    <td className="left stock-name">{short(t.ticker)}</td>
                    <td className="left muted-cell">{t.entryDate ?? `ordered ${t.orderDate}`}</td>
                    <td>{t.qty}</td>
                    <td>{inr(t.entryPrice)}</td>
                    <td>{inr(t.stop)}</td>
                    <td>{inr(t.target)}</td>
                    <td className="left muted-cell">{t.exitDate ?? "—"}</td>
                    <td>{inr(t.exitPrice)}</td>
                    <td className="left">
                      <span
                        className={`pill ${t.exitReason === "target" ? "pos" : t.exitReason === "stop" ? "neg" : ""}`}
                      >
                        {status}
                      </span>
                    </td>
                    <td className={pnl === null ? "" : pnl >= 0 ? "pos" : "neg"}>
                      {inr(pnl, true)}
                    </td>
                    <td>{pnl !== null && cost ? pct((pnl / cost) * 100, 1) : "—"}</td>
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
