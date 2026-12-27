import type { MarketBar } from "./api";

/** The symbol the home screen charts when none is chosen. */
export const HOME_SYMBOL = "^NSEI";

/** Display names for symbols whose Yahoo ticker reads poorly (indices). */
const KNOWN: Record<string, { name: string; short: string }> = {
  "^NSEI": { name: "Nifty 50", short: "NIFTY" },
  "^NSEBANK": { name: "Nifty Bank", short: "BANKNIFTY" },
  "^BSESN": { name: "Sensex", short: "SENSEX" },
  "^GSPC": { name: "S&P 500", short: "SPX" },
  "^NDX": { name: "Nasdaq 100", short: "NDX" },
};

export function knownName(symbol: string): string | undefined {
  return KNOWN[symbol]?.name;
}

/** Short label for chips and avatars: "NIFTY" for ^NSEI, "TCS" for TCS.NS. */
export function shortSymbol(symbol: string): string {
  return KNOWN[symbol]?.short ?? symbol.replace(/^\^/, "").replace(/\..*$/, "");
}

/** Exchange chip for Indian listings: "NSE" for TCS.NS, "BSE" for TCS.BO, else null. */
export function exchangeOf(symbol: string): string | null {
  return symbol.endsWith(".NS") ? "NSE" : symbol.endsWith(".BO") ? "BSE" : null;
}

export type MarketSummary = {
  last: number;
  /** Date of the last bar (YYYY-MM-DD). */
  asOf: string;
  /** Close-to-close change over the range: last close minus the first bar's close. */
  change: number;
  changePct: number;
  high: number;
  low: number;
};

/** Headline numbers for a range of daily bars (ascending); null when there are none. */
export function summarize(bars: MarketBar[]): MarketSummary | null {
  const first = bars[0];
  const last = bars[bars.length - 1];
  if (!first || !last) return null;
  let high = -Infinity;
  let low = Infinity;
  for (const b of bars) {
    high = Math.max(high, b.high);
    low = Math.min(low, b.low);
  }
  const change = last.close - first.close;
  return {
    last: last.close,
    asOf: last.date,
    change,
    changePct: (change / first.close) * 100,
    high,
    low,
  };
}

/** Prices the way Indian and US quotes are usually shown: grouped, two decimals. */
export function formatPrice(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "+1.23%" / "−0.45%" with a true minus sign, as quote screens show it. */
export function formatChangePct(pct: number): string {
  const sign = pct > 0 ? "+" : pct < 0 ? "\u2212" : "";
  return `${sign}${Math.abs(pct).toFixed(2)}%`;
}
