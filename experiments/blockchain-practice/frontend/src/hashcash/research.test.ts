import { afterEach, describe, expect, it, vi } from "vitest";
import { browserModes, included, measure, median, prepareTasks, presetMessages, researchCsv, summarize,
  type Sample } from "./research";
import { expectedTime, explainAttempts, formatTime, hashRate } from "./timing";

const tasks = prepareTasks("series", "short", presetMessages[0], 7, browserModes, 3);
const cpu: Sample = {
  ...tasks[0], outcome: "limit", wallMs: 30000, recorded: "2026-12-14T01:10:00.000Z",
  progress: { type: "progress", checked: "29900", cpuChecked: "29900", gpuChecked: "0", readyMs: 90,
    elapsedMs: 29990, backend: "cpu", nonce: "29899", hash: "deadbeef" },
};

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("research lab design", () => {
  it("uses only high difficulties, rotates measurement order and isolates runs", () => {
    expect(tasks.map(t => t.mode)).toEqual(["cpu", "gpu", "hybrid", "gpu", "hybrid", "cpu", "hybrid", "cpu", "gpu"]);
    expect(new Set(tasks.map(t => t.runId)).size).toBe(9);
    expect(() => prepareTasks("x", "short", "test", 6, browserModes, 1)).toThrow();
    expect(() => prepareTasks("x", "short", "test", 13, browserModes, 1)).toThrow();
    expect(() => prepareTasks("x", "short", "test", 7, [], 1)).toThrow();
    expect(() => prepareTasks("x", "finish", "test", 7, browserModes, 1)).toThrow();
    expect(() => prepareTasks("x", "finish", "test", 7, ["gpu"], 3)).toThrow();
    expect(() => prepareTasks("x", "short", "", 7, browserModes, 3)).toThrow();
  });

  it("keeps timed-out work as speed evidence, not as a solved trial or a GPU fallback", () => {
    expect(hashRate(cpu.progress)).toBe(1000);
    expect(included(cpu)).toBe(true);
    expect(included({ ...cpu, outcome: "hidden" })).toBe(false);
    expect(included({ ...cpu, outcome: "stopped" })).toBe(false);
    const [valid, fallback] = summarize([cpu, { ...cpu, mode: "gpu" }]);
    expect(valid).toMatchObject({ mode: "cpu", rate: 1000, solved: 0, count: 1, proof: undefined, final: undefined });
    expect(fallback).toMatchObject({ mode: "gpu", count: 0, rate: undefined });
    expect(median([500, 20, 10, 30])).toBe(25);
    expect(median([])).toBeUndefined();
    expect(expectedTime(7, 16 ** 7)).toBe("1초");
    expect(expectedTime(8, 16 ** 7)).toBe("16초");
    expect(formatTime(0)).toBe("0ms");
    expect(formatTime(0.002)).toContain("미만");
    expect(formatTime(3_600_000)).toBe("1시간");
    expect(formatTime(86_400_000)).toBe("1일");
  });

  it("exports unambiguous CSV without a false answer or spreadsheet commands", () => {
    const csv = researchCsv([{ ...cpu, message: '=1,"줄\n바꿈"', progress: { ...cpu.progress, deviceLabel: "=2+2" } }]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("message_json");
    expect(csv).toContain("'=2+2");
    expect(csv).toContain('"""=1,');
    expect(csv).not.toContain("deadbeef");
    expect(csv.split("\r\n")).toHaveLength(3);
  });

  it("distinguishes the nonce index from actually completed work, including large starts", () => {
    const settings = { message: "x", difficulty: 3, startNonce: "0" };
    expect(explainAttempts(settings, "4066", "5096", "0", "5096", false)).toContain("4,067번째");
    expect(explainAttempts({ ...settings, startNonce: "18446744073709551614" },
      "18446744073709551615", "2", "2", "0", false)).toContain("2번째");
  });
});

describe("dedicated research worker lifecycle", () => {
  function mockWorker() {
    const terminate = vi.fn();
    const postMessage = vi.fn();
    let send: (data: object) => void = () => {};
    vi.stubGlobal("Worker", class {
      terminate = terminate;
      postMessage = postMessage;
      set onmessage(fn: (event: { data: object }) => void) { send = data => fn({ data }); }
    });
    return { terminate, postMessage, send: (data: object) => send(data) };
  }

  it("terminates the first task after 30 seconds, ignoring unrelated worker ids", async () => {
    vi.useFakeTimers();
    const worker = mockWorker();
    const update = vi.fn();
    const pending = measure(tasks[0], new AbortController().signal, update);
    worker.send({ ...cpu.progress, runId: "other" });
    expect(update).not.toHaveBeenCalled();
    expect(worker.postMessage.mock.calls[0][0]).not.toHaveProperty("ticket");
    worker.send({ ...cpu.progress, runId: tasks[0].runId });
    await vi.advanceTimersByTimeAsync(30000);
    expect(await pending).toMatchObject({ outcome: "limit", progress: { checked: "29900" } });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("does not run an unseen completion task in the background", async () => {
    vi.useFakeTimers();
    const worker = mockWorker();
    const controller = new AbortController();
    const pending = measure({ ...tasks[0], kind: "finish" }, controller.signal, vi.fn());
    await vi.advanceTimersByTimeAsync(60000);
    expect(worker.terminate).not.toHaveBeenCalled();
    controller.abort("hidden");
    expect(await pending).toMatchObject({ outcome: "hidden" });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("does not count an unsupported GPU as CPU performance", async () => {
    const worker = mockWorker();
    const pending = measure(tasks[1], new AbortController().signal, vi.fn());
    worker.send({ ...cpu.progress, runId: tasks[1].runId, initializing: false });
    expect(await pending).toMatchObject({ outcome: "unavailable" });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});
