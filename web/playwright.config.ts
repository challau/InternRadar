import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export default defineConfig({
  testDir: "./tests",
  workers: 1,
  timeout: 160_000,
  outputDir: "../.radar/browser-tests",
  use: {
    baseURL: process.env.RADAR_TEST_URL,
    launchOptions: {
      executablePath:
        process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
    },
  },
});
