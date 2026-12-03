// Browser tests: run with `npm run test:ui`, which starts the site and the Worker (test/ui.sh).
// Uses the installed Google Chrome, so no Playwright browser download is needed.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/ui",
  testMatch: "**/*.ui.ts",
  workers: 1, // the tests share one local database
  reporter: "list",
  use: {
    baseURL: process.env.UI_SITE,
    channel: "chrome",
    headless: true,
  },
});
