// Reproducible, serial /hashcash benchmark. Only synthetic inputs and local Flask are allowed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const seed = 20261212;
const messages = Array.from({ length: 6 }, (_, i) => "mini-bitcoin-nonce-study-0" + (i + 1));
const modes = ["cpu", "auto", "gpu", "hybrid"];
const columns = [
  "trial", "round", "message", "difficulty", "mode", "backend", "winner", "cpu_fallback",
  "cpu", "gpu", "checked", "nonce", "first_nonce", "hash", "ready_ms", "after_ready_ms", "elapsed_ms",
  "chrome", "vendor", "arch",
];
const sha = value => createHash("sha256").update(value, "utf8").digest("hex");
const tenth = value => Math.round(value * 10) / 10;

function schedule() {
  let state = seed;
  const trials = [];
  for (let round = 1; round <= 5; round++) {
    const block = [];
    for (const message of messages) for (const difficulty of [2, 3]) for (const mode of modes) {
      block.push({ round, message, difficulty, mode });
    }
    // Fisher-Yates with a new portion of the same xorshift32 sequence for each round.
    for (let i = block.length - 1; i > 0; i--) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      const j = Math.floor((state >>> 0) / 2 ** 32 * (i + 1));
      [block[i], block[j]] = [block[j], block[i]];
    }
    trials.push(...block);
  }
  return trials.map((entry, i) => ({ trial: i + 1, ...entry }));
}

const references = new Map();
function firstNonce(message, difficulty) {
  const key = message + ":" + difficulty;
  if (!references.has(key)) {
    let n = 0;
    while (!sha(message + n).startsWith("0".repeat(difficulty))) n++;
    references.set(key, n);
  }
  return references.get(key);
}

function validate(rows) {
  const expected = schedule();
  assert.equal(rows.length, expected.length);
  const device = new Set();
  for (const [i, row] of rows.entries()) {
    for (const [key, value] of Object.entries(expected[i])) assert.equal(row[key], value);
    const { message, difficulty, mode, backend, winner, nonce, cpu, gpu, checked } = row;
    assert.ok([cpu, gpu, checked, nonce].every(x => Number.isSafeInteger(x) && x >= 0));
    assert.equal(sha(message + nonce), row.hash);
    assert.ok(row.hash.startsWith("0".repeat(difficulty)));
    assert.equal(firstNonce(message, difficulty), row.first_nonce);
    assert.ok(nonce >= row.first_nonce);
    assert.equal(cpu + gpu, checked);
    assert.ok(["cpu", "gpu"].includes(winner) && row[winner] > 0);
    assert.equal(row.cpu_fallback, Number(mode !== "cpu" && backend === "cpu"));
    if (row.cpu_fallback) assert.ok(cpu > 0);
    else if (mode === "hybrid") {
      assert.equal(backend, "hybrid");
      assert.ok(cpu > 0 && gpu > 0);
    } else {
      assert.equal(nonce, row.first_nonce);
      assert.equal(backend, mode === "cpu" ? "cpu" : "gpu");
      assert.equal(cpu, mode === "cpu" ? nonce + 1 : 0);
      if (mode === "cpu") assert.equal(gpu, 0);
      else {
        // GPU-only reservations stop at decimal boundaries and contain at most 4,096 values.
        let end = 0;
        while (end <= nonce) end = Math.min(end + 4096, 10 ** String(end).length);
        assert.equal(gpu, end);
      }
    }
    assert.ok(row.ready_ms >= 0 && row.after_ready_ms >= 0 && row.elapsed_ms > 0);
    assert.equal(tenth(row.ready_ms + row.after_ready_ms), row.elapsed_ms);
    device.add([row.chrome, row.vendor, row.arch].join("/"));
  }
  assert.equal(device.size, 1);
  assert.ok(rows.some(r => r.gpu > 0), "No hardware GPU results");
}

