import { expect, test } from "@playwright/test";

const API_URL = process.env.E2E_API_URL ?? "http://localhost:4000";

async function fillStrategy(
  page: import("@playwright/test").Page,
  overrides: Record<string, string> = {},
) {
  const values: Record<string, string> = {
    ticker: "DEMO",
    startDate: "2022-01-01",
    endDate: "2023-12-31",
    entryBelow: "35",
    exitAbove: "60",
    ...overrides,
  };
  for (const [name, value] of Object.entries(values)) {
    await page.locator(`input[name="${name}"]`).fill(value);
  }
}

test("QP-E2E-001 submit an RSI strategy and see results", async ({ page, request }) => {
  await page.goto("/strategies/rsi");
  await expect(page.getByTestId("disclaimer")).toContainText("not investment advice");
  await fillStrategy(page);
  await page.getByRole("button", { name: "Run backtest" }).click();

  await expect(page).toHaveURL(/\/backtests\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("run-status")).toHaveText("Results", { timeout: 30_000 });

  const metrics = page.getByTestId("metrics");
  await expect(metrics).toContainText("Total return");
  await expect(metrics).toContainText("Buy & hold");
  await expect(page.getByTestId("equity-chart").locator("svg path.recharts-curve")).toHaveCount(2);
  // The price chart lays out its canvas in a <table> too; target the trades table.
  await expect(page.getByRole("table").filter({ hasText: "Entry price" })).toBeVisible();
  await expect(page.getByTestId("disclaimer")).toBeVisible();

  // Side effect: the run is persisted as completed with a result.
  const id = page.url().split("/").pop();
  const res = await request.get(`${API_URL}/api/backtests/${id}`);
  expect(res.ok()).toBe(true);
  const run = await res.json();
  expect(run.status).toBe("completed");
  expect(run.result.ticker).toBe("DEMO");
  expect(run.result.equity_curve.length).toBe(run.result.bars);
});

test("QP-E2E-002 an invalid strategy shows field errors and stays on the form", async ({
  page,
}) => {
  await page.goto("/strategies/rsi");
  await fillStrategy(page, { endDate: "2021-01-01" });
  await page.getByRole("button", { name: "Run backtest" }).click();
  const alert = page.locator(".error[role=alert]");
  await expect(alert).toContainText("end_date must be after start_date");
  await expect(page).toHaveURL(/\/strategies\/rsi$/);
});

test("QP-E2E-003 an unknown ticker shows a failed run with the reason", async ({ page }) => {
  await page.goto("/strategies/rsi");
  await fillStrategy(page, { ticker: "NOSUCH" });
  await page.getByRole("button", { name: "Run backtest" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Failed", { timeout: 30_000 });
  await expect(page.locator(".error[role=alert]")).toContainText("no price data for NOSUCH");
});

test("QP-E2E-004 home shows the market chart and opens the RSI strategy for it", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Market summary" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Nifty 50" })).toBeVisible();
  await expect(page.getByRole("search")).toBeVisible();

  // The fixture stack has no index data, so only the strategy hand-off is asserted
  // here; the chart's data path is covered by quant and API tests.
  await page.getByTestId("strategy-rsi").click();
  await expect(page).toHaveURL(/\/strategies\/rsi\?ticker=%5ENSEI$/);
  await expect(page.locator('input[name="ticker"]')).toHaveValue("^NSEI");
});

test("QP-E2E-005 searching a ticker opens its chart", async ({ page }) => {
  await page.goto("/");
  const search = page.getByRole("combobox", { name: "Search stocks and indices" });
  await search.fill("DEMO");
  await page.getByRole("option", { name: /DEMO/ }).click();
  await expect(page).toHaveURL(/\/\?symbol=DEMO$/);
  await expect(page.getByRole("heading", { name: /DEMO/ })).toBeVisible();
});

