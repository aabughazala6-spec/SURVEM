import { defineConfig, devices } from "@playwright/test";

/**
 * Browser smoke tests — SURVEM-PS-01 P-07 (§8 AC-01/AC-04, E2E method).
 *
 * Run with `npm run test:e2e`. Playwright starts the dev server
 * itself (webServer below) and drives real Chromium against it.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
