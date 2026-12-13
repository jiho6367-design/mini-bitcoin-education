import { defineConfig } from "@playwright/test";

// The spec owns the loopback listener and restarts it during the same browser session.
export default defineConfig({
  testDir: "./storage-tests",
  testMatch: "**/personal-storage.e2e.ts",
  forbidOnly: !!process.env.CI,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 12_000 },
  outputDir: "./work/personal-storage",
  preserveOutput: "never",
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4196",
    viewport: { width: 390, height: 844 },
    acceptDownloads: true,
    trace: "off",
  },
  projects: [
    { name: "chrome", use: { channel: "chrome" } },
    { name: "edge", use: { channel: "msedge" } },
  ],
});