test("QP-E2E-006 home opens the breakout strategy; a breakout run shows results", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await page.getByTestId("strategy-breakout").click();
  await expect(page).toHaveURL(/\/strategies\/breakout\?ticker=%5ENSEI$/);
  await expect(page.getByRole("heading", { name: "Backtest a breakout strategy" })).toBeVisible();

  for (const [name, value] of Object.entries({
    ticker: "DEMO",
    startDate: "2022-01-01",
    endDate: "2023-12-31",
    entryLookback: "20",
    exitLookback: "10",
  })) {
    await page.locator(`input[name="${name}"]`).fill(value);
  }
  await page.getByRole("button", { name: "Run backtest" }).click();

  await expect(page).toHaveURL(/\/backtests\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("run-status")).toHaveText("Results", { timeout: 30_000 });
  await expect(page.getByText("buy close > 20-day high, sell close < 10-day low")).toBeVisible();
  await expect(page.getByTestId("candle-chart")).toBeVisible();

  const id = page.url().split("/").pop();
  const run = await (await request.get(`${API_URL}/api/backtests/${id}`)).json();
  expect(run.status).toBe("completed");
  expect(run.strategy.entry).toEqual({ indicator: "breakout", lookback: 20, direction: "up" });
  expect(run.result.rsi).toEqual([]);
  expect(run.result.breakout_levels.map((s: { lookback: number }) => s.lookback)).toEqual([20, 10]);
});

test("QP-E2E-007 the Strategies nav link lists every strategy", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Strategies" })
    .click();
  await expect(page).toHaveURL(/\/strategies$/);
  await expect(page.getByTestId("strategy-rsi")).toBeVisible();
  await page.getByTestId("strategy-breakout").click();
  await expect(page).toHaveURL(/\/strategies\/breakout$/);
  await expect(page.locator('input[name="entryLookback"]')).toHaveValue("20");
});

