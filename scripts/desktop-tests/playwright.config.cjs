const { defineConfig } = require("@playwright/test");

const engines = { chromium: process.env.XIAN_CHROMIUM_PATH, webkit: process.env.XIAN_WEBKIT_PATH };
module.exports = defineConfig({
  testMatch: "**/*.pw.cjs",
  outputDir: "../../.metrics/playwright",
  workers: 2,
  reporter: "list",
  timeout: 60_000,
  expect: { timeout: 12_000 },
  use: {
    viewport: { width: 420, height: 780 },
    actionTimeout: 12_000,
    serviceWorkers: "block"
  },
  projects: Object.entries(engines).map(([name, executablePath]) => ({
    name, use: { browserName: name, launchOptions: { executablePath } }
  }))
});
