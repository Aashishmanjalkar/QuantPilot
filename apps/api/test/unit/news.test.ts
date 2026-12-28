import { afterEach, describe, expect, it, vi } from "vitest";
import { createGoogleNews, MAX_NEWS_ITEMS, parseNewsFeed } from "../../src/news";

const item = (title: string, date: string, source = "Mint", link = "https://news.google.com/a") =>
  `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate>` +
  `<source url="https://example.com">${source}</source></item>`;
const feed = (...items: string[]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>News</title>${items.join("")}</channel></rss>`;

const NINE = "Sun, 27 Dec 2026 09:00:00 GMT";
const TEN = "Sun, 27 Dec 2026 10:00:00 GMT";

describe("parseNewsFeed", () => {
  it("sorts newest first, drops the publisher suffix and decodes entities", () => {
    const items = parseNewsFeed(
      feed(item("Nifty - a look back - Mint", NINE), item("M&amp;M&apos;s rally - Mint", TEN)),
    );
    expect(items).toEqual([
      {
        title: "M&M's rally",
        url: "https://news.google.com/a",
        source: "Mint",
        publishedAt: "2026-12-27T10:00:00.000Z",
      },
      {
        title: "Nifty - a look back",
        url: "https://news.google.com/a",
        source: "Mint",
        publishedAt: "2026-12-27T09:00:00.000Z",
      },
    ]);
  });

  it("skips malformed items, unsafe links and repeated headlines", () => {
    const items = parseNewsFeed(
      feed(
        item("Good - Mint", TEN),
        item("good - Reuters", NINE, "Reuters"),
        item("Bad link - Mint", TEN, "Mint", "javascript:alert(1)"),
        item("Bad date - Mint", "soon"),
        "<item><title>No link</title></item>",
      ),
    );
    expect(items.map((i) => i.title)).toEqual(["Good"]);
  });

  it("caps the list, accepts an empty feed and rejects a page that is not a feed", () => {
    const many = Array.from({ length: 30 }, (_, i) => item(`Story ${i} - Mint`, NINE));
    expect(parseNewsFeed(feed(...many))).toHaveLength(MAX_NEWS_ITEMS);
    expect(parseNewsFeed(feed())).toEqual([]);
    expect(() => parseNewsFeed("<html><body>Consent</body></html>")).toThrow();
  });
});

describe("createGoogleNews", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shares one request, caches it, and serves old headlines when a refresh fails", async () => {
    let time = 0;
    const fetchMock = vi.fn(async () => new Response(feed(item("One - Mint", NINE))));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const news = createGoogleNews("https://feed.test", () => time);

    const [a, b] = await Promise.all([news.latest(), news.latest()]);
    expect(a).toEqual(b);
    time = 299_999;
    await news.latest();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    time = 300_000;
    fetchMock.mockResolvedValueOnce(new Response("", { status: 500 }));
    expect((await news.latest()).map((i) => i.title)).toEqual(["One"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails when there is nothing cached, then recovers on the next call", async () => {
    const fetchMock = vi.fn(async () => new Response(feed(item("One - Mint", NINE))));
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const news = createGoogleNews("https://feed.test");
    await expect(news.latest()).rejects.toThrow("offline");
    expect(await news.latest()).toHaveLength(1);
  });
});
