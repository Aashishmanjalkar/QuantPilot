// Records the "How it works" video shown in the web app (apps/web/public/demo).
// Needs the running stack with live prices (not QUANT_DATA_PROVIDER=fixture: the scanner has
// no stocks there). Uses a signed-out browser, so nothing is saved to the database.
// Run `pnpm demo:record` after a visible change to the scanner or the replay page.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const OUT = process.env.DEMO_OUT ?? path.join(import.meta.dirname, "../../apps/web/public/demo");
// Just wide enough for the desktop layout, so text stays readable when the video is scaled down.
const SIZE = { width: 1040, height: 650 };
const SCAN_DATE = "2021-06-01";

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ baseURL: BASE_URL, viewport: SIZE });
  await context.addInitScript(() => localStorage.setItem("qp-demo-seen", "1"));
  const page = await context.newPage();
  const pause = (ms) => page.waitForTimeout(ms);

  // Warm the price cache first, so the video does not show a long scan.
  await page.goto(`/scanner?asOf=${SCAN_DATE}`);
  await page.getByTestId("scan-matches").waitFor({ timeout: 300_000 });
  await page.goto("/scanner");
  await page.getByRole("button", { name: "Scan Nifty 200" }).waitFor();
  await page.evaluate(() => document.fonts.ready);

  let caption;
  const say = async (text) => {
    await caption?.dispose();
    caption = await page.screencast.showOverlay(
      `<div style="position:fixed;left:50%;bottom:20px;transform:translateX(-50%);
        padding:10px 18px;border-radius:8px;background:#191b24;color:#fff;
        font:600 18px/26px system-ui,sans-serif;white-space:nowrap">${text}</div>`,
    );
  };

  await page.screencast.start({ path: path.join(OUT, "how-it-works.webm"), size: SIZE });
  await page.screencast.showActions({ duration: 700, style: { title: "display:none" } });

  await say("1. Pick a past day and scan for breakouts");
  await pause(1800);
  await page.getByRole("button", { name: "Scan Nifty 200" }).click();
  await page.getByTestId("scan-matches").waitFor({ timeout: 60_000 });
  await pause(1500);

  await say("2. Open a stock. The chart stops at that day");
  await pause(1200);
  await page
    .getByRole("link", { name: /^Open chart for/ })
    .first()
    .click();
  await page.getByTestId("sim-chart").waitFor({ timeout: 60_000 });
  await pause(2200);

  await say("3. Set a stop loss and a target");
  await pause(800);
  await page.getByRole("button", { name: "Suggest levels" }).click();
  await pause(2000);
  await page.screenshot({ path: path.join(OUT, "how-it-works.jpg"), type: "jpeg", quality: 80 });
  await page.getByRole("button", { name: "Place buy order" }).click();
  await pause(1800);

  await say("4. Step forward and see how the trade turns out");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await pause(1000);
  await page.getByRole("button", { name: "+1 Day" }).click();
  await pause(1800);
  const closed = page.getByTestId("sim-events").getByText(/Target hit|Stop loss hit/);
  for (let i = 0; i < 8 && !(await closed.isVisible()); i++) {
    await page.getByRole("button", { name: "+1 Week" }).click();
    await pause(1500);
  }
  await pause(2500);
  await page.screencast.stop();
} finally {
  await browser.close();
}
