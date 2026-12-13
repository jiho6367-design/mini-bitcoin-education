// Local-only matched comparison. No team app, live URL, real participant or service DB.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { open, readFile } from "node:fs/promises";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { messages, protocol, validate, verify } from "./nonce_protocol.mjs";

const base = fileURLToPath(new URL("..", import.meta.url));
const arg = process.argv.slice(2);
const tenth = ms => ms == null ? null : Math.round(ms * 1000) / 1000;

// Install a passive observer in a new browser profile. The control suppresses
// only early proof messages. All runs use the same UI, worker and poll cadence.
function observe() {
  sessionStorage.setItem("interactive-guide:nonce:general", "hide");
  const original = window.Worker;
  window.Worker = class extends original {
    postMessage(request, ...rest) {
      const r = window.trial;
      if (request?.type !== "start" || !r) return super.postMessage(request, ...rest);
      r.settings = request.settings;
      r.mode = request.mode;
      r.linked = !!request.ticket;
      const status = document.querySelector('[data-testid="nonce-status"]');
      const proof = document.querySelector('[data-testid="nonce-hash"]');
      const nonce = document.querySelector('[data-testid="nonce-value"]');
      const count = document.querySelector('[data-testid="nonce-checked"]');
      function finish(state) {
        if (r.state) return;
        r.state = state;
        r.wallMs = performance.now() - r.start;
        clearTimeout(r.timer);
      }
      function frame() {
        if (r.state || r !== window.trial) return;
        const phase = status.dataset.phase;
        const now = performance.now() - r.start;
        if (["found", "settling"].includes(phase) && r.last?.proofVerified && proof.textContent === r.last.hash) {
          const box = proof.getBoundingClientRect();
          r.visible &&= !document.hidden && box.width > 0 && box.top >= 0 && box.bottom <= innerHeight;
          if (r.firstFrameMs == null) {
            r.firstFrameMs = now;
            r.shownNonce = nonce.textContent;
            r.shownHash = proof.textContent;
          }
          if (phase === "found" && r.last.type === "found") {
            r.finalFrameMs = now;
            r.shownCount = count.firstChild.nodeValue.replaceAll(",", "");
            finish("found");
            return;
          }
        }
        if (phase === "error" || phase === "exhausted") return finish(phase);
        requestAnimationFrame(frame);
      }
      let observing = false;
      this.addEventListener("message", ({ data }) => {
        if (data.runId !== request.runId || r.state) return;
        r.last = data;
        if (!observing && (data.proofVerified || data.type !== "progress")) {
          observing = true;
          requestAnimationFrame(frame);
        }
      });
      r.timer = setTimeout(() => {
        finish("limit");
        document.querySelector("#nonce-run").parentElement.querySelector("button.secondary").click();
      }, r.cap * 1000);
      super.postMessage({ ...request, preview: r.preview }, ...rest);
    }
  };
  document.addEventListener("click", event => {
    if (event.target.id === "nonce-run" && window.trial) window.trial.start = performance.now();
  }, true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && window.trial && !window.trial.state) window.trial.visible = false;
  });
}

async function run(page, entry, device, start) {
  await page.locator("#nonce-message").fill(entry.message);
  await page.locator("#nonce-mode").selectOption(entry.mode);
  await page.locator("#nonce-difficulty").fill(String(entry.difficulty));
  await page.evaluate(({ cap, preview }) => { window.trial = { cap, preview, visible: !document.hidden }; }, entry);
  await page.locator("#nonce-run").click();
  await page.waitForFunction(() => window.trial?.state, null, { timeout: entry.cap * 1000 + 15000, polling: 100 });
  const r = await page.evaluate(() => window.trial);
  assert.deepEqual(r.settings, { message: entry.message, difficulty: entry.difficulty, startNonce: "0" });
  assert.equal(r.mode, entry.mode);
  assert.equal(r.linked, false);
  const p = r.last;
  assert.ok(p, "no worker progress");
  const row = {
    ...entry, ...device, startNonce: "0", status: r.state,
    backend: p.backend ?? "", device: p.deviceLabel ?? "", warning: !!p.cleanupWarning,
    checked: p.checked, cpu: p.cpuChecked ?? "0", gpu: p.gpuChecked ?? "0",
    readyMs: tenth(p.readyMs), proofMs: tenth(p.proofMs), elapsedMs: tenth(p.elapsedMs),
    firstFrameMs: tenth(r.firstFrameMs), finalFrameMs: tenth(r.finalFrameMs), wallMs: tenth(r.wallMs),
    nonce: p.proofVerified ? p.nonce : null, hash: p.proofVerified ? p.hash : null,
    shownNonce: r.shownNonce ?? null, shownHash: r.shownHash ?? null, shownCount: r.shownCount ?? null,
    visible: r.visible, budgetMs: Math.ceil(performance.now() - start),
  };
  if (r.state === "limit" && p.nativeJobId) {
    // Read only this cancelled job until it stops. No overlap with the next trial.
    await page.waitForFunction(async id => {
      const reply = await fetch("/api/hashcash-native/status?jobId=" + encodeURIComponent(id));
      return reply.status === 404 || (await reply.json()).job.finished;
    }, p.nativeJobId, { polling: 300, timeout: 25000 });
  }
  if (r.state === "error" || (entry.mode !== "cpu" && p.backend === "cpu")) {
    console.error("Device or run error:", p.error ?? p.reason);
  }
  validate(row, entry);
  return row;
}

