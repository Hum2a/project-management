import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  // No blanket retries (PRJ-731): flakes get root-caused from the
  // trace/screenshot artifacts CI uploads on failure.
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  // The suite shares one seeded database/server; cap CI parallelism
  // explicitly so runner size changes cannot add contention flakes.
  workers: process.env.CI ? 2 : undefined,
  timeout: 30_000,
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: "node --experimental-strip-types e2e/serve.mjs",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
