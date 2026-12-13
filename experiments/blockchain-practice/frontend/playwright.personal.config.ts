import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import base from "./playwright.config";

// Run against the already built app. Each browser gets separate local ledgers.
const server = Array.isArray(base.webServer) ? base.webServer[0] : base.webServer;
if (!server) throw new Error("개인판 검사를 위한 Flask 설정이 필요합니다");
const work = fileURLToPath(new URL("../../../work/personal-beta/", import.meta.url));
const run = randomUUID();
const viewport = { width: 390, height: 844 };
const targets = [
  { name: "chrome", port: 4190, use: { ...devices["Desktop Chrome"], channel: "chrome", isMobile: true, hasTouch: true, viewport } },
  { name: "edge", port: 4191, use: { ...devices["Desktop Edge"], channel: "msedge", isMobile: true, hasTouch: true, viewport } },
  { name: "iphone-webkit", port: 4192, use: { ...devices["iPhone 13"], browserName: "webkit" as const } },
];

export default defineConfig({
  ...base,
  testIgnore: [],
  grep: /@personal-beta/,
  outputDir: resolve(work, "test-results"),
  reporter: [["list"], ["html", { open: "never", outputFolder: resolve(work, "report") }]],
  projects: targets.map(({ name, port, use }) => ({
    name,
    use: { ...use, baseURL: `http://127.0.0.1:${port}` },
  })),
  webServer: targets.map(({ port }) => ({
    ...server,
    env: {
      ...server.env,
      PORT: String(port),
      PERSONAL_BETA: "1",
      TEAM_TEACHER_SECRET: randomUUID(),
      KAKAO_PRACTICE_DB: resolve(work, `${run}-${port}-basic.sqlite3`),
      TEAM_EDUCATION_DB: resolve(work, `${run}-${port}-integrated.sqlite3`),
    },
    url: `http://127.0.0.1:${port}/api/education/health`,
  })),
});
