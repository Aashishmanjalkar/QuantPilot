"use client";

import { useEffect, useState } from "react";
import { ApiError, getMarketNews, type NewsItem } from "@/lib/api";
import { timeAgo } from "@/lib/format";

type Load =
  | { kind: "loading" }
  | { kind: "done"; items: NewsItem[]; at: number }
  | { kind: "error"; message: string };

/** Latest stock market headlines; each opens the publisher's article in a new tab. */
export function MarketNews() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: "loading" });
    getMarketNews(controller.signal)
      .then((items) => setLoad({ kind: "done", items, at: Date.now() }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const message = err instanceof ApiError ? err.message : "Could not load the news";
        setLoad({ kind: "error", message });
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <section className="card news-card" aria-labelledby="news-title">
      <div className="card-head">
        <h2 id="news-title">Latest market news</h2>
        <span className="muted-sm">From Google News</span>
      </div>
      {load.kind === "loading" ? (
        <p className="news-state" aria-busy="true">
          Loading news…
        </p>
      ) : load.kind === "error" ? (
        <div className="news-state" role="alert">
          <p>{load.message}</p>
          <button type="button" className="seg-btn" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : load.items.length === 0 ? (
        <p className="news-state">No market news in the last day.</p>
      ) : (
        <ul className="news-list" data-testid="market-news">
          {load.items.map((item) => (
            <li key={item.url}>
              <a href={item.url} target="_blank" rel="noopener noreferrer">
                {item.title}
              </a>
              <span className="muted-sm">
                {item.source} ·{" "}
                <time dateTime={item.publishedAt}>{timeAgo(item.publishedAt, load.at)}</time>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
