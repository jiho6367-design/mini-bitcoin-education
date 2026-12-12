import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = dirname(fileURLToPath(import.meta.url));
const repoDir = resolve(appDir, "../..");
const localPython = join(
  appDir,
  ".venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
const python =
  process.env.FLASK_PYTHON ??
  (existsSync(localPython) ? localPython : "python");
const port = process.env.BLOCKCHAIN_E2E_PORT || "5010";
if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error("BLOCKCHAIN_E2E_PORT must be a port from 1 to 65535");
}
const baseURL = `http://127.0.0.1:${port}`;
const runDir = join(repoDir, "work/kakao-overhaul", port === "5010" ? "" : port);

export default defineConfig({
  testDir: "./tests/browser",
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  outputDir: join(runDir, "test-results"),
  reporter: [
    ["list"],
    [
      "html",
      {
        open: "never",
        outputFolder: join(runDir, "browser-report"),
      },
    ],
  ],
  use: {
    baseURL,
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chrome", use: { channel: "chrome" } },
    { name: "edge", use: { channel: "msedge" } },
  ],
  webServer: {
    command: `"${python}" -B app.py`,
    cwd: appDir,
    // The development server logs complete invite and assessment URLs.
    stderr: process.env.CI ? "ignore" : "pipe",
    env: {
      PORT: port,
      TEAM_DATABASE_URL: "",
      TEAM_EDUCATION_DB: ":memory:",
      KAKAO_PRACTICE_DB: ":memory:",
      ASSESSMENT_DATABASE: ":memory:",
      ASSESSMENT_ADMIN_SECRET: "assessment-browser-test-only",
    },
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
