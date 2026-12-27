"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Icon } from "./Icon";
import { TickerSearch } from "./TickerSearch";

const symbolHref = (symbol: string) => `/?symbol=${encodeURIComponent(symbol)}`;

/**
 * Top-bar search: picking a match opens its chart on the home screen. Pressing
 * Enter without picking opens the typed ticker as-is. On phones the field is folded
 * behind a search button.
 */
export function SymbolSearch() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [expanded, setExpanded] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  function open(symbol: string) {
    setValue("");
    setExpanded(false);
    router.push(symbolHref(symbol));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const typed = value.trim().toUpperCase();
    if (typed) open(typed);
  }

  function toggle() {
    const next = !expanded;
    setExpanded(next);
    if (next) requestAnimationFrame(() => form.current?.querySelector("input")?.focus());
  }

  return (
    <>
      <button
        type="button"
        className="icon-btn topbar-search-btn"
        aria-label="Search stocks"
        aria-expanded={expanded}
        onClick={toggle}
      >
        <Icon name="search" />
      </button>
      <form
        ref={form}
        role="search"
        className={`topbar-search${expanded ? " expanded" : ""}`}
        onSubmit={onSubmit}
      >
        <Icon name="search" />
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
    </>
  );
}
