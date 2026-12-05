import { HOME_SYMBOL } from "@/lib/market";
import { MarketHome } from "./MarketHome";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ symbol?: string | string[] }>;
}) {
  const { symbol } = await searchParams;
  const picked = typeof symbol === "string" ? symbol.trim().toUpperCase() : "";
  // key: a new symbol starts with fresh chart state (range, loading).
  const shown = picked || HOME_SYMBOL;
  return <MarketHome key={shown} symbol={shown} />;
}
