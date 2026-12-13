import { useEffect, useRef, useState } from "react";
import { TeamNavigation } from "../ui/TeamNavigation";
import { useTheme } from "../ui/useTheme";
import type { ThemePreference } from "../theme";
import { proofHash, validateSettings, type HashcashMode, type HashcashWorkerResponse, type Receipt } from "./core";
import { addHistory, HISTORY_KEY, NAME_KEY, parseHistory, type HistoryRecord } from "./history";
import { NonceTiming, NonceViews } from "./NonceTiming";
import { expectedTime, explainAttempts, hashRate } from "./timing";
import "./hashcash.css";

type Settings = { message: string; difficulty: number; startNonce: string };
type Search = {
  id: string;
  settings: Settings;
  participantName: string;
  status: "running" | "found" | "stopped" | "exhausted" | "error";
  checked: string;
  nonce: string | null;
  hash: string | null;
  elapsedMs: number;
  requestedMode: HashcashMode;
  backend?: "cpu" | "gpu" | "hybrid";
  deviceLabel?: string;
  reason?: string;
  cpuChecked: string;
  gpuChecked: string;
  initializing: boolean;
  winnerBackend?: "cpu" | "gpu";
  nativeJobId?: string;
  readyMs?: number;
  proofMs?: number;
  proofVerified?: boolean;
  cleanupWarning?: boolean;
};
function stopNative(search: Search | null) {
  if (!search?.nativeJobId || search.status !== "running") return;
  void fetch("/api/hashcash-native/stop", { method: "POST", credentials: "same-origin", keepalive: true,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId: search.nativeJobId }) }).catch(() => undefined);
}
const backendLabels = { cpu: "CPU", gpu: "GPU", hybrid: "CPU+GPU" };
const modeHints = {
  auto: "GPU를 확인해 사용할 수 있으면 GPU로 계산합니다 사용할 수 없으면 CPU로 전환합니다",
  cpu: "이 기기의 CPU로 계산합니다 GPU를 준비하지 않고 바로 시작합니다",
  gpu: "이 기기의 GPU로 여러 넌스를 함께 계산합니다 GPU를 사용할 수 없으면 CPU로 전환합니다",
  hybrid: "CPU와 GPU가 서로 다른 넌스 구간을 동시에 계산합니다 GPU를 사용할 수 없으면 CPU로 전환합니다",
  "python-native": "PC에서 실행한 블록체인 실습실의 Python·CUDA 엔진을 사용합니다 지원하지 않는 환경에서는 브라우저 CPU로 전환합니다",
  "c-native": "PC에서 실행한 블록체인 실습실의 C·CUDA 엔진을 사용합니다 지원하지 않는 환경에서는 브라우저 CPU로 전환합니다",
};
const statuses = {
  running: "넌스를 찾는 중",
  found: "조건에 맞는 넌스를 찾았습니다",
  stopped: "탐색을 중지했습니다",
  exhausted: "탐색 범위가 끝났습니다",
  error: "탐색을 마치지 못했습니다",
};
const numberText = (value: string) => BigInt(value).toLocaleString("ko-KR");
const decimalText = (value: number) => new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 }).format(value);
const assessmentMessage = "mini-bitcoin-nonce-study-01";
const assessmentTargets = [2, 3];

const verdictLabels = {
  empty: "대기", sent: "전송 중", pending: "서버 확인 대기",
  verified: "실행 기록 확인 완료", answer: "정답 확인 · 실행 기록 미확인", invalid: "입력값 불일치",
};
type Verdict = keyof typeof verdictLabels;
type Progress = Partial<Record<number, Verdict>>;

// Pending transfers let the learner move on even when the survey tab is asleep.
// Only the survey can confirm a match against the saved answer and server run.
function assessmentProgress(id: string): Progress {
  const progress: Progress = {};
  try {
    const saved = JSON.parse(localStorage.getItem("blockchain-assessment-nonce-progress-v2:" + id) ?? "{}");
    for (const d of assessmentTargets) {
      if (Object.hasOwn(verdictLabels, saved?.[d])) progress[d] = saved[d];
      const pending = localStorage.getItem(`blockchain-assessment-nonce:${id}:${d}`);
      if (pending) progress[d] = "sent";
    }
  } catch { /* Storage may be disabled. Never infer a verified run. */ }
  return progress;
}

function readHistory() {
  try { return parseHistory(localStorage.getItem(HISTORY_KEY)); }
  catch { return []; }
}
function readName() {
  try { return localStorage.getItem(NAME_KEY)?.trim().slice(0, 60) || "나"; }
  catch { return "나"; }
}

type GuideStep = {
  key: string; selector?: string; title?: string; text: string; intro?: boolean; result?: boolean; returnTo?: string;
};
type Walkthrough = {update(step: GuideStep): void; destroy(): void};