async function collect(smoke, path, resume) {
  const { chromium } = createRequire(new URL("../frontend/package.json", import.meta.url))("playwright");
  const rows = resume ? await readRows(path) : [];
  if (resume) verify(rows);
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: base, encoding: "utf8", windowsHide: true }).trim();
  const startedUtc = rows[0]?.startedUtc ?? new Date().toISOString();
  if (resume) assert.equal(revision, rows[0].revision, "Resume only the same source revision");
  const prior = Math.max(rows.at(-1)?.budgetMs ?? 0, Date.now() - Date.parse(startedUtc));
  const start = performance.now() - prior;
  const budget = 7200000;
  if (prior >= budget || rows.length === protocol().length) return;
  const file = smoke ? null : await open(path, resume ? "a" : "wx");
  const python = process.env.NONCE_PYTHON || "python";
  const host = spawn(python, ["-B", "scripts/nonce_research_server.py"],
    { cwd: base, windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  const exited = once(host, "exit");
  let browser;
  const guard = setTimeout(() => { host.stdin.end(); void browser?.close(); }, budget - prior);
  try {
    const lines = createInterface({ input: host.stdout, crlfDelay: Infinity });
    const line = await lines[Symbol.asyncIterator]().next();
    const origin = line.value;
    assert.match(origin ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const page = await browser.newPage({ baseURL: origin, viewport: { width: 1560, height: 1440 } });
    page.on("pageerror", e => console.error("UI error:", e.message));
    await page.addInitScript(observe);
    await page.goto("/hashcash");
    await page.locator("#nonce-message").waitFor();
    const device = await page.evaluate(async () => {
      const gpu = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
      if (!gpu?.info || gpu.info.isFallbackAdapter || gpu.isFallbackAdapter) return null;
      const caps = await (await fetch("/api/hashcash-native/capabilities")).json();
      return { vendor: gpu.info.vendor, arch: gpu.info.architecture,
        local: caps.available && caps.c && caps.cuda && caps.cpuCount === 4 };
    });
    assert.ok(device?.vendor && device.arch && device.local, "Physical WebGPU, local CUDA and C required");
    device.version = browser.version();
    if (resume) {
      for (const key of ["version", "arch", "vendor"]) assert.equal(device[key], rows[0][key]);
    }
    Object.assign(device, { revision, startedUtc, sessionStart: rows.length + 1 });
    console.log("Bench environment", device);
    const entries = smoke ? ["cpu", "gpu", "hybrid", "python-native", "c-native"].map((mode, i) => ({
      trial: i + 1, message: messages[i % 2], stage: "smoke", round: 0, preview: true,
      difficulty: 7, mode, cap: i < 3 ? 2 : 60,
    })) : protocol();
    for (const entry of entries.slice(rows.length)) {
      if (performance.now() - start + (entry.cap + 10) * 1000 > budget) break;
      await delay(150);
      const row = await run(page, entry, device, start);
      if (file) {
        await file.writeFile(JSON.stringify(row) + "\n");
        await file.sync();
      }
      rows.push(row);
      console.log(entry.trial, entry.stage, entry.mode, entry.difficulty,
        entry.preview ? "early" : "end", row.status, row.checked, row.wallMs, row.device);
      if (smoke) assert.ok(row.status !== "error" && (entry.mode === "cpu" || BigInt(row.gpu) > 0n));
    }
    if (!smoke) verify(rows);
  } finally {
    clearTimeout(guard);
    await file?.close();
    await browser?.close();
    host.stdin.end();
    await exited;
  }
}

async function readRows(path) {
  const text = await readFile(path, "utf8");
  assert.ok(text.endsWith("\n"), "Incomplete last line, keep the original for review");
  return text.trim().split(/\r?\n/).map(line => JSON.parse(line));
}
if (arg[0] === "--verify" && arg[1]) {
  verify(await readRows(arg[1]));
} else if (arg[0] === "--smoke" || (["--run", "--resume"].includes(arg[0]) && arg[1])) {
  await collect(arg[0] === "--smoke", arg[1], arg[0] === "--resume");
} else throw new Error("Use --smoke, --run new.jsonl, --resume partial.jsonl or --verify existing.jsonl");
