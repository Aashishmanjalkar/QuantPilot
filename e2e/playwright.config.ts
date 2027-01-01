import { defineConfig, devices } from "@playwright/test";

// Runs against an already-running Compose stack started with QUANT_DATA_PROVIDER=fixture
// (see docs/testing.md). Never calls live market data.
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    // The demo opens by itself on a first visit and would cover the page under test.
    storageState: {
      cookies: [],
      origins: [
        { origin: new URL(baseURL).origin, localStorage: [{ name: "qp-demo-seen", value: "1" }] },
      ],
    },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
