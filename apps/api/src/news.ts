import { XMLParser } from "fast-xml-parser";
import { z } from "zod";

export interface NewsItem {
  title: string;
  url: string;
  /** Publisher name, e.g. "Mint". */
  source: string;
  /** ISO 8601 timestamp. */
  publishedAt: string;
}

export interface NewsProvider {
  /** Recent stock market headlines, newest first. */
  latest(): Promise<NewsItem[]>;
}

/**
 * Google News search feed: Indian stock market headlines of the last day, in English.
 * Its licence allows personal, non-commercial use only: replace or license this source
 * before any commercial launch.
 */
export const GOOGLE_NEWS_URL =
  "https://news.google.com/rss/search?" +
  new URLSearchParams({
    q: '("stock market" OR nifty OR sensex) when:1d',
    hl: "en-IN",
    gl: "IN",
    ceid: "IN:en",
  }).toString();

export const MAX_NEWS_ITEMS = 10;
const CACHE_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  isArray: (name) => name === "item",
});

// QP-STD-002: the feed is external input. Items are checked one by one, so a single odd
// entry does not hide the rest.
const feedSchema = z.object({
  rss: z.object({ channel: z.object({ item: z.array(z.unknown()).default([]) }) }),
});
const itemSchema = z.object({
  title: z.string().trim().min(1),
  link: z
    .string()
    .url()
    .refine((u) => u.startsWith("https://")),
  source: z.string().trim().min(1),
  pubDate: z.string().refine((s) => !Number.isNaN(Date.parse(s))),
});

/** Parses a Google News RSS document; throws when it is not one. */
export function parseNewsFeed(xml: string): NewsItem[] {
  const feed = feedSchema.parse(parser.parse(xml));
  const items = new Map<string, NewsItem>();
  for (const raw of feed.rss.channel.item) {
    const parsed = itemSchema.safeParse(raw);
    if (!parsed.success) continue;
    const { link, source, pubDate } = parsed.data;
    // Google appends the publisher to every title: "Headline - Mint".
    const suffix = ` - ${source}`;
    const title = parsed.data.title.endsWith(suffix)
      ? parsed.data.title.slice(0, -suffix.length).trim()
      : parsed.data.title;
    const key = title.toLowerCase();
    if (!title || items.has(key)) continue;
    items.set(key, { title, url: link, source, publishedAt: new Date(pubDate).toISOString() });
  }
  return [...items.values()]
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, MAX_NEWS_ITEMS);
}

/**
 * Headlines cached for five minutes. Concurrent callers share one request, and when a
 * refresh fails the previous headlines are served.
 */
export function createGoogleNews(
  url = GOOGLE_NEWS_URL,
  now: () => number = Date.now,
): NewsProvider {
  let cached: { items: NewsItem[]; at: number } | null = null;
  let pending: Promise<NewsItem[]> | null = null;

  async function refresh(): Promise<NewsItem[]> {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`News feed error ${res.status}`);
      const items = parseNewsFeed(await res.text());
      cached = { items, at: now() };
      return items;
    } catch (err) {
      if (!cached) throw err;
      console.error("news refresh failed", err instanceof Error ? err.name : typeof err);
      // Wait a full cache period before asking a failing feed again.
      cached = { ...cached, at: now() };
      return cached.items;
    }
  }

  return {
    async latest() {
      if (cached && now() - cached.at < CACHE_MS) return cached.items;
      pending ??= refresh().finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}
