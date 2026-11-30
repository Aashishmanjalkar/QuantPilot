import { useMemo } from "react";

const W = 320;
const H = 168;
const LEFT = 24;
const TOP = 8;
const BOTTOM = 16;

const y = (rsi: number) => TOP + ((100 - rsi) / 100) * (H - TOP - BOTTOM);

/** A fixed, illustrative oscillation in 0–100, used only to show how the rule trades. */
function sampleRsi(x: number): number {
  return 50 + 28 * Math.sin(x / 30) + 14 * Math.sin(x / 11 + 0.8) + 6 * Math.sin(x / 5.3);
}

function clamp(v: number, fallback: number): number {
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback;
}

/** Shows the buy and sell zones for the chosen levels on an illustrative RSI path. */
export function RsiPreview({ entry, exit }: { entry: number; exit: number }) {
  const lo = clamp(entry, 30);
  const hi = clamp(exit, 70);

  const { path, buys, sells } = useMemo(() => {
    const pts: [number, number][] = [];
    const buys: [number, number][] = [];
    const sells: [number, number][] = [];
    let holding = false;
    for (let x = LEFT; x <= W; x += 2) {
      const r = sampleRsi(x);
      pts.push([x, y(r)]);
      if (!holding && r < lo) {
        holding = true;
        buys.push([x, y(r)]);
      } else if (holding && r > hi) {
        holding = false;
        sells.push([x, y(r)]);
      }
    }
    const path = pts.map(([px, py], i) => `${i ? "L" : "M"}${px},${py.toFixed(1)}`).join("");
    return { path, buys, sells };
  }, [lo, hi]);

  return (
    <svg
      className="rsi-preview"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Buy zone below ${lo}, sell zone above ${hi}`}
    >
      <rect x={LEFT} y={y(100)} width={W - LEFT} height={y(hi) - y(100)} className="zone-sell" />
      <rect x={LEFT} y={y(lo)} width={W - LEFT} height={y(0) - y(lo)} className="zone-buy" />
      <line x1={LEFT} x2={W} y1={y(hi)} y2={y(hi)} className="level" />
      <line x1={LEFT} x2={W} y1={y(lo)} y2={y(lo)} className="level" />
      <text x={LEFT - 6} y={y(hi) + 3} className="axis" textAnchor="end">
        {hi}
      </text>
      <text x={LEFT - 6} y={y(lo) + 3} className="axis" textAnchor="end">
        {lo}
      </text>
      <text x={W - 6} y={y(100) + 12} className="zone-label" textAnchor="end">
        Sell zone
      </text>
      <text x={W - 6} y={y(0) - 5} className="zone-label" textAnchor="end">
        Buy zone
      </text>
      <path d={path} className="wave" />
      {buys.map(([cx, cy]) => (
        <circle key={`b${cx}`} cx={cx} cy={cy} r={4} className="dot-buy" />
      ))}
      {sells.map(([cx, cy]) => (
        <circle key={`s${cx}`} cx={cx} cy={cy} r={4} className="dot-sell" />
      ))}
    </svg>
  );
}
