"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BacktestResult } from "@quantpilot/shared";
import { money } from "@/lib/format";

type Points = BacktestResult["equity_curve"];
type Trades = BacktestResult["trades"];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const AXIS_TICK = { fill: "var(--muted)", fontSize: 12, fontFamily: "var(--font-mono)" };

/**
 * Ticks on the first bar of each calendar period, so labels read as dates people use.
 * Multi-year ranges tick on years; shorter ranges on quarters.
 */
function periodTicks(points: Points): { ticks: string[]; yearly: boolean } {
  const first = points[0]?.date;
  const last = points[points.length - 1]?.date;
  const years = first && last ? Number(last.slice(0, 4)) - Number(first.slice(0, 4)) : 0;
  const yearly = years >= 2;
  const ticks: string[] = [];
  let prev = "";
  for (const { date } of points) {
    const month = Number(date.slice(5, 7)) - 1;
    const key = yearly ? date.slice(0, 4) : `${date.slice(0, 4)}-${Math.floor(month / 3)}`;
    if (prev && key !== prev) ticks.push(date);
    prev = key;
  }
  return { ticks, yearly };
}

function tickLabel(date: string, yearly: boolean): string {
  if (yearly) return date.slice(0, 4);
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
}

export function EquityChart({
  points,
  trades,
  initialCapital,
}: {
  points: Points;
  trades: Trades;
  initialCapital: number;
}) {
  const { ticks, yearly } = periodTicks(points);
  const lastDate = points[points.length - 1]?.date;
  const dates = new Set(points.map((p) => p.date));
  // Shade the periods the strategy held a position; skip any date not on the axis.
  const holds = trades
    .map((t) => ({ from: t.entry_date, to: t.exit_date ?? lastDate }))
    .filter(
      (h): h is { from: string; to: string } => !!h.to && dates.has(h.from) && dates.has(h.to),
    );

  return (
    <div className="chart" data-testid="equity-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          {holds.map((h) => (
            <ReferenceArea
              key={h.from}
              x1={h.from}
              x2={h.to}
              fill="var(--hold-band)"
              fillOpacity={1}
              strokeOpacity={0}
            />
          ))}
          <ReferenceLine y={initialCapital} stroke="var(--border-strong)" strokeDasharray="4 4" />
          <XAxis
            dataKey="date"
            ticks={ticks}
            tickFormatter={(d: string) => tickLabel(d, yearly)}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: "var(--grid)" }}
            tickMargin={10}
          />
          <YAxis
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={64}
            domain={["auto", "auto"]}
            tickFormatter={(v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 0 })}
          />
          <Tooltip
            formatter={(v: number) => money(v)}
            cursor={{ stroke: "var(--muted)", strokeWidth: 1, strokeDasharray: "3 3" }}
            contentStyle={{
              background: "var(--surface)",
              border: "1px solid var(--border-strong)",
              borderRadius: 12,
              boxShadow: "var(--shadow-md)",
              fontSize: 13,
              fontFamily: "var(--font-mono)",
              padding: "8px 12px",
            }}
            labelStyle={{ color: "var(--muted)", marginBottom: 4 }}
            itemStyle={{ color: "var(--text)", padding: 0 }}
          />
          <Line
            type="monotone"
            dataKey="benchmark"
            name="Buy & hold"
            stroke="var(--benchmark)"
            strokeWidth={1.5}
            dot={false}
            activeDot={{ r: 3, strokeWidth: 0, fill: "var(--benchmark)" }}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="equity"
            name="Strategy"
            stroke="var(--strategy)"
            strokeWidth={2.25}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)", fill: "var(--strategy)" }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
