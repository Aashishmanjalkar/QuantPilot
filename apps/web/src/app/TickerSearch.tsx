"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { searchSymbols, type SymbolMatch } from "@/lib/api";

const DEBOUNCE_MS = 250;

type SearchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; results: SymbolMatch[] }
  | { kind: "error" };

interface Props {
  inputId: string;
  value: string;
  onChange: (ticker: string) => void;
  onSelect: (match: SymbolMatch) => void;
  /** Form field name; defaults to "ticker". */
  name?: string;
  placeholder?: string;
  /** Accessible name when no visible <label> points at the input. */
  ariaLabel?: string;
}

/**
 * Ticker input with company-name search (ARIA combobox). Typing "tata" lists the
 * matching listed instruments; picking one fills in its exact Yahoo ticker. A ticker
 * typed by hand is still accepted as-is.
 */
export function TickerSearch({
  inputId,
  value,
  onChange,
  onSelect,
  name = "ticker",
  placeholder = "Search a company or ticker, e.g. Tata",
  ariaLabel,
}: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [search, setSearch] = useState<SearchState>({ kind: "idle" });
  // Set when a value came from picking a result, so it doesn't trigger a new search.
  const picked = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const query = value.trim();

  useEffect(() => {
    if (picked.current) {
      picked.current = false;
      return;
    }
    if (!query) {
      setSearch({ kind: "idle" });
      return;
    }
    const controller = new AbortController();
    setSearch({ kind: "loading" });
    const timer = setTimeout(() => {
      searchSymbols(query, controller.signal)
        .then((results) => {
          setSearch({ kind: "done", results });
          setActive(results.length > 0 ? 0 : -1);
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearch({ kind: "error" });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const results = search.kind === "done" ? search.results : [];
  const showList = open && search.kind !== "idle";

  function pick(match: SymbolMatch) {
    picked.current = match.symbol !== query;
    onChange(match.symbol);
    onSelect(match);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (results.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + results.length) % results.length);
    } else if (e.key === "Enter" && showList && active >= 0 && results[active]) {
      e.preventDefault();
      pick(results[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div className="combo" ref={boxRef}>
      <span className="field-control">
        <input
          id={inputId}
          name={name}
          type="text"
          aria-label={ariaLabel}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="mono-input"
        />
        {search.kind === "loading" && open && <span className="combo-spinner" aria-hidden />}
      </span>
      {showList && (
        <ul className="combo-list" id={listId} role="listbox" aria-label="Matching tickers">
          {search.kind === "loading" && results.length === 0 && (
            <li className="combo-note">Searching…</li>
          )}
          {search.kind === "error" && (
            <li className="combo-note">
              Search is unavailable. You can still type an exact ticker.
            </li>
          )}
          {search.kind === "done" && results.length === 0 && (
            <li className="combo-note">
              No matches for “{query}”. Try a company name, or type an exact ticker.
            </li>
          )}
          {results.map((m, i) => (
            <li
              key={m.symbol}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className="combo-option"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => pick(m)}
              onPointerEnter={() => setActive(i)}
            >
              <span className="combo-symbol num">{m.symbol}</span>
              <span className="combo-name">{m.name}</span>
              <span className="combo-exchange">{m.exchange}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