async function collect() {
  const { chromium } = await import("@playwright/test");
  const port = process.env.BLOCKCHAIN_E2E_PORT || "5195";
  assert.match(port, /^519[0-9]$/);
  const baseURL = "http://127.0.0.1:" + port;
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ baseURL, serviceWorkers: "block" });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.origin === baseURL && !url.pathname.startsWith("/assessment")
        ? route.continue() : route.abort();
    });
    // Observe existing progress events, without changing the worker, its clock or the answer.
    await page.addInitScript(() => {
      window.Worker = class extends Worker {
        postMessage(request, ...rest) {
          if (request?.type === "start") {
            const run = window.benchmarkRun = { settings: request.settings, mode: request.mode, hasTicket: !!request.ticket };
            this.addEventListener("message", ({ data }) => {
              if (data.runId !== request.runId) return;
              if (data.type !== "progress") run.result = data;
              else if (!data.initializing && data.checked === "0") run.ready ??= data.elapsedMs;
            });
          }
          super.postMessage(request, ...rest);
        }
      };
    });
    await page.goto("/hashcash");
    await page.locator("#nonce-message").waitFor();
    assert.equal(await page.locator("#nonce-start").inputValue(), "0");
    const adapter = await page.evaluate(async () => {
      const gpu = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
      const info = gpu?.info;
      if (!info || info.isFallbackAdapter || gpu.isFallbackAdapter) return null;
      return { vendor: info.vendor, arch: info.architecture,
        label: info.description || [info.vendor, info.architecture].filter(Boolean).join(" · ") };
    });
    assert.ok(adapter?.vendor && adapter.arch && !/swiftshader|software|llvmpipe/i.test(adapter.label),
      "Use Chrome with a physical WebGPU adapter");
    const version = browser.version();
    console.error("Chrome", version, adapter.vendor, adapter.arch);

    async function run(entry) {
      const { message, mode, difficulty } = entry;
      await page.locator("#nonce-message").fill(message);
      await page.locator("#nonce-mode").selectOption(mode);
      await page.locator("#nonce-difficulty").fill(String(difficulty));
      await page.evaluate(() => { window.benchmarkRun = null; });
      await page.locator("#nonce-run").click();
      await page.waitForFunction(() => window.benchmarkRun?.result);
      const { settings, hasTicket, mode: actual, ready, result } = await page.evaluate(() => window.benchmarkRun);
      assert.equal(hasTicket, false);
      assert.deepEqual(settings, { message, difficulty, startNonce: "0" });
      assert.equal(actual, mode);
      assert.equal(result.type, "found", result.error);
      assert.ok(Number.isFinite(ready));
      assert.equal(result.hash, sha(message + result.nonce));
      assert.ok(result.hash.startsWith("0".repeat(difficulty)));
      if (result.backend !== "cpu") assert.ok(result.deviceLabel.includes(adapter.label + " · WebGPU"));
      await page.waitForFunction(hash => document.querySelector('[data-testid="nonce-hash"]')?.textContent === hash, result.hash);
      const elapsed = tenth(result.elapsedMs);
      const init = tenth(ready);
      return {
        ...entry, backend: result.backend, winner: result.winnerBackend,
        cpu_fallback: Number(mode !== "cpu" && result.backend === "cpu"),
        cpu: Number(result.cpuChecked), gpu: Number(result.gpuChecked), checked: Number(result.checked),
        nonce: Number(result.nonce), first_nonce: firstNonce(message, difficulty), hash: result.hash,
        ready_ms: init, after_ready_ms: tenth(elapsed - init), elapsed_ms: elapsed,
        chrome: version, vendor: adapter.vendor, arch: adapter.arch,
      };
    }

    for (const mode of modes) await run({ mode, message: "nonce-warmup", difficulty: 2 });
    const rows = [];
    for (const entry of schedule()) {
      await sleep(100);
      rows.push(await run(entry));
      if (entry.trial % 24 === 0) console.error("Completed", entry.trial);
    }
    return rows;
  } finally {
    await browser.close();
  }
}

function parseCsv(text) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  assert.equal(header, columns.join(","));
  return lines.map(line => {
    const fields = line.split(",");
    assert.equal(fields.length, columns.length);
    return Object.fromEntries(columns.map((key, i) => {
      const field = fields[i];
      assert.ok(field.length > 0);
      const isText = ["message", "mode", "backend", "winner", "hash", "chrome", "vendor", "arch"].includes(key);
      return [key, isText ? field : Number(field)];
    }));
  });
}

function summarize(rows) {
  const median = (entries, key) => {
    const values = entries.map(row => row[key]).sort((a,b) => a - b);
    const mid = values.length / 2;
    return (values[Math.floor(mid)] + values[Math.ceil(mid) - 1]) / 2;
  };
  console.log("validated", rows.length, "fallback", rows.filter(r => r.cpu_fallback).length);
  console.log("difficulty,mode,n,cpu,gpu,checked,ready_ms,after_ready_ms,elapsed_ms,cpu_wins,nonminimal");
  for (const d of [2, 3]) for (const mode of modes) {
    const sample = rows.filter(r => r.difficulty === d && r.mode === mode);
    console.log([d, mode, sample.length, ...["cpu", "gpu", "checked", "ready_ms", "after_ready_ms", "elapsed_ms"]
      .map(key => median(sample, key).toFixed(2)), sample.filter(r => r.winner === "cpu").length,
      sample.filter(r => r.nonce !== r.first_nonce).length].join(","));
  }
  console.log("message,difficulty,first_nonce,cpu_ms,auto_ms,gpu_ms,hybrid_ms");
  for (const message of messages) for (const d of [2, 3]) {
    const sample = rows.filter(r => r.message === message && r.difficulty === d);
    console.log([message, d, firstNonce(message, d),
      ...modes.map(mode => median(sample.filter(r => r.mode === mode), "elapsed_ms").toFixed(1))].join(","));
  }
}

const [command, file] = process.argv.slice(2);
assert.ok(["--verify", "--output"].includes(command) && file, "Use --verify existing.csv or --output new.csv");
if (command === "--output") assert.ok(!existsSync(file), "Choose a new output file, the destination already exists");
const rows = command === "--verify" ? parseCsv(await readFile(file, "utf8")) : await collect();
validate(rows);
if (command === "--output") {
  const lines = rows.map(row => columns.map(key => {
    const value = String(row[key]);
    assert.match(value, /^[a-z0-9][a-z0-9._-]*$/i);
    return value;
  }).join(","));
  await writeFile(file, [columns.join(","), ...lines, ""].join("\n"), {flag: "wx"});
}
summarize(rows);
