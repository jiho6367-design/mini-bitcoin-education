// Protocol shared by the collector and the independent, offline verifier.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export const messages = ["You are the best of best!!!!", "블록체인 넌스 탐색 성능 연구"];
export const pairModes = ["hybrid", "python-native", "c-native"];
const native = mode => mode.endsWith("-native");

export function protocol() {
  const plan = [];
  function add(stage, m, d, mode, cap, round = 0, preview = true) {
    plan.push({ trial: plan.length + 1, stage, message: messages[m], difficulty: d, mode, cap, round, preview });
  }
  // Initial runs prime driver/compiler caches. Each search still owns fresh resources.
  for (const mode of ["cpu", "gpu", "hybrid"]) add("initial", 0, 7, mode, 3);
  for (const d of [7, 8, 9]) for (const m of [0, 1]) {
    for (const mode of ["python-native", "c-native"]) add("initial", m, d, mode, 120);
  }
  for (const d of [7, 8, 9]) for (const m of [0, 1]) {
    const modes = ["cpu", "gpu", "hybrid"];
    for (let i = 0; i < 3; i++) add("speed", m, d, modes[(i + d + m) % 3], 30);
  }
  for (const round of [1, 2, 3]) {
    for (const d of [7, 8, 9]) for (const m of [0, 1]) for (let i = 0; i < pairModes.length; i++) {
      const mode = pairModes[(i + round - 1) % pairModes.length];
      const order = (round + m + d + i) % 2 === 0;
      for (const preview of [order, !order]) add("pair", m, d, mode, native(mode) ? 120 : 30, round, preview);
    }
  }
  for (const m of [0, 1]) add("extra", m, 10, "c-native", 900);
  return plan;
}

const sha = (m, nonce) => createHash("sha256").update(m + nonce, "utf8").digest("hex");
const isMs = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isCount = value => typeof value === "string" && /^(0|[1-9]\d{0,19})$/.test(value);
export const isMeasured = row => row.backend === (native(row.mode) ? "hybrid" : row.mode)
  && (row.mode === "cpu" || BigInt(row.gpu) > 0n)
  && (row.mode === "gpu" || BigInt(row.cpu) > 0n)
  && (native(row.mode) ? /RTX 5070/.test(row.device) : row.mode === "cpu" || /WebGPU/.test(row.device))
  && !row.warning && ["found", "limit"].includes(row.status) && row.readyMs != null && row.elapsedMs > row.readyMs;
export const rate = row => Number(row.checked) * 1000 / (row.elapsedMs - row.readyMs);

export function validate(row, entry) {
  for (const [k, v] of Object.entries(entry)) assert.equal(row[k], v, "trial " + entry.trial + " " + k);
  assert.equal(row.startNonce, "0");
  assert.ok(["found", "limit", "error", "exhausted"].includes(row.status));
  assert.ok(row.visible && row.version && row.vendor && row.arch);
  assert.ok(isCount(row.checked) && isCount(row.cpu) && isCount(row.gpu));
  assert.equal(BigInt(row.checked), BigInt(row.cpu) + BigInt(row.gpu));
  assert.ok(isMs(row.elapsedMs) && isMs(row.wallMs));
  if (row.readyMs != null) assert.ok(isMs(row.readyMs) && row.readyMs <= row.elapsedMs);
  if (row.proofMs != null) assert.ok(row.readyMs != null && row.proofMs >= row.readyMs && row.proofMs <= row.elapsedMs);
  if (row.nonce != null) {
    assert.ok(isCount(row.nonce) && BigInt(row.nonce) < 2n ** 64n && row.proofMs != null);
    assert.equal(row.hash, sha(row.message, row.nonce));
    assert.ok(row.hash.startsWith("0".repeat(row.difficulty)));
  } else assert.equal(row.hash, null);
  if (row.status === "found") {
    assert.ok(row.nonce != null && isMs(row.firstFrameMs) && isMs(row.finalFrameMs));
    assert.ok(row.firstFrameMs <= row.finalFrameMs && row.finalFrameMs <= row.wallMs);
    if (!row.preview) assert.equal(row.firstFrameMs, row.finalFrameMs);
    assert.equal(row.shownNonce, row.nonce);
    assert.equal(row.shownHash, row.hash);
    assert.equal(row.shownCount, row.checked);
  } else {
    assert.equal(row.finalFrameMs, null);
    if (row.status === "limit") assert.ok(row.wallMs >= row.cap * 1000 - 5);
  }
}

export function verify(rows) {
  const entries = protocol();
  assert.ok(rows.length > 0 && rows.length <= entries.length);
  rows.forEach((row, i) => {
    validate(row, entries[i]);
    if (i) assert.ok(row.budgetMs > rows[i - 1].budgetMs);
    assert.ok(row.budgetMs <= 7200000);
  });
  const completed = rows.filter(row => row.status === "found");
  const matched = rows.filter(row => row.stage === "pair" && row.status === "found" && isMeasured(row));
  console.log(JSON.stringify({ validated: rows.length, planned: entries.length, solved: completed.length,
    verifiedPairRuns: matched.length, earlyFrames: matched.filter(row => row.firstFrameMs < row.finalFrameMs).length,
    limits: rows.filter(row => row.status === "limit").length, errors: rows.filter(row => row.status === "error").length,
    elapsedSeconds: Math.ceil(rows.at(-1).budgetMs / 1000) }));
}