test("QP-REG-001 leaving a results page does not crash the app", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const kind of ["rsi", "breakout"]) {
    await page.goto(`/strategies/${kind}`);
    await page.locator('input[name="ticker"]').fill("DEMO");
    await page.locator('input[name="startDate"]').fill("2022-01-01");
    await page.locator('input[name="endDate"]').fill("2023-12-31");
    await page.getByRole("button", { name: "Run backtest" }).click();
    await expect(page.getByTestId("run-status")).toHaveText("Results", { timeout: 30_000 });
    await expect(page.getByTestId("candle-chart")).toBeVisible();

    // Client-side navigation unmounts the chart (the crash happened in its cleanup).
    await page.getByRole("link", { name: "New backtest" }).click();
    await expect(page.getByRole("button", { name: "Run backtest" })).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("run-status")).toHaveText("Results", { timeout: 30_000 });
    await page.getByRole("link", { name: "QuantPilot" }).click();
    await expect(page.getByRole("heading", { name: "Market summary" })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("QP-E2E-008 commission and slippage explain themselves", async ({ page }) => {
  await page.goto("/strategies/breakout");
  await page.getByRole("button", { name: "What is Commission?" }).click();
  await expect(page.getByRole("tooltip")).toContainText("broker");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.getByRole("button", { name: "What is Slippage?" }).hover();
  await expect(page.getByRole("tooltip")).toContainText("100.05");
  // The labelled inputs still work.
  await page.getByLabel("Commission", { exact: true }).fill("7");
  await expect(page.locator('input[name="commissionBps"]')).toHaveValue("7");
});

test("QP-E2E-009 a stop loss is applied and shown on the run", async ({ page, request }) => {
  await page.goto("/strategies/breakout");
  for (const [name, value] of Object.entries({
    ticker: "DEMO",
    startDate: "2022-01-01",
    endDate: "2023-12-31",
    stopLossPct: "2",
  })) {
    await page.locator(`input[name="${name}"]`).fill(value);
  }
  await page.getByRole("button", { name: "Run backtest" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Results", { timeout: 30_000 });
  await expect(page.getByText(/stop loss 2% below buy/)).toBeVisible();

  const id = page.url().split("/").pop();
  const run = await (await request.get(`${API_URL}/api/backtests/${id}`)).json();
  expect(run.strategy.stop_loss).toEqual({ kind: "percent_below_entry", pct: 2 });
  expect(run.result.assumptions.stop_loss_pct).toBe(2);
  const stopped = run.result.trades.filter(
    (t: { exit_reason: string | null }) => t.exit_reason === "stop_loss",
  );
  // The fixture swings more than 2% after some breakouts, so at least one stop triggers.
  expect(stopped.length).toBeGreaterThan(0);
  await expect(page.locator(".stop-pill").first()).toBeVisible();
});

test("QP-E2E-010 simulator: buy fills at the next open, the stop books a loss, the wallet shows it", async ({
  page,
}) => {
  // Fixture DEMO bars (hand-read from services/quant/fixtures/bars/DEMO.csv):
  // 2022-06-02 open 107.9274; 2022-06-03 open 105.8113, low 105.7057.
  await page.goto("/simulator");
  await page.evaluate(() => localStorage.removeItem("qp-sim-v1"));
  await page.reload();
  await page.locator('input[name="startDate"]').fill("2022-06-01");
  await page.getByRole("button", { name: "Start simulation" }).click();
  await expect(page.getByTestId("sim-date")).toHaveText("Wed, 1 Jun 2022");

  const search = page.getByRole("combobox", { name: "Search a stock to trade" });
  await search.fill("DEMO");
  await page.getByRole("option", { name: /DEMO/ }).click();
  await expect(page.getByTestId("sim-chart")).toBeVisible();
  // A stop above the day's close (105.4278) is refused.
  await page.locator("#sim-stop").fill("105.8");
  await page.getByRole("button", { name: "Place buy order" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Stop loss must be below the current price" }),
  ).toBeVisible();

  await page.locator("#sim-stop").fill("101");
  await page.locator("#sim-target").fill("120");
  await page.getByRole("button", { name: "Place buy order" }).click();
  await expect(page.getByTestId("sim-positions")).toContainText("Buys at next open");

  await page.getByRole("button", { name: "+1 Day" }).click();
  await expect(page.getByTestId("sim-date")).toHaveText("Thu, 2 Jun 2022");
  await expect(page.getByTestId("sim-events")).toContainText("Bought");
  await expect(page.getByTestId("sim-events")).toContainText("₹107.93");

  // Trail the stop up under the fill; 2022-06-03's low reaches it without a gap.
  await page.locator("#sim-stop").fill("105.8");
  await page.getByRole("button", { name: "Save levels" }).click();
  await expect(page.getByTestId("sim-positions")).toContainText("₹105.80");

  await page.getByRole("button", { name: "+1 Day" }).click();
  await expect(page.getByTestId("sim-date")).toHaveText("Fri, 3 Jun 2022");
  await expect(page.getByTestId("sim-events")).toContainText("Stop loss hit");
  await expect(page.getByTestId("sim-events")).toContainText("₹105.80");

  // The state survives a reload (browser storage) and the wallet lists the trade.
  await page.goto("/simulator/wallet");
  await expect(page.getByTestId("wallet-trades")).toContainText("Stop loss");
  await expect(page.getByTestId("wallet-trades")).toContainText("₹107.93");
  await expect(page.getByTestId("wallet-calendar").locator(".cal-cell.booked")).toHaveCount(1);
});

test("QP-E2E-011 simulator: the user draws the stop and target on the chart, then drags one", async ({
  page,
}) => {
  await page.goto("/simulator");
  await page.evaluate(() => localStorage.removeItem("qp-sim-v1"));
  await page.reload();
  await page.locator('input[name="startDate"]').fill("2022-06-01");
  await page.getByRole("button", { name: "Start simulation" }).click();
  await page.getByRole("combobox", { name: "Search a stock to trade" }).fill("DEMO");
  await page.getByRole("option", { name: /DEMO/ }).click();
  const canvas = page.getByTestId("sim-chart").locator(".candle-canvas");
  await expect(canvas).toBeVisible();

  // Nothing is added until the user asks for it.
  const stop = page.locator("#sim-stop");
  const target = page.locator("#sim-target");
  await expect(stop).toHaveValue("");
  await expect(target).toHaveValue("");

  // While drawing, the scale leaves 25% free on both sides of the 105.4278 close, so
  // these heights straddle it.
  await page.getByRole("button", { name: "Draw profit & loss" }).click();
  await expect(page.getByText("Drag from your stop loss up to your target")).toBeVisible();
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(700); // the smooth scroll to the chart
  const box = (await canvas.boundingBox())!;
  const x = box.x + box.width * 0.5;
  await page.mouse.move(x, box.y + box.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(x + 20, box.y + box.height * 0.12, { steps: 8 });
  await page.mouse.up();
  await expect(stop).not.toHaveValue("");
  await expect(target).not.toHaveValue("");
  const drawnStop = Number(await stop.inputValue());
  const drawnTarget = Number(await target.inputValue());
  expect(drawnStop).toBeLessThan(105.4278);
  expect(drawnTarget).toBeGreaterThan(105.4278);
  await expect(page.locator('input[name="qty"]')).not.toHaveValue("");
  await expect(page.getByText("Drag from your stop loss up to your target")).toBeHidden();

  // Find the target line by its resize cursor, and drag it down a little.
  await page.waitForTimeout(200);
  const lineX = box.x + box.width * 0.87; // inside the zone drawn past the last candle
  let lineY: number | null = null;
  for (let y = box.y + 2; y < box.y + box.height * 0.5; y += 3) {
    await page.mouse.move(lineX, y);
    if ((await canvas.evaluate((el) => (el as HTMLElement).style.cursor)) === "ns-resize") {
      lineY = y;
      break;
    }
  }
  expect(lineY).not.toBeNull();
  await page.mouse.down();
  await page.mouse.move(lineX, lineY! + 25, { steps: 5 });
  await page.mouse.up();
  expect(Number(await target.inputValue())).toBeLessThan(drawnTarget);
  await expect(stop).toHaveValue(String(drawnStop));

  await page.getByRole("button", { name: "Place buy order" }).click();
  await expect(page.getByTestId("sim-positions")).toContainText("Buys at next open");
});

test("QP-E2E-012 scanner backtest: chart first, wallet and ticket beside it, daily/weekly/monthly", async ({
  page,
}) => {
  // The fixture stack has no Nifty stocks, so the scanner's Backtest link is opened directly.
  await page.goto("/scanner/backtest?ticker=DEMO&date=2022-06-01&universe=nifty500&lookback=20");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const chart = page.getByTestId("sim-chart");
  await expect(chart).toBeVisible();
  await expect(page.getByTestId("sim-date")).toHaveText("Wed, 1 Jun 2022");
  await expect(page.getByRole("heading", { name: "Scan this day" })).toHaveCount(0);

  // Chart on the left; the wallet, then the order ticket, on its right.
  const chartBox = (await chart.boundingBox())!;
  const walletBox = (await page.getByLabel("Simulation controls").boundingBox())!;
  const ticketBox = (await page.getByRole("form", { name: "Order ticket" }).boundingBox())!;
  expect(walletBox.x).toBeGreaterThan(chartBox.x + chartBox.width);
  expect(ticketBox.x).toBeGreaterThan(chartBox.x + chartBox.width);
  expect(ticketBox.y).toBeGreaterThan(walletBox.y);

  // Positions sit under the chart, and both columns end level.
  const positionsBox = (await page.getByTestId("sim-positions").boundingBox())!;
  const ticketCardBox = (await page.locator(".sim-side > .card").last().boundingBox())!;
  expect(positionsBox.y).toBeGreaterThan(chartBox.y + chartBox.height);
  expect(positionsBox.x + positionsBox.width).toBeLessThan(ticketCardBox.x);
  const bottomGap = positionsBox.y + positionsBox.height - (ticketCardBox.y + ticketCardBox.height);
  expect(Math.abs(bottomGap)).toBeLessThanOrEqual(1);

  const intervals = page.getByRole("group", { name: "Candle interval" });
  const pressed = (name: string) => intervals.getByRole("button", { name, exact: true });
  await expect(pressed("Daily")).toHaveAttribute("aria-pressed", "true");
  await expect(chart).toContainText("DEMO · 2022-06-01");
  await pressed("Weekly").click();
  await expect(chart).toContainText("DEMO · week of 2022-05-30"); // the Monday
  await pressed("Monthly").click();
  await expect(chart).toContainText("DEMO · 2022-06");

  // Trading works on monthly candles too: levels and the fill marker land on the month.
  await page.locator("#sim-stop").fill("101");
  await page.locator("#sim-target").fill("120");
  await page.getByRole("button", { name: "Place buy order" }).click();
  await page.getByRole("button", { name: "+1 Day" }).click();
  await expect(page.getByTestId("sim-date")).toHaveText("Thu, 2 Jun 2022");
  await expect(page.getByTestId("sim-events")).toContainText("₹107.93");

  // Kept for this stock and day, without touching the simulator's own wallet.
  await page.reload();
  await expect(page.getByTestId("sim-date")).toHaveText("Thu, 2 Jun 2022");
  expect(await page.evaluate(() => localStorage.getItem("qp-sim-v1"))).toBeNull();

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByTestId("sim-date")).toHaveText("Wed, 1 Jun 2022");
  await expect(page.getByTestId("sim-positions")).toContainText("No open positions");

  await page.getByRole("link", { name: "Scanner" }).first().click();
  await expect(page).toHaveURL(/\/scanner/);
});

test("QP-E2E-013 scanner lists breakouts, then near setups, in one table; phone header and theme work", async ({
  page,
}) => {
  // The fixture stack has no Nifty stocks, so the scan response is stubbed.
  const row = (ticker: string, change_pct: number, distance_pct: number) => ({
    ticker,
    date: "2021-06-01",
    close: 121.79,
    change_pct,
    resistance: 120,
    support: 100,
    distance_pct,
    channel_pct: 20,
    volume_ratio: 2.8,
  });
  await page.route("**/api/scans/breakout?*", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        mode: "ath",
        universe: "nifty200",
        universe_name: "Nifty 200",
        as_of: "2021-06-01",
        lookback: 20,
        near_pct: 3,
        min_volume_ratio: 1.5,
        volume_window: 20,
        data_source: "stub",
        scanned: 2,
        broke_out: [row("JSWENERGY.NS", 7.01, 1.5)],
        near: [row("TATAPOWER.NS", -0.4, -0.8)],
        skipped: [],
      },
    }),
  );
  await page.goto("/scanner");
  await page.getByRole("button", { name: "Scan Nifty 200" }).click();
  const rows = page.getByTestId("scan-matches").locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("+7.01%");
  await expect(rows.nth(0)).toContainText("Breakout · New ATH");
  await expect(rows.nth(1)).toContainText("Near ATH · -0.8%");

  await page.setViewportSize({ width: 390, height: 844 });
  const search = page.getByRole("combobox", { name: "Search stocks and indices" });
  await expect(search).toBeHidden();
  await page.getByRole("button", { name: "Search stocks" }).click();
  await expect(search).toBeFocused();
  await expect(page.getByRole("link", { name: "Scanner", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Toggle theme" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.goto("/scanner?asOf=2021-06-01");
  await page.getByRole("link", { name: "Open chart for JSWENERGY" }).click();
  await expect(page).toHaveURL(/\/scanner\/backtest\?ticker=JSWENERGY\.NS&date=2021-06-01/);
});

test("QP-E2E-014 home lists market news below the chart; a failed load can be retried", async ({
  page,
}) => {
  // Headlines come from a live feed, so the response is stubbed: down first, then up.
  let up = false;
  await page.route("**/api/market/news", (route) =>
    route.fulfill({
      status: up ? 200 : 503,
      headers: { "access-control-allow-origin": "*" },
      json: up
        ? {
            items: [
              {
                title: "Nifty ends higher",
                url: "https://news.google.com/rss/articles/a",
                source: "Mint",
                publishedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
              },
            ],
          }
        : { error: { code: "news_unavailable", message: "Market news is unavailable" } },
    }),
  );
  await page.goto("/");
  const news = page.getByRole("region", { name: "Latest market news" });
  await expect(news.getByRole("alert")).toContainText("Market news is unavailable");
  up = true;
  await news.getByRole("button", { name: "Try again" }).click();
  await expect(news.getByRole("listitem")).toHaveCount(1);
  await expect(news.getByRole("listitem")).toContainText("Mint · 3 hr ago");
  const link = news.getByRole("link", { name: "Nifty ends higher" });
  await expect(link).toHaveAttribute("href", "https://news.google.com/rss/articles/a");
  await expect(link).toHaveAttribute("target", "_blank");
});

test.describe("first visit", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("QP-E2E-019 the demo opens once by itself, plays, and can be reopened", async ({ page }) => {
    await page.goto("/");
    const demo = page.getByRole("dialog", { name: "How QuantPilot works" });
    await expect(demo).toBeVisible();
    const video = demo.locator("video");
    await expect
      .poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime))
      .toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(demo).toBeHidden();
    await expect(page.locator("video")).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole("heading", { name: "Market summary" })).toBeVisible();
    const button = page.getByRole("button", { name: "How it works" });
    await button.click(); // a demo opened by the reload would block this click
    await expect(demo).toBeVisible();
    await demo.getByRole("link", { name: "Open the scanner" }).click();
    await expect(page).toHaveURL(/\/scanner$/);
    await expect(demo).toBeHidden();
  });
});
