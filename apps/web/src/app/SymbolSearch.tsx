"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { TickerSearch } from "./TickerSearch";

const symbolHref = (symbol: string) => `/?symbol=${encodeURIComponent(symbol)}`;

/**
 * Top-bar search: picking a match opens its chart on the home screen. Pressing
 * Enter without picking opens the typed ticker as-is.
 */
export function SymbolSearch() {
  const router = useRouter();
  const [value, setValue] = useState("");

  function open(symbol: string) {
    setValue("");
    router.push(symbolHref(symbol));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const typed = value.trim().toUpperCase();
    if (typed) open(typed);
  }

  return (
    <form role="search" className="topbar-search" onSubmit={onSubmit}>
      <svg className="topbar-search-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <TickerSearch
        inputId="symbol-search"
        name="symbol"
        ariaLabel="Search stocks and indices"
        placeholder="Search stocks, e.g. Reliance"
        value={value}
        onChange={setValue}
        onSelect={(m) => open(m.symbol)}
      />
    </form>
  );
}
