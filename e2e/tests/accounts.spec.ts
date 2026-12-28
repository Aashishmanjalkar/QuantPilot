import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "correct horse battery";
const newEmail = () => `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

async function signUp(page: Page, email: string) {
  await page.goto("/profile");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Name (optional)").fill("Asha");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Asha" })).toBeVisible();
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/profile");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function startSimulation(page: Page, capital: string) {
  await page.goto("/simulator");
  await page.locator('input[name="startDate"]').fill("2022-06-01");
  await page.locator('input[name="capital"]').fill(capital);
  await page.getByRole("button", { name: "Start simulation" }).click();
  // The form, not its button: the button is renamed while the trading day is looked up.
  await expect(page.getByRole("form", { name: "Start a simulation" })).toBeHidden();
}

const localSim = (page: Page) => page.evaluate(() => localStorage.getItem("qp-sim-v1"));

test("QP-E2E-015 a guest's wallet moves into a new account and opens on another device", async ({
  page,
  browser,
}) => {
  await startSimulation(page, "250000");
  expect(await localSim(page)).not.toBeNull();

  const email = newEmail();
  await signUp(page, email);
  const card = page.getByTestId("profile-simulator");
  await expect(card).toContainText("₹2,50,000.00");
  expect(await localSim(page)).toBeNull();

  const other = await browser.newContext();
  const phone = await other.newPage();
  await signIn(phone, email);
  await expect(phone.getByTestId("profile-simulator")).toContainText("₹2,50,000.00");
  await phone.goto("/simulator/wallet");
  await expect(phone.getByTestId("wallet-summary")).toContainText("2022");
  await other.close();

  // Signed out, this browser shows nothing of the account.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.goto("/simulator");
  await expect(page.getByRole("button", { name: "Start simulation" })).toBeVisible();
});

test("QP-E2E-016 a signed-in user's simulation and backtests are saved to the account", async ({
  page,
}) => {
  await signUp(page, newEmail());
  await startSimulation(page, "300000");
  expect(await localSim(page)).toBeNull();
  await page.reload();
  await expect(page.getByRole("button", { name: "Start simulation" })).toBeHidden();

  await page.goto("/strategies/rsi");
  await page.locator('input[name="ticker"]').fill("DEMO");
  await page.locator('input[name="startDate"]').fill("2022-01-01");
  await page.locator('input[name="endDate"]').fill("2023-12-31");
  await page.getByRole("button", { name: "Run backtest" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Results", { timeout: 30_000 });

  await page.getByRole("link", { name: "Profile" }).click();
  await expect(page.getByTestId("profile-simulator")).toContainText("₹3,00,000.00");
  const run = page.getByTestId("profile-backtests").getByRole("row").filter({ hasText: "DEMO" });
  await expect(run).toContainText("%");
  await run.getByRole("link").click();
  await expect(page.getByTestId("run-status")).toHaveText("Results");
});

test("QP-E2E-017 sign-up and sign-in explain what is wrong", async ({ page }) => {
  await page.goto("/profile");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Enter a valid email address")).toBeVisible();
  await expect(page.getByText("Use at least 8 characters")).toBeVisible();

  await signIn(page, newEmail(), "wrong password");
  await expect(page.locator(".error[role=alert]")).toHaveText("Wrong email or password");
});

test("QP-E2E-018 the top bar lists Strategies after Simulator, and Profile on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText([
    "Markets",
    "Scanner",
    "Simulator",
    "Strategies",
  ]);
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
