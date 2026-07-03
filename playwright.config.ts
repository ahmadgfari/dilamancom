import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  use: { viewport: { width: 375, height: 812 } }, // mobile-first per PRD G3
  retries: 0,
});
