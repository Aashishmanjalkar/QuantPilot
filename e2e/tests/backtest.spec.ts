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
