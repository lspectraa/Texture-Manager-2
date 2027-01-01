import { defineConfig, devices } from "@playwright/test";

// 1420 is the port `npm run dev` and the desktop app use. On a machine where another checkout
// already serves it, TM2_E2E_PORT starts this checkout's own dev server on another port.
const DEFAULT_PORT = 1420;
const PORT = Number(process.env.TM2_E2E_PORT) || DEFAULT_PORT;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: PORT === DEFAULT_PORT ? "npm run dev" : `npm run dev -- --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
