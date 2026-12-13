import { type BatchRange, type HashcashWorkerRequest, type HashcashWorkerResponse } from "./core";
import { runHashcash } from "./runner";

// This worker belongs to one browser search; the UI terminates it on stop or navigation.
const worker = globalThis as unknown as {
  onmessage: ((event: MessageEvent<HashcashWorkerRequest>) => void) | null;
  postMessage: (message: HashcashWorkerResponse) => void;
};
let started = false;

worker.onmessage = (event) => {
  const request = event.data;
  if (request?.type !== "start" || typeof request.runId !== "string" || started) return;
  started = true;
  const runId = request.runId;
  const { ticket } = request;
  const ranges: BatchRange[] = [];
  const signature = [ticket, request.settings.difficulty];
  void runHashcash(request.settings, request.mode ?? "auto", (progress) => {
    if (progress.proofVerified && (ticket || request.preview === false)) return;
    worker.postMessage({ ...progress, runId });
  },
    ticket ? { onBatch(device, batch) {
      const range: BatchRange = [device, Number(batch.lastNonce) + 1 - batch.checked, batch.checked];
      ranges.push(range);
      signature.push(range.join(",") + "," + batch.lastHash);
    } } : {})
    .then(async (result) => {
      if (!ticket || result.type !== "found") return worker.postMessage({ ...result, runId });
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signature.join("|")));
      const seal = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      worker.postMessage({ ...result, runId, receipt: { ticket, ranges, seal } });
    })
    .catch((error: unknown) => worker.postMessage({
      type: "error", runId, checked: "0", nonce: null, hash: null, elapsedMs: 0,
      error: error instanceof Error ? error.message : "해시를 계산하지 못했습니다 다시 시작하세요",
    }));
};
