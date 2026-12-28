import Link from "next/link";
import type { StrategyKind } from "@/lib/strategyForm";
import { BreakoutPreview } from "./BreakoutPreview";
import { RsiPreview } from "./RsiPreview";

const CARDS: {
  kind: StrategyKind;
  name: string;
  style: string;
  desc: string;
  preview: React.ReactNode;
}[] = [
  {
    kind: "rsi",
    name: "RSI Strategy",
    style: "Mean reversion",
    desc: "Buy when RSI(14) falls below 30, sell when it rises above 70.",
    preview: <RsiPreview entry={30} exit={70} />,
  },
  {
    kind: "breakout",
    name: "Breakout Strategy",
    style: "Trend following",
    desc: "Buy when the close breaks above the 20-day high, sell when it breaks below the 10-day low.",
    preview: <BreakoutPreview entry={20} exit={10} />,
  },
];

/**
 * One card per strategy form. With a `ticker`, each card opens its form prefilled with
 * it; `label` names the instrument in the call to action.
 */
export function StrategyCards({ ticker, label }: { ticker?: string; label?: string }) {
  return (
    <>
      {CARDS.map((c) => (
        <Link
          key={c.kind}
          href={`/strategies/${c.kind}${ticker ? `?ticker=${encodeURIComponent(ticker)}` : ""}`}
          className="strategy-item"
          data-testid={`strategy-${c.kind}`}
        >
          <div className="strategy-item-head">
            <span className="strategy-name">{c.name}</span>
            <span className="pill">{c.style}</span>
          </div>
          <p className="strategy-desc">
            {c.desc}
            <span className="strategy-note">
              {" "}
              Replayed on daily prices with costs, against buy and hold.
            </span>
          </p>
          <div className="strategy-preview" aria-hidden="true">
            {c.preview}
          </div>
          <span className="strategy-cta">
            {label ? `Backtest on ${label}` : "Backtest"}
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </span>
        </Link>
      ))}
    </>
  );
}
