import { useMemo } from "react";

const W = 320;
const H = 168;
const LEFT = 8;
const TOP = 12;
const BOTTOM = 12;
const STEP = 3; // px per illustrative bar
const MAX_LOOKBACK = 40; // the path is short; longer channels would never form

/** A fixed, illustrative price path with trends and pullbacks. */
function samplePrice(i: number): number {
  return (
    100 + 0.12 * i + 9 * Math.sin(i / 16) + 3 * Math.sin(i / 5.2 + 1) + 1.2 * Math.sin(i / 1.9)
  );
}

function clampLookback(v: number, fallback: number): number {
  return Number.isFinite(v) && v >= 2 ? Math.min(MAX_LOOKBACK, Math.round(v)) : fallback;
}

type Pt = [number, number];

const toPath = (pts: (Pt | null)[]) => {
  let d = "";
  let pen = false;
  for (const p of pts) {
    if (!p) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${p[0]},${p[1].toFixed(1)}`;
    pen = true;
  }
  return d;
};

/**
 * Shows how a channel breakout trades on an illustrative price path: buy when the close
 * clears the highest point of the last `entry` bars, sell when it breaks the lowest point
 * of the last `exit` bars.
 */
export function BreakoutPreview({ entry, exit }: { entry: number; exit: number }) {
  const up = clampLookback(entry, 20);
  const down = clampLookback(exit, 10);

  const { price, upper, lower, buys, sells } = useMemo(() => {
    const n = Math.floor((W - LEFT) / STEP) + 1;
    const closes = Array.from({ length: n }, (_, i) => samplePrice(i));
    const lo = Math.min(...closes);
    const hi = Math.max(...closes);
    const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - BOTTOM);
    const x = (i: number) => LEFT + i * STEP;

    const upper: (Pt | null)[] = [];
    const lower: (Pt | null)[] = [];
    const buys: Pt[] = [];
    const sells: Pt[] = [];
    let holding = false;
    for (let i = 0; i < n; i++) {
      // Levels from the bars before i only, as the engine computes them.
      const hiLevel = i >= up ? Math.max(...closes.slice(i - up, i)) : null;
      const loLevel = i >= down ? Math.min(...closes.slice(i - down, i)) : null;
      upper.push(hiLevel === null ? null : [x(i), y(hiLevel)]);
      lower.push(loLevel === null ? null : [x(i), y(loLevel)]);
      const c = closes[i]!;
      if (!holding && hiLevel !== null && c > hiLevel) {
        holding = true;
        buys.push([x(i), y(c)]);
      } else if (holding && loLevel !== null && c < loLevel) {
        holding = false;
        sells.push([x(i), y(c)]);
      }
    }
    const price = toPath(closes.map((c, i): Pt => [x(i), y(c)]));
    return { price, upper: toPath(upper), lower: toPath(lower), buys, sells };
  }, [up, down]);

  return (
    <svg
      className="rsi-preview breakout-preview"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Buy above the ${up}-day high, sell below the ${down}-day low`}
    >
      <path d={upper} className="channel-high" />
      <path d={lower} className="channel-low" />
      <text x={LEFT + 4} y={TOP + 2} className="zone-label">
        {up}-day high
      </text>
      <text x={LEFT + 4} y={H - 3} className="zone-label">
        {down}-day low
      </text>
      <path d={price} className="wave" />
      {buys.map(([cx, cy]) => (
        <circle key={`b${cx}`} cx={cx} cy={cy} r={4} className="dot-buy" />
      ))}
      {sells.map(([cx, cy]) => (
        <circle key={`s${cx}`} cx={cx} cy={cy} r={4} className="dot-sell" />
      ))}
    </svg>
  );
}