export function HashcashApp() {
  const { preference, selectTheme } = useTheme();
  const [message, setMessage] = useState("");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [difficulty, setDifficulty] = useState(3);
  const [mode, setMode] = useState<HashcashMode>("auto");
  const [startNonce, setStartNonce] = useState("0");
  const [participantName, setParticipantName] = useState(readName);
  const [search, setSearch] = useState<Search | null>(null);
  const [error, setError] = useState("");
  const [verification, setVerification] = useState<{ ok: boolean; text: string } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [history, setHistory] = useState<HistoryRecord[]>(readHistory);
  const [storageMessage, setStorageMessage] = useState("");
  const [assessmentStatus, setAssessmentStatus] = useState("");
  const [recording, setRecording] = useState(false);
  const assessmentId = new URLSearchParams(location.search).get("assessment") ?? "";
  const linkedAssessment = /^[a-f0-9]{32}$/.test(assessmentId);
  const params = new URLSearchParams(location.search);
  const general = !params.has("assessment") && !params.has("assessmentRound");
  const assessmentRound = new URLSearchParams(location.search).get("assessmentRound") ?? "";
  const returnTo = linkedAssessment && /^[a-zA-Z0-9_-]{8,64}$/.test(assessmentRound)
    ? "/assessment/join/" + encodeURIComponent(assessmentRound) : undefined;
  const guideButton = useRef<HTMLButtonElement | null>(null);
  const returnHost = useRef<HTMLDivElement | null>(null);
  const [walkthrough, setWalkthrough] = useState<Walkthrough | null>(null);
  const [progress, setProgress] = useState<Progress>(() =>
    linkedAssessment ? assessmentProgress(assessmentId) : {});
  const worker = useRef<Worker | null>(null);
  const currentRun = useRef("");
  const historyRef = useRef(history);
  const searchRef = useRef(search);
  const active = search?.status === "running";
  const settling = general && active && search?.proofVerified === true;
  const previousResult = general && search?.status === "found" && (
    search.settings.message !== message || search.settings.difficulty !== difficulty
    || search.settings.startNonce !== startNonce || search.requestedMode !== mode
  );
  const needsAssessmentMessage = linkedAssessment && message !== assessmentMessage;
  const wrongAssessmentMessage = needsAssessmentMessage && Boolean(message);
  const invalidTarget = linkedAssessment && !assessmentTargets.includes(difficulty);
  const invalidStart = linkedAssessment && startNonce !== "0";

  useEffect(() => {
    if (!linkedAssessment) return;
    const sync = () => setProgress(assessmentProgress(assessmentId));
    const update = (event: StorageEvent) => {
      if (event.key === null || event.key === "blockchain-assessment-nonce-progress-v2:" + assessmentId ||
          event.key.startsWith(`blockchain-assessment-nonce:${assessmentId}:`)) sync();
    };
    window.addEventListener("storage", update);
    window.addEventListener("pageshow", sync);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("pageshow", sync);
    };
  }, [assessmentId, linkedAssessment]);

  useEffect(() => { searchRef.current = search; }, [search]);

  useEffect(() => {
    let disposed = false;
    let instance: Walkthrough | undefined;
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/static/interactive-guide.css";
    document.head.append(stylesheet);
    const modulePath = "/static/interactive-guide.js";
    void import(/* @vite-ignore */ modulePath).then(({makeGuide}) => {
      if (!disposed && guideButton.current) {
        instance = makeGuide("nonce:" + (linkedAssessment ? assessmentId : "general"), guideButton.current,
          returnTo ? {url:returnTo,host:returnHost.current} : undefined,
          general ? { workspace: document.getElementById("root") } : undefined);
        setWalkthrough(instance ?? null);
      }
    }).catch(() => { if (!disposed && guideButton.current) guideButton.current.hidden = true; });
    return () => { disposed = true; instance?.destroy(); stylesheet.remove(); };
  }, [assessmentId, general, linkedAssessment, returnTo]);

  useEffect(() => {
    if (!walkthrough) return;
    const remaining = assessmentTargets.filter(d => !["verified", "sent", "pending"].includes(progress[d] ?? ""));
    const set = (step: GuideStep) => walkthrough.update(step);
    if (settling) return set({key:"settling", selector:".nonce-proof", result:true, title:"정답 발견 · 집계 중",
      text:"정답을 찾았어요. 이미 시작한 계산까지 합치면 최종 횟수가 나옵니다."});
    if (active) return set({key:"running", selector:".nonce-metrics", result:true, title:general ? "넌스 탐색 중" : undefined,
      text:"계산한 횟수와 경과 시간이 바뀌는 곳을 보세요."});
    if (linkedAssessment && assessmentTargets.every(d => progress[d] === "verified"))
      return set({key:"done", selector:search?.status === "found" ? ".nonce-proof" : "#nonce-progress", result:true,returnTo,
        text:"두 난이도의 실행 기록을 확인했어요. 설문으로 돌아가 실습 결과를 선택하세요."});
    if (linkedAssessment && !remaining.length)
      return set({key:"pending", title:"서버 확인 대기", selector:"#nonce-progress", result:true,returnTo,
        text:"두 결과를 확인 중이에요. 설문으로 돌아가 난이도별 판정을 확인하세요."});
    if (linkedAssessment && search?.status === "found" && search.settings.difficulty === difficulty &&
        ["answer", "invalid"].includes(progress[difficulty] ?? "") && !recording)
      return set({key:"review-" + difficulty, title:"설문 입력 확인 필요", selector:"#nonce-progress", result:true,returnTo,
        text:`난이도 ${difficulty}의 설문 입력값을 확인하세요. 직접 쓴 값을 바꾸려면 설문에서 ‘내 실습 결과 적용’을 누르세요.`});
    if (linkedAssessment && message !== assessmentMessage)
      return set({key:"message", selector:"#nonce-message", intro:true, text:"설문에 표시된 메시지를 복사해 여기에 붙여넣으세요."});
    if (!message && !linkedAssessment)
      return set({key:"message-empty", selector:"#nonce-message", intro:true, text:"실습에 사용할 메시지를 입력하세요."});
    if (linkedAssessment && startNonce !== "0")
      return set({key:"start-value", selector:optionsOpen ? "#nonce-start" : ".nonce-options summary",
        text:optionsOpen ? "시작 넌스를 0으로 바꾸세요." : "‘추가 설정’을 직접 펼치세요."});
    if (linkedAssessment && search?.status === "found" && !remaining.includes(search.settings.difficulty)
        && search.settings.difficulty === difficulty && remaining.length === 1)
      return set({key:"proof-" + search.id, selector:"#nonce-difficulty", result:true,
        text:`찾은 넌스와 해시를 확인한 뒤, 목표 난이도에 아직 하지 않은 값(${remaining[0]})을 입력하세요.`});
    if (linkedAssessment && !remaining.includes(difficulty)) {
      const text = remaining.length === 2 ? "목표 난이도 2나 3 중 하나를 고르세요. 어느 쪽부터 해도 됩니다."
        : `목표 난이도에 아직 하지 않은 값(${remaining[0]})을 입력하세요.`;
      return set({key:"target-" + remaining.join("-"), selector:"#nonce-difficulty", result:remaining.length === 1, text});
    }
    if (linkedAssessment && search?.status === "found" &&
        remaining.includes(search.settings.difficulty) && !assessmentStatus && search.settings.difficulty === difficulty &&
        search.settings.message === assessmentMessage && search.settings.startNonce === "0" &&
        (difficulty === 2 || difficulty === 3))
      return set({key:"checking-" + search.id, selector:".nonce-proof", result:true, text:"찾은 넌스와 해시를 확인하고 있어요."});
    if (previousResult && !error)
      return set({key:"changed", selector:"#nonce-run", title:"조건 변경",
        text:"아래 기록은 이전 조건에서 찾은 답입니다. ‘탐색 시작’을 눌러 새 결과를 비교하세요."});
    if (general && search?.status === "found" && verification && !error)
      return set({key:"verified-" + search.id + verification.ok, selector:".nonce-verified", result:true,
        title:verification.ok ? "기본 실습 완료" : "검증 결과 확인",
        text:verification.ok ? "같은 입력에서 같은 해시를 확인했어요. 난이도를 바꿔 다시 찾거나 ‘연산 방식 비교하기’로 이어 가세요."
          : verification.text});
    if (search?.status === "found" && !linkedAssessment && search.settings.message === message && search.settings.difficulty === difficulty && !error)
      return set({key:"found-" + search.id, selector:".nonce-proof", result:true,
        title:general ? "정답 확인" : undefined,
        text:"해시 앞의 0 개수를 확인해 보세요. ‘해시 다시 검증’을 누르면 같은 답을 한 번만 계산해 확인할 수 있어요."});
    set({key:search?.status === "stopped" || error ? "retry" : "run", selector:"#nonce-run", intro:!search,
      text:error ? "화면의 오류 안내를 확인한 뒤 다시 탐색하세요."
        : search?.status === "stopped" ? "탐색을 멈췄어요. 조건을 확인한 뒤 다시 시작할 수 있어요."
        : linkedAssessment ? `선택한 난이도: ${difficulty}. ‘탐색 시작’을 누르세요.`
          : "‘탐색 시작’을 누르고 계산 화면을 관찰하세요."});
  }, [walkthrough, general, linkedAssessment, returnTo, active, settling, previousResult, verification, search, message, startNonce, difficulty, progress, recording, assessmentStatus, error, optionsOpen]);

  useEffect(() => () => {
    currentRun.current = "";
    stopNative(searchRef.current);
    worker.current?.terminate();
    worker.current = null;
  }, []);

  useEffect(() => {
    const hide = () => {
      currentRun.current = "";
      stopNative(searchRef.current);
      worker.current?.terminate();
      worker.current = null;
      setVerifying(false);
      setRecording(false);
      setSearch((previous) => previous?.status === "running" ? { ...previous, status: "stopped" } : previous);
    };
    const show = () => { currentRun.current = searchRef.current?.status === "found" ? searchRef.current.id : ""; };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, []);

  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key !== HISTORY_KEY) return;
      const next = parseHistory(event.newValue);
      historyRef.current = next;
      setHistory(next);
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);

  function saveResult(result: Search) {
    if (!result.nonce || !result.hash) return;
    const record: HistoryRecord = {
      id: result.id,
      participantName: result.participantName,
      ...result.settings,
      nonce: result.nonce,
      hash: result.hash,
      checked: result.checked,
      elapsedMs: result.elapsedMs,
      readyMs: result.readyMs,
      proofMs: result.proofMs,
      requestedMode: result.requestedMode,
      backend: result.backend,
      deviceLabel: result.deviceLabel,
      reason: result.reason,
      cpuChecked: result.cpuChecked,
      gpuChecked: result.gpuChecked,
      winnerBackend: result.winnerBackend,
      createdAt: new Date().toISOString(),
    };
    let previous = historyRef.current;
    try {
      const stored = parseHistory(localStorage.getItem(HISTORY_KEY));
      const unique = new Map([...stored, ...previous].map((item) => [item.id, item]));
      previous = [...unique.values()].sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt));
    } catch { /* Keep this tab's history */ }
    const next = addHistory(previous, record);
    historyRef.current = next;
    setHistory(next);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      localStorage.setItem(NAME_KEY, result.participantName);
      setStorageMessage(`${result.participantName}의 결과를 이 브라우저에 저장했습니다`);
    } catch {
      setStorageMessage("브라우저 저장 공간을 사용할 수 없어 이번 결과는 현재 화면에서만 볼 수 있습니다");
    }
  }

  async function sendRun(action: "start" | "finish", fields: object) {
    const send = () => fetch("/assessment/api/nonce-runs/" + action, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: assessmentRound, participant: assessmentId, ...fields }),
      signal: AbortSignal.timeout(12000), keepalive: action === "finish",
    });
    const response = await send().catch((err) => {
      if (action === "finish") return send();
      throw err;
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "실행 기록을 확인할 수 없습니다.");
    return data;
  }

  async function shareAssessmentResult(result: Search, receipt?: Receipt) {
    if (!linkedAssessment || !result.nonce || !result.hash) return;
    const { message, difficulty, startNonce } = result.settings;
    if (message !== assessmentMessage || startNonce !== "0" || (difficulty !== 2 && difficulty !== 3)) {
      setAssessmentStatus("평가에 연결하려면 지정 메시지, 시작 넌스 0, 난이도 2 또는 3으로 실행하세요.");
      return;
    }
    setRecording(true);
    let accepted = false;
    try {
      const hash = await proofHash(message, result.nonce);
      if (currentRun.current !== result.id) return;
      if (hash !== result.hash || !hash.startsWith("0".repeat(difficulty))) {
        setAssessmentStatus("해시가 일치하지 않습니다. 조건을 확인해 다시 탐색하세요.");
        return;
      }
      if (returnTo) {
        setAssessmentStatus("난이도 " + difficulty + " 실행 기록을 서버에서 확인하고 있습니다.");
        const response = await sendRun("finish", { ...receipt, difficulty, nonce: result.nonce,
          hash, attempts: result.checked, elapsed_ms: result.elapsedMs });
        if (!response.verified) throw new Error();
        accepted = true;
        if (currentRun.current !== result.id) return;
      }
      localStorage.setItem(`blockchain-assessment-nonce:${assessmentId}:${difficulty}`, JSON.stringify({
        nonce: result.nonce, hash, attempts: result.checked,
      }));
      setProgress(assessmentProgress(assessmentId));
      setAssessmentStatus(`난이도 ${difficulty} 결과를 평가 탭으로 보냈습니다.`);
    } catch {
      if (currentRun.current === result.id) {
        setAssessmentStatus(accepted ? "실행 기록을 확인했습니다. 평가 탭에 결과를 직접 입력하세요."
          : "실행 기록을 확인하지 못했습니다. 연결을 확인한 뒤 이 난이도를 다시 탐색하세요.");
      }
    } finally {
      if (currentRun.current === result.id) setRecording(false);
    }
  }

  async function start() {
    if (active || recording) return;
    if (needsAssessmentMessage) {
      document.getElementById("nonce-message")?.focus();
      return;
    }
    if (invalidTarget || invalidStart) return;
    if (!message) {
      setError("메시지를 먼저 입력해 주세요.");
      document.getElementById("nonce-message")?.focus();
      return;
    }
    if (!globalThis.crypto?.subtle || typeof Worker === "undefined") {
      setError("이 브라우저에서는 해시 계산을 사용할 수 없습니다 최신 브라우저로 HTTPS 주소에 접속해 주세요");
      return;
    }
    let settings: Settings;
    try { settings = validateSettings({ message, difficulty, startNonce }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "입력값을 확인하세요"); return; }
    worker.current?.terminate();
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    currentRun.current = id;
    const initial: Search = {
      id, settings, participantName: participantName.trim() || "나", status: "running",
      checked: "0", nonce: null, hash: null, elapsedMs: 0,
      requestedMode: mode, cpuChecked: "0", gpuChecked: "0", initializing: true,
    };
    setSearch(initial);
    setStartNonce(settings.startNonce);
    setError("");
    setVerification(null);
    setVerifying(false);
    setStorageMessage("");
    setAssessmentStatus("");
    let ticket: string | undefined;
    if (returnTo) {
      try {
        const reply = await sendRun("start", { ...settings, mode });
        if (currentRun.current !== id) return;
        ticket = reply.ticket;
        if (!ticket) throw new Error();
      } catch (err) {
        if (currentRun.current !== id) return;
        setSearch({ ...initial, status: "error" });
        setError(err instanceof Error && /[가-힣]/.test(err.message) ? err.message
          : "연결을 확인한 뒤 평가 탭에서 넌스 찾기를 다시 열어 주세요.");
        return;
      }
    }
    try {
      const nextWorker = new Worker(new URL("./hashcash.worker.ts", import.meta.url), { type: "module" });
      worker.current = nextWorker;
      let currentSearch = initial;
      nextWorker.onmessage = (event: MessageEvent<HashcashWorkerResponse>) => {
        const update = event.data;
        if (currentRun.current !== id || update.runId !== id || worker.current !== nextWorker) return;
        const next: Search = {
          ...currentSearch,
          status: update.type === "progress" ? "running" : update.type,
          checked: update.checked, nonce: update.nonce, hash: update.hash, elapsedMs: update.elapsedMs,
          readyMs: update.readyMs, proofMs: update.proofMs, proofVerified: update.proofVerified,
          cleanupWarning: update.cleanupWarning,
          backend: update.backend ?? currentSearch.backend,
          deviceLabel: update.deviceLabel ?? currentSearch.deviceLabel,
          reason: update.reason ?? currentSearch.reason,
          cpuChecked: update.cpuChecked ?? currentSearch.cpuChecked,
          gpuChecked: update.gpuChecked ?? currentSearch.gpuChecked,
          initializing: update.initializing ?? false,
          winnerBackend: update.winnerBackend ?? currentSearch.winnerBackend,
          nativeJobId: update.nativeJobId ?? currentSearch.nativeJobId,
        };
        currentSearch = next;
        searchRef.current = next;
        setSearch(next);
        if (update.type !== "progress") {
          nextWorker.terminate();
          worker.current = null;
        }
        if (update.type === "error") setError(update.error || "계산을 마치지 못했습니다 다시 시작해 주세요");
        if (update.type === "found") {
          saveResult(next);
          void shareAssessmentResult(next, update.receipt);
        }
      };
      nextWorker.onerror = () => {
        if (currentRun.current !== id || worker.current !== nextWorker) return;
        stopNative(searchRef.current);
        nextWorker.terminate();
        worker.current = null;
        setSearch((previous) => previous?.id === id ? { ...previous, status: "error" } : previous);
        setError("브라우저에서 계산을 시작하지 못했습니다 최신 브라우저에서 다시 시도해 주세요");
      };
      nextWorker.postMessage({ type: "start", runId: id, settings, mode, ticket, preview: general });
    } catch {
      worker.current?.terminate();
      worker.current = null;
      setSearch({ ...initial, status: "error" });
      setError("브라우저에서 계산을 시작하지 못했습니다 HTTPS 주소에서 다시 접속해 주세요");
    }
  }

  function stop() {
    currentRun.current = "";
    stopNative(searchRef.current);
    worker.current?.terminate();
    worker.current = null;
    setSearch((previous) => previous?.status === "running" ? { ...previous, status: "stopped" } : previous);
  }

  async function verify() {
    if (!search?.nonce || !search.hash || search.status !== "found") return;
    const snapshot = search;
    setVerifying(true);
    setVerification(null);
    try {
      const hash = await proofHash(snapshot.settings.message, snapshot.nonce!);
      if (currentRun.current !== snapshot.id) return;
      const ok = hash === snapshot.hash && hash.startsWith("0".repeat(snapshot.settings.difficulty));
      setVerification({ ok, text: ok ? "SHA-256을 다시 계산했습니다. 해시와 목표 조건이 일치합니다."
        : "다시 계산한 해시가 일치하지 않습니다. 조건을 확인해 다시 탐색해 주세요." });
    } catch {
      if (currentRun.current === snapshot.id)
        setVerification({ok: false, text: "이 브라우저에서 SHA-256을 다시 계산하지 못했습니다."});
    } finally {
      if (currentRun.current === snapshot.id) setVerifying(false);
    }
  }

  function loadRecord(record: HistoryRecord) {
    if (active) return;
    setMessage(record.message);
    setDifficulty(record.difficulty);
    setStartNonce(record.startNonce);
    setParticipantName(record.participantName);
    setMode(record.requestedMode ?? "cpu");
    setError("");
    document.getElementById("nonce-message")?.focus();
  }

  const shownHash = search?.hash;
  const target = search?.settings.difficulty ?? difficulty;
  const leadingZeros = Math.min(target, shownHash?.match(/^0*/)?.[0].length ?? 0);
  const attempts = 16 ** difficulty;
  return (
    <div className="classroom-shell nonce-shell">
      <a className="skip-link" href="#nonce-main">넌스 찾기 본문으로 바로가기</a>
      <header className="classroom-header">
        <div><strong>블록체인 실습실 · 넌스 찾기</strong><p>숫자를 바꾸며 작업 증명 이해하기</p></div>
        {linkedAssessment ? (
          <nav className="team-navigation" aria-label="실습 모드">
            <a href="#nonce-main" aria-current="page">넌스 찾기</a>
          </nav>
        ) : <TeamNavigation hashcash />}
        <button ref={guideButton} className="secondary" type="button">실습 가이드</button>

        <label>화면 테마<select aria-label="화면 테마" value={preference} onChange={(event) => selectTheme(event.target.value as ThemePreference)}>
          <option value="system">시스템</option><option value="light">라이트</option><option value="dark">다크</option>
        </select></label>
      </header>
      {returnTo && <div ref={returnHost} className="guide-return-host" />}
      <main id="nonce-main" tabIndex={-1}>
        <section className="nonce-intro" aria-labelledby="nonce-title">
          <div className="nonce-title-row">
            <h1 id="nonce-title">넌스 찾기</h1>
            {general && <NonceViews />}
          </div>
          <p>메시지 뒤에 붙일 숫자를 ‘넌스’라고 합니다. 해시 앞에 목표 개수만큼 0이 나오면 성공입니다.</p>
          {linkedAssessment && <p>평가 화면에서 연 실습입니다. 지정한 조건에서 찾은 결과를 평가 탭으로 보냅니다.</p>}
          {linkedAssessment && <p id="nonce-progress" role="status">
            {assessmentTargets.map(d => <span key={d} data-verdict={progress[d] ?? "empty"}>
              난이도 {d} {verdictLabels[progress[d] ?? "empty"]}
            </span>)}
          </p>}
          <div className="nonce-formula"><span>메시지 + 넌스</span><span aria-hidden="true">→</span><strong>SHA-256</strong><span aria-hidden="true">→</span><code>000…</code></div>
        </section>
        <div className="nonce-workspace">
          <section className="panel nonce-settings" aria-labelledby="nonce-settings-title">
            <h2 id="nonce-settings-title">1 조건 입력</h2>
            <form onSubmit={(event) => { event.preventDefault(); start(); }}>
              <label htmlFor="nonce-message">메시지
                <textarea id="nonce-message"
                  aria-describedby="nonce-message-hint"
                  aria-invalid={wrongAssessmentMessage || undefined}
                  placeholder={linkedAssessment ? "설문에서 복사한 메시지를 여기에 붙여넣으세요" : undefined}
                  value={message} onChange={(event) => { setMessage(event.target.value); setError(""); }} rows={3} disabled={active} />
              </label>
              {linkedAssessment ? (
                <div id="nonce-message-hint" role="status">
                  {wrongAssessmentMessage
                    ? <p className="nonce-error">설문에서 지정한 메시지와 달라요. 원래 열어 둔 설문 탭에서 ‘사용할 메시지’를 다시 복사해 그대로 붙여넣으세요.</p>
                    : <small>설문 탭에서 ‘사용할 메시지’를 복사해 오세요.</small>}
                </div>
              ) : <small id="nonce-message-hint">공백과 줄바꿈도 그대로 계산합니다</small>}
              <label htmlFor="nonce-difficulty">목표 난이도<input id="nonce-difficulty" type="number" min={linkedAssessment ? 2 : 1} max={linkedAssessment ? 3 : 64} step={1} value={Number.isNaN(difficulty) ? "" : difficulty} onChange={(event) => setDifficulty(event.target.value === "" ? NaN : Number(event.target.value))} disabled={active} aria-invalid={invalidTarget || undefined} aria-describedby="nonce-difficulty-hint" /></label>
              <small id="nonce-difficulty-hint" className={invalidTarget ? "nonce-error" : undefined}>
                {linkedAssessment ? "평가에서는 난이도 2와 3을 한 번씩 실행하세요." : "해시 앞의 16진수 0 개수 · 처음에는 2~3을 추천합니다"}
              </small>
              <div className="nonce-target"><span>목표</span><code>{"0".repeat(Math.min(16, Math.max(0, Number.isFinite(difficulty) ? Math.trunc(difficulty) : 0)))}…</code><small>평균 {Number.isFinite(attempts) ? attempts < 1e9 ? decimalText(attempts) : attempts.toExponential(1) : "—"}회 계산</small></div>
              <label htmlFor="nonce-mode">연산 방식<select id="nonce-mode" value={mode} onChange={(event) => setMode(event.target.value as HashcashMode)} disabled={active} aria-describedby="nonce-mode-hint">
                <option value="auto">자동</option><option value="cpu">CPU</option><option value="gpu">GPU</option><option value="hybrid">CPU+GPU</option>
                {!returnTo && <optgroup label="PC 고급 모드"><option value="python-native">Python CPU+GPU · PC 전용</option><option value="c-native">C CPU+GPU · PC 전용</option></optgroup>}
              </select></label>
              <small id="nonce-mode-hint">{modeHints[mode]}</small>
              <details className="nonce-options" onToggle={(event) => setOptionsOpen(event.currentTarget.open)}><summary>추가 설정</summary>
                <label htmlFor="nonce-start">시작 넌스<input id="nonce-start" inputMode="numeric" value={startNonce} onChange={(event) => setStartNonce(event.target.value)} disabled={active} autoComplete="off" aria-invalid={invalidStart || undefined} aria-describedby={invalidStart ? "nonce-start-hint" : undefined} /></label>
                <label htmlFor="nonce-name">기록 이름<input id="nonce-name" value={participantName} maxLength={60} onChange={(event) => setParticipantName(event.target.value)} disabled={active} autoComplete="nickname" /></label>
              </details>
              {invalidStart && <p id="nonce-start-hint" role="alert" className="nonce-error">‘추가 설정’에서 시작 넌스를 0으로 바꾸세요.</p>}
              <div className="button-row nonce-actions">
                <button id="nonce-run" type="submit" disabled={active || recording || needsAssessmentMessage || invalidTarget || invalidStart}
                  aria-describedby={needsAssessmentMessage ? "nonce-message-hint" : invalidTarget ? "nonce-difficulty-hint" : invalidStart ? "nonce-start-hint" : undefined}>탐색 시작</button>
                <button type="button" className="secondary" onClick={stop} disabled={!active}>중지</button>
              </div>
              {error && <p className="nonce-error" role="alert">{error}</p>}
            </form>
            <p className="nonce-hint">난이도가 1 높아지면 평균 계산량은 16배가 됩니다. 같은 난이도라도 메시지에 따라 첫 정답의 위치가 달라집니다.</p>
            {general && difficulty >= 7 && <p className="nonce-hint nonce-load">오래 걸리거나 기기가 뜨거워질 수 있습니다. 먼저 <a href="/hashcash?view=research">성능 연구실</a>에서 30초씩 비교해 보세요.</p>}
          </section>
          <section className="panel nonce-observation" aria-labelledby="nonce-observation-title">
            <h2 id="nonce-observation-title">2 결과 확인</h2>
            <p className={`nonce-status ${(search?.status === "found" && !previousResult) || settling ? "nonce-success" : ""}`}
              data-phase={previousResult ? "previous" : settling ? "settling" : search?.status ?? "idle"} role="status" data-testid="nonce-status">
              {previousResult ? "이전 조건의 결과입니다. 변경한 조건으로 다시 탐색하세요."
                : settling ? "정답 발견 · 계산 횟수 집계 중" : search ? search.initializing && active ? "연산 장치 확인 중" : statuses[search.status] : "입력 후 시작하세요"}
            </p>
            <div className="nonce-engine" aria-label="실제 연산 장치">
              <div className="nonce-engine-heading"><strong data-testid="nonce-backend">{search?.backend ? backendLabels[search.backend] : active ? "연산 장치 확인 중" : "시작하면 연산 장치를 표시합니다"}</strong>{search?.deviceLabel && <span data-testid="nonce-device">{search.deviceLabel}</span>}</div>
              {search?.reason && <p role="status" data-testid="nonce-engine-reason">{search.reason}</p>}
              <div className="nonce-device-counts" aria-label="장치별 완료 계산"><span>CPU <strong data-testid="nonce-cpu-checked">{numberText(search?.cpuChecked ?? "0")}</strong>회</span><span>GPU <strong data-testid="nonce-gpu-checked">{numberText(search?.gpuChecked ?? "0")}</strong>회</span></div>
            </div>
            <dl className="nonce-metrics">
              <div><dt>계산한 횟수</dt><dd data-testid="nonce-checked">{numberText(search?.checked ?? "0")}<small>회</small></dd></div>
              <div><dt>경과 시간</dt><dd>{search && search.elapsedMs < 1000 ? decimalText(search.elapsedMs) : decimalText((search?.elapsedMs ?? 0) / 1000)}<small>{search && search.elapsedMs < 1000 ? "ms" : "초"}</small></dd></div>
              <div><dt>{general ? "평균 속도 · 준비 제외" : "평균 속도"}</dt><dd>{general ? decimalText(search ? hashRate(search) : 0)
                : search && search.elapsedMs > 0 ? decimalText(Number(search.checked) / search.elapsedMs * 1000) : "0"}<small>회/초</small></dd></div>
            </dl>
            {general && active && !settling && search && search.settings.difficulty >= 7 && hashRate(search) > 0 &&
              <p className="nonce-estimate">현재 속도 기준 평균 {expectedTime(search.settings.difficulty, hashRate(search))} · 남은 시간은 예측할 수 없습니다.</p>}
            {linkedAssessment && search?.status === "found" && progress[search.settings.difficulty] === "verified" && (
              <p className="survey-evidence-callout"><strong>설문에 기록</strong>아래 넌스와 SHA-256 해시, 위쪽의 계산한 횟수를 확인하세요.</p>
            )}
            <div className={`nonce-proof ${search?.status === "found" || settling ? "nonce-proof-found" : ""}`}>
              <span>{search?.status === "found" || settling ? "발견한 넌스" : "최근 계산한 넌스"}</span>
              <strong data-testid="nonce-value">{search?.nonce ?? "—"}</strong>
              <span>SHA-256 해시</span>
              <code data-testid="nonce-hash">{shownHash ? <><mark>{shownHash.slice(0, leadingZeros)}</mark>{shownHash.slice(leadingZeros)}</> : "계산하면 64자리 해시가 여기에 표시됩니다"}</code>
            </div>
            {general && search && (settling || search.status === "found") &&
              <NonceTiming sample={search} done={search.status === "found"} />}
            {search?.cleanupWarning && <p role="alert" className="nonce-error">정답은 검증됐지만 PC 작업 종료 중 문제가 생겨 집계가 불완전할 수 있습니다.</p>}
            {search?.status === "found" && <div className="nonce-result">
              <p>앞의 0이 {search.settings.difficulty}개 이상인 해시를 찾았습니다</p>
              {general && search.nonce && <p className="nonce-explain">{explainAttempts(search.settings,
                search.nonce, search.checked, search.cpuChecked, search.gpuChecked, !!search.nativeJobId)}</p>}
              {search.winnerBackend && <p>{backendLabels[search.winnerBackend]}에서 유효한 넌스를 발견했습니다</p>}
              <p className="nonce-input-proof">계산한 입력 <code>{JSON.stringify(search.settings.message)} + "{search.nonce}"</code></p>
              <button className="secondary" onClick={() => void verify()} disabled={verifying}>
                {verifying ? "다시 계산 중" : previousResult ? "이전 결과 다시 검증" : "해시 다시 검증"}</button>
              {verification && <div className="nonce-verified">
                <p role="status" data-testid="nonce-verification">{previousResult && "이전 결과 · "}{verification.text}</p>
                {general && verification.ok && !previousResult &&
                  <a href="/hashcash?view=research">연산 방식 비교하기</a>}
              </div>}
            </div>}
            {storageMessage && <p role="status" className="nonce-storage-message">{storageMessage}</p>}
            {assessmentStatus && <p role="status" className="nonce-storage-message">{assessmentStatus}</p>}
            {(!general || !search || search.status !== "found") && <p className="nonce-hint">GPU는 여러 넌스를 한 번에 확인합니다. CPU와 GPU가 함께 계산하면 더 큰 넌스에서 먼저 답을 발견할 수도 있습니다.</p>}
          </section>
        </div>
        <section className="panel nonce-history" aria-labelledby="nonce-history-title" data-testid="nonce-history">
          <h2 id="nonce-history-title">찾은 기록</h2>
          <p className="nonce-hint">최근 결과 50개를 이 브라우저에 저장합니다 다른 기기나 공동 실습 장부에는 저장되지 않습니다</p>
          {history.length === 0 ? <p className="nonce-empty">조건에 맞는 넌스를 찾으면 여기에 기록됩니다</p> : <ol>
            {history.map((record) => <li key={record.id} data-testid="nonce-history-record">
              <div className="nonce-record-heading"><strong>{record.participantName} · 난이도 {record.difficulty}</strong><time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time></div>
              <p className="nonce-record-message">{record.message || "(빈 메시지)"}</p>
              <p>넌스 <strong>{record.nonce}</strong> · {numberText(record.checked)}회 계산</p>
              <p className="nonce-record-engine">{backendLabels[record.backend ?? "cpu"]}{record.deviceLabel ? ` · ${record.deviceLabel}` : ""}</p>
              {general && record.proofMs !== undefined && <NonceTiming sample={record} done />}
              <code>{record.hash}</code>
              {!linkedAssessment && <button className="secondary" onClick={() => loadRecord(record)} disabled={active}>결과 조건 불러오기</button>}
            </li>)}
          </ol>}
        </section>
        <details className="panel nonce-native-info">
          <summary>Python·C 모드</summary>
          <p>연산 방식의 PC 고급 모드에서 선택합니다 블록체인 실습실을 PC에서 실행하고 CUDA·네이티브 엔진이 준비된 경우에만 Python·C 연산을 사용합니다</p>
          <p>무료 온라인 주소나 지원하지 않는 기기에서는 브라우저 CPU로 자동 전환합니다 별도 설치 없이 GPU를 쓰려면 일반 GPU·CPU+GPU 모드를 선택하세요 실제 연산 장치와 전환 이유는 결과에 표시됩니다</p>
        </details>
      </main>
    </div>
  );
}
