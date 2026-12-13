import { validateSettings, type HashcashProgress, type HashcashWorkerRequest, type HashcashWorkerResponse } from "./core";
import { hashRate } from "./timing";

export const presetMessages = ["You are the best of best!!!!", "블록체인 넌스 탐색 성능 연구"];
export const browserModes = ["cpu", "gpu", "hybrid"] as const;
export type BrowserMode = typeof browserModes[number];
export const names = { cpu: "CPU", gpu: "GPU", hybrid: "CPU+GPU" };
export const shortLimit = 30_000;
export type ResearchTask = {
  runId: string; series: string; round: number; kind: "short" | "finish";
  mode: BrowserMode; message: string; difficulty: number;
};
export type Outcome = "found" | "limit" | "stopped" | "hidden" | "unavailable" | "error" | "exhausted";
export const outcomeText: Record<Outcome, string> = {
  found: "정답 확인", limit: "30초 측정 종료", stopped: "직접 중지", hidden: "화면을 떠나 중지",
  unavailable: "장치 전환 · 비교 제외", error: "측정 오류", exhausted: "범위 끝",
};
export type Sample = ResearchTask & {
  outcome: Outcome; progress: HashcashProgress; wallMs: number; recorded: string;
};

export function prepareTasks(series: string, kind: ResearchTask["kind"], message: string, difficulty: number,
  modes: readonly BrowserMode[], repeats: number): ResearchTask[] {
  validateSettings({ message, difficulty, startNonce: "0" });
  if (!message || difficulty < 7 || difficulty > 12) throw new Error("메시지와 난이도 7~12를 확인하세요.");
  if (!modes.length || modes.some(mode => !browserModes.includes(mode)) || new Set(modes).size !== modes.length) {
    throw new Error("측정할 장치를 한 개 이상 선택하세요.");
  }
  if (![1, 3, 5].includes(repeats) || (kind === "finish" && (repeats !== 1 || modes.length !== 1))) {
    throw new Error("완주 탐색은 한 가지 방식으로 한 번씩 실행합니다.");
  }
  const queue: ResearchTask[] = [];
  for (let i = 0; i < repeats; i++) {
    // Rotate which device goes first to reduce ordering effects.
    for (let j = 0; j < modes.length; j++) {
      const mode = modes[(i + j) % modes.length];
      queue.push({ series, message, difficulty, mode, round: i + 1, kind, runId: series + "-" + queue.length });
    }
  }
  return queue;
}

export const emptyProgress = (): HashcashProgress => ({
  type: "progress", checked: "0", cpuChecked: "0", gpuChecked: "0",
  elapsedMs: 0, nonce: null, hash: null, initializing: true,
});

/** Dedicated worker, no learner names, storage, session tickets or native endpoints. */
export function measure(task: ResearchTask, signal: AbortSignal, onUpdate: (value: HashcashProgress) => void) {
  return new Promise<Sample>(resolve => {
    const started = performance.now();
    let progress = emptyProgress();
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    function finish(outcome: Outcome) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker?.terminate();
      resolve({ ...task, progress, outcome, recorded: new Date().toISOString(), wallMs: performance.now() - started });
    }
    function abort() { finish(signal.reason === "hidden" ? "hidden" : "stopped"); }
    function fail() {
      progress = { ...progress, error: "기기에서 계산을 시작하지 못했습니다. HTTPS 연결과 브라우저 지원을 확인하세요." };
      finish("error");
    }
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    try {
      worker = new Worker(new URL("./hashcash.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<HashcashWorkerResponse>) => {
        if (done || data.runId !== task.runId) return;
        if (task.kind === "short" && performance.now() - started > shortLimit) return finish("limit");
        progress = data;
        if (data.type === "error") return finish("error");
        if (!data.initializing && data.backend !== task.mode) return finish("unavailable");
        if (data.type !== "progress") return finish(data.type);
        onUpdate(data);
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
      if (task.kind === "short") timer = setTimeout(() => finish("limit"), shortLimit);
      worker.postMessage({
        type: "start", runId: task.runId, mode: task.mode,
        settings: { message: task.message, startNonce: "0", difficulty: task.difficulty },
      } satisfies HashcashWorkerRequest);
    } catch { fail(); }
  });
}

export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  return (sorted[Math.floor(sorted.length / 2)] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
}

export function included(row: Sample) {
  const p = row.progress;
  return (row.outcome === "found" || row.outcome === "limit") && row.mode === p.backend
    && (row.mode === "cpu" || BigInt(p.gpuChecked ?? "0") > 0n)
    && (row.mode === "gpu" || BigInt(p.cpuChecked ?? "0") > 0n)
    && hashRate(p) > 0 && !p.cleanupWarning;
}

export function summarize(rows: Sample[]) {
  return browserModes.flatMap(mode => {
    const requested = rows.filter(row => row.mode === mode);
    if (!requested.length) return [];
    const measured = requested.filter(included);
    const solved = measured.filter(row => row.outcome === "found");
    const times = solved.filter(({ progress: p }) => p.proofMs !== undefined && p.readyMs !== undefined);
    return [{
      mode, total: requested.length, count: measured.length, solved: solved.length,
      rate: median(measured.map(row => hashRate(row.progress))),
      proof: median(times.map(({ progress: p }) => p.proofMs!)),
      final: median(times.map(({ progress: p }) => p.elapsedMs)),
      ready: median(times.map(({ progress: p }) => p.readyMs!)),
    }];
  });
}

function field(value: string | number | undefined) {
  const raw = value === undefined ? "" : String(value);
  const text = /^[\s\p{Cc}]*[=+@-]/u.test(raw) ? "'" + raw : raw;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function researchCsv(rows: Sample[]) {
  const header = ["recorded_utc", "series", "round", "kind", "message_json", "difficulty", "start_nonce",
    "requested", "backend", "device", "outcome", "included_in_rate", "cpu", "gpu", "checked", "ready_ms",
    "first_proof_ms", "observed_ms", "settled_ms", "wall_ms", "hashes_per_second", "nonce", "hash", "note"];
  const lines = rows.map(row => {
    const p = row.progress;
    return [row.recorded, row.series, row.round, row.kind, JSON.stringify(row.message), row.difficulty, "0",
      row.mode, p.backend, p.deviceLabel, row.outcome, Number(included(row)), p.cpuChecked, p.gpuChecked, p.checked,
      p.readyMs, p.proofMs, p.elapsedMs, row.outcome === "found" ? p.elapsedMs : undefined,
      row.wallMs, hashRate(p) || undefined, p.proofVerified ? p.nonce ?? "" : "",
      p.proofVerified ? p.hash ?? "" : "", p.error ?? (row.outcome === "unavailable" ? p.reason : "")].map(field).join(",");
  });
  return "\uFEFF" + [header.join(","), ...lines, ""].join("\r\n");
}

export function downloadSamples(rows: Sample[]) {
  const url = URL.createObjectURL(new Blob([researchCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "nonce-research-" + new Date().toISOString().slice(0, 10) + ".csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
