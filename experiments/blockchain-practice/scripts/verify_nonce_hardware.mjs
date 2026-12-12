// Local-only measurement against an isolated Flask test instance. Never uses an actual round.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium } from "@playwright/test";

const port = process.env.BLOCKCHAIN_E2E_PORT || "5093";
assert.match(port, /^\d{1,5}$/);
const baseURL = "http://127.0.0.1:" + port;
const message = "mini-bitcoin-nonce-study-01";
for (const channel of ["chrome", "msedge"]) {
  const browser = await chromium.launch({channel});
  try {
    const context = await browser.newContext({baseURL});
    const page = await context.newPage();
    const api = async (path, data) => {
      const response = await context.request.post("/assessment/api/" + path, {data, maxRedirects: 0});
      assert.equal(response.status(), 200, path);
      return response.json();
    };
    await api("admin/login", {password: "assessment-browser-test-only"});
    for (const mode of ["cpu", "auto", "gpu", "hybrid"]) {
      const code = (await api("admin/test-runs", {})).url.split("/").pop();
      let {session} = await api("join", {code, nickname: "기기 점검", experience: "some"});
      const advance = async data => {
        const {revision, phase} = session;
        session = (await api("advance", {code, revision, phase, data})).session;
      };
      await advance({});
      await advance({outcome: "incomplete"});
      await advance({outcome: "incomplete"});
      assert.equal(session.phase, "nonce");
      await page.goto("/hashcash?" + new URLSearchParams({assessment: session.id, assessmentRound: code}));
      const device = await page.evaluate(async () => {
        const adapter = await navigator.gpu?.requestAdapter({powerPreference: "high-performance"});
        const info = adapter?.info;
        return info && {vendor: info.vendor, arch: info.architecture, software: info.isFallbackAdapter};
      });
      assert.ok(device && !device.software && device.vendor);
      await page.locator("#nonce-message").fill(message);
      await page.locator("#nonce-mode").selectOption(mode);
      const answers = {outcome: "independent"};
      for (const difficulty of [2, 3]) {
        await page.locator("#nonce-difficulty").fill(String(difficulty));
        const response = page.waitForResponse(r => r.url().endsWith("/api/nonce-runs/finish"));
        await page.locator("#nonce-run").click();
        const completed = await response;
        assert.equal((await completed.json()).verified, true, "server verification");
        const {nonce, hash, attempts} = completed.request().postDataJSON();
        assert.equal(hash, createHash("sha256").update(message + nonce).digest("hex"));
        assert.ok(hash.startsWith("0".repeat(difficulty)));
        answers["d" + difficulty] = {nonce, hash, attempts};
      }
      const draft = await context.request.put("/assessment/api/draft", {
        data: {code, phase: session.phase, revision: session.revision, data: answers},
      });
      session = (await draft.json()).session;
      for (const d of [2, 3]) {
        const record = session.nonce_execution[d];
        const {attempts, nonce} = answers["d" + d];
        assert.equal(record.mode, mode);
        assert.equal(record.gpu + record.cpu, Number(attempts));
        if (mode !== "cpu") assert.ok(record.gpu > 0);
        if (mode === "cpu" || mode === "hybrid") assert.ok(record.cpu > 0);
        console.log(JSON.stringify({channel, ...device, difficulty: d, nonce, ...record}));
      }
      await advance(answers);
      await advance({});
      assert.equal(session.phase, "submitted");
      assert.equal(session.review.post.length, 6);
    }
  } finally {
    await browser.close();
  }
}
