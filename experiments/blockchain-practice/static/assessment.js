import { learningReview } from "./assessment-review.js";

const phases = [
  { key: "pre", name: "사전 평가", minutes: 5 },
  { key: "task1", name: "거래·채굴", minutes: 10 },
  { key: "task2", name: "변조·복구", minutes: 10 },
  { key: "nonce", name: "넌스 찾기", minutes: 10 },
  { key: "post", name: "사후 평가", minutes: 5 },
  { key: "submitted", name: "제출 완료" },
];
const outcomes = [
  ["independent", "독립 완료"],
  ["assisted", "도움 후 완료"],
  ["incomplete", "미완료"],
];
const usabilityItems = [
  "다음에 누를 메뉴나 버튼을 쉽게 찾을 수 있었다.",
  "화면 안내와 사진이 실습을 따라가는 데 도움이 됐다.",
  "화면에 나온 결과의 의미를 이해하기 쉬웠다.",
];
const introGuideItem = "실습 안내를 보고 다음에 무엇을 해야 할지 알 수 있었다.";
const afterAction = "새 탭에서 실습한 뒤 이 평가 탭에 결과를 적으세요. 확인하지 못한 항목은 비워 둘 수 있습니다.";
const nonceMessage = "mini-bitcoin-nonce-study-01";
const $ = (id) => document.getElementById(id);
const code = $("assessment-main").dataset.code;
const statusArea = $("assessment-status");
const issueArea = $("assessment-issue");
const dialog = $("assessment-submit");
const preDialog = $("assessment-pre-confirm");
const state = {
  round: null,
  session: null,
  draft: null,
  localAvailable: true,
  pending: null,
  saveTimer: 0,
  clock: 0,
  busy: false,
  conflict: null,
  retryMessage: "",
};
let activeCue, recordsObserver, readinessRequest;
let tamperReadiness = null;
const firstTaskEvidenceKey = () => "blockchain-assessment-basic:" + state.session?.id + ":task1";
const cueSteps = new Set();
const cueKey = (step) => `assessment-cue:${state.session?.id}:${step}`;
function reached(step) {
  const key = cueKey(step);
  try { return cueSteps.has(key) || sessionStorage.getItem(key) === "1"; }
  catch { return cueSteps.has(key); }
}
function markReached(step) {
  const key = cueKey(step);
  cueSteps.add(key);
  try { sessionStorage.setItem(key, "1"); } catch { /* cueSteps keeps the current tab usable. */ }
}


function node(tag, attrs = {}, ...children) {
  const result = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) result.setAttribute(name, value);
  result.append(...children);
  return result;
}

function paragraph(text, className = "") {
  return node("p", className ? { class: className } : {}, text);
}

function action(label, handler, secondary = true) {
  const button = node("button", { type: "button" }, label);
  if (secondary) button.classList.add("secondary");
  button.addEventListener("click", handler);
  return button;
}

function setStatus(message, stateName = "") {
  if (statusArea.textContent !== message) statusArea.textContent = message;
  statusArea.dataset.state = stateName;
}

function errorText(result, fallback) {
  if (typeof result?.message === "string") return result.message;
  if (typeof result?.error === "string" && /[가-힣]/u.test(result.error)) return result.error;
  return fallback;
}

async function request(path, method = "GET", data) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    const options = {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    };
    if (data !== undefined) {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify(data);
    }
    const response = await fetch(path, options);
    const result = await response.json().catch(() => ({}));
    return { ...result, ok: response.ok && result.ok === true, httpStatus: response.status };
  } catch {
    return { ok: false, httpStatus: 0 };
  } finally {
    window.clearTimeout(timeout);
  }
}

function sessionRequest() {
  return request("/assessment/api/session?" + new URLSearchParams({ code }));
}

function emptyUsability(value) {
  return {
    ratings: Array.from({ length: 3 }, (_, index) => value?.ratings?.[index] ?? null),
    stuck: String(value?.stuck ?? ""),
    help: String(value?.help ?? ""),
  };
}

function nonceResult(value) {
  return {
    nonce: String(value?.nonce ?? ""),
    hash: String(value?.hash ?? ""),
    attempts: String(value?.attempts ?? ""),
  };
}

function normalize(data, session) {
  if (session.phase === "pre" || session.phase === "post") {
    const answers = Array.from({ length: 6 }, (_, index) => String(data?.answers?.[index] ?? ""));
    const assessment = { answers };
    if (session.question_version === "intro" || session.question_version === "advanced") {
      assessment.choices = Array.from({ length: 6 }, (_, index) => String(data?.choices?.[index] ?? ""));
    }
    if (session.phase === "pre") return assessment;
    return {
      ...assessment,
      usability: {
        basic: emptyUsability(data?.usability?.basic),
        nonce: emptyUsability(data?.usability?.nonce),
      },
    };
  }
  const outcome = data?.outcome ?? "";
  const help = String(data?.help ?? "");
  if (session.phase === "task1") {
    return { outcome, pending: String(data?.pending ?? ""), confirmed: String(data?.confirmed ?? ""), help };
  }
  if (session.phase === "task2") {
    return {
      outcome, failure: String(data?.failure ?? ""), failure_reason: String(data?.failure_reason ?? ""), recovery: String(data?.recovery ?? ""),
      help, prepared: session.data?.prepared === true,
    };
  }
  if (session.phase === "nonce") return { outcome, d2: nonceResult(data?.d2), d3: nonceResult(data?.d3), help };
  return {};
}

function storageKey() {
  return "blockchain-assessment-draft:" + state.round.id + ":" + state.session.id;
}

function readLocal() {
  try {
    return JSON.parse(localStorage.getItem(storageKey()));
  } catch {
    state.localAvailable = false;
    return null;
  }
}

function persistLocal() {
  if (!state.session || !state.localAvailable) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify({
      phase: state.session.phase,
      revision: state.session.revision,
      data: state.draft,
    }));
  } catch {
    state.localAvailable = false;
  }
}

function clearLocal(savedPhase, savedData) {
  const cache = readLocal();
  if (cache?.phase !== savedPhase || !same(cache.data, savedData)) return;
  try {
    localStorage.removeItem(storageKey());
  } catch {
    state.localAvailable = false;
  }
}

function same(first, second) {
  return JSON.stringify(first) === JSON.stringify(second);
}

function dirty() {
  return !same(state.draft, normalize(state.session.data, state.session));
}

function canWrite() {
  return Boolean(state.round?.open && state.session && state.session.phase !== "submitted" && !state.conflict);
}

function scheduleSave() {
  window.clearTimeout(state.saveTimer);
  state.saveTimer = window.setTimeout(() => void saveDraft(), 650);
}

function updateDraft(edit) {
  if (!canWrite() || state.busy) return;
  edit(state.draft);
  persistLocal();
  setStatus(state.localAvailable ? "이 기기에 임시 저장됨 · 서버 저장 대기" : "서버 저장 대기", "pending");
  updateNonceProof();
  refreshSurveyCue();
  updateControls();
  scheduleSave();
}

function requestData() {
  return {
    code, phase: state.session.phase, revision: state.session.revision,
    data: structuredClone(state.draft),
  };
}

function updateControls() {
  const disabled = !canWrite() || state.busy;
  const fields = $("assessment-fields");
  if (fields) fields.disabled = disabled;
  const next = $("assessment-next");
  const needsOutcome = Boolean($("assessment-outcome-group")) && !outcomes.some(([value]) => state.draft.outcome === value);
  if (next) next.disabled = disabled || needsOutcome;
  const hint = $("assessment-next-hint");
  if (hint) hint.hidden = !needsOutcome;
  for (const id of ["assessment-first-tamper", "assessment-retry-tamper"]) {
    const button = $(id)?.querySelector("button");
    if (button) button.disabled = disabled || tamperReadiness !== "ready";
  }
}

function summarizeDraft(phase, draft, questions = []) {
  if (phase === "pre" || phase === "post") {
    const answers = draft.answers.map((answer, index) => {
      const question = questions[index];
      const title = `${index + 1}. ${question?.text ?? "문항"}`;
      if (!draft.choices) return `${title}\n${answer || "(미응답)"}`;
      const id = draft.choices[index];
      const choice = question?.choices?.find((item) => item.id === id);
      const selected = choice?.text ?? (id ? `선택지 ${id}` : "(선택하지 않음)");
      return answer ? `${title}\n${selected}\n이유 ${answer}` : `${title}\n${selected}`;
    });
    if (phase === "post") {
      for (const [mode, label] of [["basic", "기초 실습"], ["nonce", "넌스 찾기"]]) {
        const values = draft.usability[mode];
        answers.push(`${label}\n평점: ${values.ratings.map((value) => value ?? "-").join(", ")}\n막힌 부분: ${values.stuck}\n도움: ${values.help}`);
      }
    }
    return answers.join("\n\n");
  }
  const copy = { ...draft };
  delete copy.prepared;
  return JSON.stringify(copy, null, 2);
}

function showIssue() {
  issueArea.replaceChildren();
  issueArea.hidden = !state.conflict && !state.retryMessage && state.round?.open !== false;
  if (issueArea.hidden) return;
  if (state.round?.open === false) {
    issueArea.append(paragraph("진행자가 평가를 마감했습니다. 저장된 진행 상태를 확인할 수 있습니다."));
  }
  if (state.retryMessage) {
    issueArea.append(paragraph(state.retryMessage));
    if (canWrite() && dirty()) {
      issueArea.append(action("저장 다시 시도", () => void saveDraft()));
    }
  }
  if (!state.conflict) return;
  const { latest, phase, local, questions } = state.conflict;
  if (state.round.open) {
    issueArea.append(paragraph(latest?.phase === phase
      ? "다른 화면에서 이 단계의 응답을 저장했습니다. 어떤 응답으로 계속할지 선택하세요."
      : "다른 화면에서 다음 단계로 진행했습니다. 이 탭에서 작성한 내용은 아래에서 복사할 수 있습니다."));
  }
  if (local) {
    const copy = node("textarea", { readonly: "", rows: "5", "aria-label": "이 탭의 미반영 초안" });
    copy.value = summarizeDraft(phase, local, questions);
    issueArea.append(node("details", {}, node("summary", {}, "이 탭의 초안 보기"), copy));
  }
  if (!latest || !state.round.open) {
    if (!latest) issueArea.append(action("서버 상태 다시 확인", () => void refreshConflict()));
    return;
  }
  const choices = node("div", { class: "assessment-actions" },
    action("서버 응답으로 계속", () => resolveConflict(false)));
  if (latest.phase === phase && phase !== "submitted") {
    choices.append(action("이 탭 응답으로 계속", () => resolveConflict(true)));
  }
  issueArea.append(choices);
}

function rememberConflict(latest, phase, local, questions) {
  state.conflict = { latest, phase, local, questions };
  state.retryMessage = "";
  setStatus("응답 확인 필요", "error");
  showIssue();
  updateControls();
}

async function refreshConflict() {
  const current = state.conflict;
  const response = await sessionRequest();
  if (!response.ok || !response.session || state.conflict !== current) return;
  state.round = response.round;
  rememberConflict(response.session, current.phase, current.local, current.questions);
}

function resolveConflict(keepLocal) {
  const { latest, phase, local } = state.conflict;
  if (!keepLocal) clearLocal(phase, local);
  state.conflict = null;
  state.session = latest;
  state.draft = normalize(keepLocal ? local : latest.data, latest);
  if (keepLocal) persistLocal();
  renderStage(true);
  if (keepLocal) scheduleSave();
}

function handleWriteError(reply, fallback) {
  if (reply.code === "ROUND_CLOSED") {
    state.round.open = false;
    if (dirty()) rememberConflict(reply.session, state.session.phase, structuredClone(state.draft), state.session.questions);
    setStatus("평가 마감", "error");
  } else if (reply.httpStatus === 409) {
    rememberConflict(reply.session, state.session.phase, structuredClone(state.draft), state.session.questions);
    if (!reply.session) void refreshConflict();
  } else {
    state.retryMessage = errorText(reply, fallback);
    setStatus(state.localAvailable ? "이 기기에 초안 유지 · 서버 저장 확인 필요" : "서버 저장 확인 필요", "error");
  }
  showIssue();
  updateControls();
}

function saveDraft() {
  if (state.pending) return state.pending;
  if (!canWrite() || !dirty()) return Promise.resolve(true);
  const sending = requestData();
  setStatus("서버에 저장 중", "pending");
  state.pending = request("/assessment/api/draft", "PUT", sending).then((reply) => {
    if (!reply.ok) {
      handleWriteError(reply, "서버에 연결하지 못했습니다. 연결을 확인한 뒤 다시 저장하세요.");
      return false;
    }
    state.session = reply.session;
    state.retryMessage = "";
    updateNonceProof();
    if (state.session.phase === "nonce") refreshSurveyCue();
    if (dirty()) {
      persistLocal();
      setStatus("서버 저장 대기", "pending");
      scheduleSave();
    } else {
      clearLocal(sending.phase, sending.data);
      setStatus("서버에 저장됨", "saved");
    }
    showIssue();
    return true;
  }).finally(() => {
    state.pending = null;
  });
  return state.pending;
}

function restoreSession(session, focusStage = false) {
  state.session = session;
  state.draft = normalize(session.data, session);
  state.conflict = null;
  state.retryMessage = "";
  $("assessment-load").hidden = true;
  $("assessment-workspace").hidden = false;
  const cache = readLocal();
  if (cache?.data) {
    const samePhase = cache.phase === session.phase;
    const cachedDraft = samePhase ? normalize(cache.data, session) : cache.data;
    if (samePhase && same(cachedDraft, state.draft)) {
      clearLocal(cache.phase, cache.data);
    } else if (samePhase && cache.revision === session.revision && state.round.open) {
      state.draft = cachedDraft;
      scheduleSave();
    } else {
      state.conflict = { latest: session, phase: cache.phase, local: cachedDraft, questions: samePhase ? session.questions : undefined };
    }
  }
  renderStage(focusStage);
}

function field(labelText, value, handler, options = {}) {
  const { long = true, maxLength = 1000, numeric = false, rows = 3, id = "", placeholder = "" } = options;
  const input = node(long ? "textarea" : "input", { maxlength: String(maxLength) });
  if (id) input.id = id;
  if (placeholder) input.placeholder = placeholder;
  if (long) input.rows = rows;
  else input.type = "text";
  if (options.digest) {
    input.spellcheck = false;
    input.autocapitalize = "off";
    input.addEventListener("input", () => {
      if (/\s/.test(input.value)) input.value = input.value.replace(/\s/g, "");
    });
  }
  if (numeric) input.inputMode = "numeric";
  input.autocomplete = "off";
  input.value = value;
  input.addEventListener("input", () => updateDraft((draft) => handler(draft, input.value)));
  return node("label", { class: "assessment-field" }, labelText, input);
}

function helpField() {
  return field("받은 도움 또는 막힌 부분 (선택)", state.draft.help, (draft, value) => {
    draft.help = value;
  });
}

function radio(name, value, text, selected, onChange, required = false) {
  const input = node("input", { type: "radio", name, value: String(value) });
  input.checked = selected === value;
  input.required = required;
  input.addEventListener("change", () => {
    if (input.checked) updateDraft((draft) => onChange(draft, value));
  });
  return node("label", { class: "assessment-option" }, input, text);
}

function optionalRadios(name, choices, selected, onChange, clearLabel, stacked = false) {
  const options = choices.map(([value, label]) =>
    radio(name, value, label, selected, (draft, next) => {
      onChange(draft, next);
      clear.hidden = false;
    }));
  const clear = action("선택 지우기", () => {
    for (const label of options) label.querySelector("input").checked = false;
    updateDraft((draft) => onChange(draft, null));
    clear.hidden = true;
    options[0].querySelector("input").focus();
  });
  if (clearLabel) clear.setAttribute("aria-label", clearLabel);
  clear.hidden = !choices.some(([value]) => value === selected);
  return node("div", { class: "assessment-options" + (stacked ? " assessment-options-stacked" : "") }, ...options, clear);
}

function outcomeField() {
  const options = node("div", { class: "assessment-options" }, ...outcomes.map(([value, label]) =>
    radio("outcome", value, label, state.draft.outcome, (draft, next) => { draft.outcome = next; }, true)));
  return node("div", {id:"assessment-outcome-frame",class:"assessment-result-frame"},
    node("fieldset", { id:"assessment-outcome-group", class:"assessment-box",
    "aria-describedby":"assessment-outcome-instruction" },
    node("legend", {}, "실습 결과"),
    node("p", {id:"assessment-outcome-instruction", class:"assessment-note"},
      "아래 결과 중 하나를 선택하면 ‘다음 단계’ 버튼이 활성화됩니다."),
    paragraph("실제로 마친 범위에 맞게 답해 주세요. 화면 안내만 이용했다면 ‘독립 완료’, 사람의 도움을 받았다면 ‘도움 후 완료’, 끝내지 못했다면 ‘미완료’를 선택하세요.", "assessment-note"),
    options));
}

function questionFields() {
  const questions = state.session.questions ?? [];
  const saveAnswer = (index) => (draft, value) => { draft.answers[index] = value; };
  return questions.map((question, index) => {
    const number = index + 1;
    const title = `${number}. ${question.text}`;
    const answer = state.draft.answers[index] ?? "";
    if (!state.draft.choices || !question.choices?.length) {
      return node("div", { class: "assessment-question" },
        field(title, answer, saveAnswer(index), { maxLength: 1500 }));
    }
    const choices = question.choices.map(({ id, text }) => [id, text]);
    const optionGroup = optionalRadios("assessment-question-" + question.id, choices, state.draft.choices[index],
      (draft, value) => { draft.choices[index] = value ?? ""; }, `${number}번 문항 선택 지우기`, true);
    const options = node("fieldset", { class: "assessment-question assessment-box" }, node("legend", {}, title), optionGroup);
    if (question.reason) options.append(field("이유 (선택)", answer, saveAnswer(index), { maxLength: 1500 }));
    return options;
  });
}

function pointTo(control) {
  if (!control?.matches("button, a[href]") || activeCue === control) return control;
  activeCue?.classList.remove("manual-action-target");
  activeCue?.querySelector(":scope > .manual-action-arrow")?.remove();
  activeCue = control;
  control.classList.add("manual-action-target");
  control.prepend(node("span", {class:"manual-action-arrow", "aria-hidden":"true"}, "➜"));
  return control;
}

function refreshSurveyCue() {
  const phase = state.session?.phase;
  let target, highlightOutcome = false, highlightRecords = false;
  if (phase === "task1") {
    const finished = reached("basic-finished");
    const entry = $("assessment-open-basic");
    if (entry) {
      const label = finished || reached("task1-opened") ? "채굴 실습 다시 열기" : "채굴 실습 열기";
      if (entry.lastChild.textContent !== label) entry.lastChild.textContent = label;
    }
    const status = $("assessment-basic-return-note");
    if (status) status.hidden = !finished;
    if (!finished && !state.draft.outcome) target = entry;
    else if (!state.draft.outcome) {
      highlightOutcome = reached("basic-records");
      highlightRecords = !highlightOutcome;
    }
  } else if (phase === "task2") {
    const first = $("assessment-first-tamper");
    const launcher = first?.querySelector("button");
    if (launcher) {
      const label = reached("task2-opened") || state.draft.prepared ? "변조 실습 다시 열기" : "변조 실습 열기";
      if (launcher.lastChild.textContent !== label) launcher.lastChild.textContent = label;
    }
    const recovery = $("assessment-mining-required");
    if (recovery) recovery.hidden = !["blocked","error"].includes(tamperReadiness);
    const status = $("assessment-mining-status");
    if (status) status.hidden = tamperReadiness !== null;
    const explanation = $("assessment-mining-explanation");
    if (explanation) explanation.textContent = tamperReadiness === "error"
      ? "채굴 기록을 확인하지 못했어요. 연결을 확인한 뒤 다시 확인해 주세요."
      : "변조할 송금이 아직 블록에 없습니다. 거래·채굴에서 20코인 송금을 블록에 기록하고 돌아오세요. 끝내기 어렵다면 아래에서 ‘미완료’를 선택할 수 있어요.";
    if ($("assessment-repair-mining")) $("assessment-repair-mining").hidden = tamperReadiness !== "blocked";
    if ($("assessment-refresh-mining")) $("assessment-refresh-mining").hidden = tamperReadiness !== "error";
    if (!state.draft.outcome) {
      if (tamperReadiness === "blocked") target = $("assessment-repair-mining");
      else if (tamperReadiness === "error") target = $("assessment-refresh-mining");
      else if (tamperReadiness === "ready" && first && !first.hidden) target = launcher;
      else if (tamperReadiness === "ready") highlightOutcome = true;
    }
  } else if (phase === "nonce") {
    const resultReady = nonceResultsReady();
    const entry = $("assessment-open-nonce");
    if (entry) {
      const label = reached("nonce-opened") || resultReady ? "넌스 찾기 다시 열기 (새 탭)" : "넌스 찾기 열기 (새 탭)";
      if (entry.lastChild.textContent !== label) entry.lastChild.textContent = label;
    }
    if (!state.draft.outcome) {
      if (resultReady) highlightOutcome = true;
      else if (!reached("nonce-opened")) target = $(reached("nonce-copied") ? "assessment-open-nonce" : "assessment-copy-nonce");
    }
  }
  $("assessment-outcome-frame")?.classList.toggle("assessment-outcome-highlight", highlightOutcome);
  $("assessment-records")?.classList.toggle("assessment-outcome-highlight", highlightRecords);
  if (target || ["pre","post"].includes(phase) ||
      (["task1","task2","nonce"].includes(phase) && state.draft.outcome)) {
    pointTo(target ?? $("assessment-next"));
  } else if (activeCue) {
    activeCue.classList.remove("manual-action-target");
    activeCue.querySelector(":scope > .manual-action-arrow")?.remove();
    activeCue = null;
  }
}

function taskHelp(phase) {
  const tips = {
    task1: [
      ["50코인만 보여요. 20코인은 어디에 입력하나요?",
        "50코인은 각 지갑의 시작 금액이에요. ‘채굴’에서 먼저 ‘연속 실행’으로 지급을 확정하세요. 그다음 ‘거래·서명’의 ‘송금액’에 20을 입력하세요."],
      ["송금이 끝났는지 어떻게 알 수 있나요?",
        "서명한 거래를 제출하고 한 번 더 채굴하세요. ‘지갑’에서 보낸 쪽이 30코인, 받은 쪽이 70코인이면 송금이 반영됐어요."],
    ],
    task2: [
      ["변조 뒤 빨간 ×가 떴어요. 잘못한 건가요?",
        "Node B의 송금액을 바꾼 뒤 검사에 빨간 ×가 뜨면 변조를 찾아낸 거예요. ‘실패 이유’를 읽고 ‘다른 노드와 동기화’를 누르세요."],
      ["복구가 끝났는지 어떻게 확인하나요?",
        "‘노드·동기화’에서 Node B에 ‘체인 유효’가 표시되고 Node A와 B의 마지막 블록 해시가 같으면 복구된 거예요. 활동 기록 파일(JSON)을 열 필요 없이 ‘설문으로 돌아가기’를 누르세요."],
    ],
    nonce: [
      ["메시지를 복사하지 않고 실습을 열었어요.",
        "실습 탭은 그대로 두세요. 이 설문 탭의 ‘사용할 메시지’ 아래에서 ‘메시지 복사’를 누르고, 열린 실습 탭의 ‘메시지’ 칸에 그대로 붙여넣으세요."],
      ["난이도 2와 3의 시도 횟수가 같아도 되나요?",
        "네. GPU는 여러 넌스를 한꺼번에 계산해요. 같은 묶음에서 답을 찾으면 넌스가 달라도 시도 횟수는 같을 수 있어요. 난이도별로 따로 탐색한 뒤 두 곳 모두 ‘실행 기록 확인 완료’가 뜨는지 보세요."],
    ],
  };
  return (tips[phase] ?? []).map(([question, answer]) =>
    node("details", { class: "assessment-task-help" }, node("summary", {}, question), paragraph(answer)));
}

function taskGuide(title, steps) {
  return node("section", { class: "assessment-box" }, node("h2", {}, title),
    node("ol", {}, ...steps.map((step) => node("li", {}, step))),
    ...taskHelp(state.session.phase));
}

function openPracticeTab() {
  // Open while the browser is still handling the click, before any network wait.
  const tab = window.open("about:blank", "_blank");
  if (tab && tab !== window) {
    tab.name = "assessment-practice-popup";
    tab.opener = null;
    return tab;
  }
  state.retryMessage = "브라우저에서 새 탭을 열지 못했습니다. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.";
  showIssue();
  issueArea.tabIndex = -1;
  issueArea.focus();
  return null;
}

async function checkTamperReadiness() {
  if (state.session?.phase !== "task2" || !canWrite()) return;
  const participant = state.session.id;
  if (readinessRequest?.participant === participant) return readinessRequest.promise;
  const current = {participant};
  readinessRequest = current;
  current.promise = request("/assessment/lab/readiness?" + new URLSearchParams({code})).then(result => {
    if (state.session?.id !== participant || state.session.phase !== "task2" || readinessRequest !== current) return;
    tamperReadiness = !result.ok ? "error" : result.ready ? "ready" : "blocked";
    refreshSurveyCue();
    updateControls();
  }).finally(() => {
    if (readinessRequest === current) readinessRequest = null;
  });
  return current.promise;
}

async function launchLab(kind, retry = false) {
  if (!canWrite() || state.busy) return;
  if (state.session.phase === "task2" && kind !== "repair" && tamperReadiness !== "ready") return;
  const tab = openPracticeTab();
  if (!tab) return;
  tab.document.title = "평가용 기초 실습";
  tab.document.body.textContent = "기초 실습을 여는 중입니다.";
  state.busy = true;
  updateControls();
  window.clearTimeout(state.saveTimer);
  let opened = false;
  try {
    let saved = await saveDraft();
    if (saved && canWrite() && dirty()) saved = await saveDraft();
    if (!canWrite() || (!saved && !state.localAvailable)) return;
    const result = await request("/assessment/lab/" + kind, "POST", { code });
    if (result.ok && typeof result.url === "string" && result.url.startsWith("/assessment/lab/basic?")) {
      state.retryMessage = "";
      if (!tab.closed) {
        const destination = new URL(result.url, window.location.origin);
        if (retry && state.session.phase === "task2") destination.searchParams.set("retry", "1");
        tab.location.replace(destination.href);
        opened = true;
        if (kind !== "repair" && ["task1","task2"].includes(state.session.phase)) {
          markReached(state.session.phase + "-opened");
          refreshSurveyCue();
        }
      }
      showIssue();
    } else if (result.code === "ASSESSMENT_MINING_REQUIRED") {
      tamperReadiness = "blocked";
      refreshSurveyCue();
    } else if (result.httpStatus === 409) {
      handleWriteError(result);
    } else {
      state.retryMessage = errorText(result, "실습을 열지 못했습니다. 평가의 연결 상태를 확인한 뒤 다시 시도하세요.");
      showIssue();
    }
  } finally {
    if (!opened && !tab.closed) tab.close();
    state.busy = false;
    updateControls();
    if (kind === "repair") void checkTamperReadiness();
  }
}

function taskFields(phase) {
  if (phase === "task1") {
    const open = action("채굴 실습 열기", () => {
      if (reached("basic-finished") && !window.confirm("기초 실습은 이미 끝났습니다. 설문 아래에서 실습 기록을 확인하고 다음 단계로 갈 수 있어요. 그래도 실습을 다시 여시겠어요?")) return;
      void launchLab("open");
    }, false);
    open.id = "assessment-open-basic";
    open.setAttribute("aria-describedby", "assessment-basic-launch-note");
    return [
      taskGuide("20코인 송금을 블록에 기록하기", [
        "‘지갑’ 탭에서 지갑 두 개를 만드세요. 50코인은 각 지갑에 자동 지급되는 시작 코인입니다.",
        "‘채굴’ 탭에서 ‘보상을 받을 지갑’이 ‘Node A 채굴자’이고 ‘목표 난이도’가 2인지 확인하세요. ‘연속 실행’을 눌러 각 지갑의 시작 코인 50개를 확정하세요.",
        "‘거래·서명’ 탭에서 첫 지갑을 ‘보내는 지갑’, 둘째 지갑을 ‘받는 지갑’으로 고르세요. 실제로 보낼 금액은 20코인입니다. ‘송금액’을 20으로 두고 ‘거래 작성 → 개인키로 서명 → 검증·제출’ 순서로 누르세요.",
        "‘거래 대기열’ 탭에서 20코인 송금을, ‘지갑’ 탭에서 채굴 전 확정 잔액을 확인하세요.",
        "‘채굴’에서 ‘연속 실행’을 다시 눌러 송금을 블록에 기록하세요. 채굴 결과의 ‘블록 검증 결과 보기’에서 거래와 검사 결과를 볼 수 있습니다.",
        "‘지갑’에서 보낸 지갑 30코인, 받은 지갑 70코인을 확인한 뒤 ‘설문으로 돌아가기’를 누르세요. 여기서 ‘실습 결과’를 선택하고 ‘다음 단계’를 누르면 ‘변조 실습 열기’가 나옵니다.",
      ]),
      node("p", {id:"assessment-basic-return-note", class:"assessment-callout", hidden:"", role:"status"}, "기초 실습을 완료했어요. 아래에서 채굴 대기열과 두 지갑의 잔액을 확인한 뒤, ‘실습 결과’를 선택하고 ‘다음 단계’를 누르세요."),
      node("div", { class: "assessment-actions" }, open),
      node("p", {id:"assessment-basic-launch-note",class:"assessment-note"},
        "실습은 새 탭에서 열립니다. 기록은 빈 입력칸에 자동으로 채워지고, 결과를 확인하면 가이드에 ‘설문으로 돌아가기’가 표시됩니다."),
      node("section", {id:"assessment-records", class:"assessment-box assessment-form", "aria-labelledby":"assessment-record-heading"},
        node("h2", {id:"assessment-record-heading"}, "실습 기록 확인"),
        paragraph("채굴 전 대기열과 두 지갑의 잔액을 확인한 뒤, 아래 ‘실습 결과’에서 해당하는 항목을 선택하세요.", "assessment-note"),
        field("채굴 전 대기열과 두 지갑의 잔액", state.draft.pending, (draft, value) => { draft.pending = value; }, {id:"auto-pending"}),
        field("블록 반영 여부와 채굴 후 두 지갑의 잔액", state.draft.confirmed, (draft, value) => { draft.confirmed = value; }, {id:"auto-confirmed"})),
      outcomeField(), helpField(),
    ];
  }
  const open = action("변조 실습 열기", () => void launchLab("open"), false);
  const reopen = action("변조 실습 다시 열기", () => void launchLab("open", true), false);
  const repair = action("거래·채굴 다시 열기", () => void launchLab("repair"), false);
  repair.id = "assessment-repair-mining";
  const refresh = action("채굴 기록 다시 확인", () => void checkTamperReadiness());
  refresh.id = "assessment-refresh-mining";
  open.setAttribute("aria-describedby", "assessment-tamper-launch-note");
  reopen.setAttribute("aria-describedby", "assessment-tamper-launch-note");
  const links = node("div", { class: "assessment-actions", id:"assessment-first-tamper" }, open);
  const retry = node("div", { class:"assessment-actions", id:"assessment-retry-tamper", hidden:"" }, reopen);
  return [
    taskGuide("변조 실패와 동기화로 복구 확인하기", [
      "관찰 노드를 Node B로 바꾸고 변조 대상이 두 지갑 사이의 20코인 송금인지 확인하세요. 채굴 보상은 바꾸지 않습니다.",
      "‘내용만 변경’으로 설정되어 있는지 확인하고 금액을 20이 아닌 양의 정수로 바꾸세요. ‘대상 확인 후 변조’를 누르고 실패한 검사와 이유를 읽으세요.",
      "‘다른 노드와 동기화’를 누르세요. ‘노드·동기화’에서 Node B의 체인 유효 여부와 Node A와 B의 끝 블록 해시를 비교하세요.",
    ]),
    links,
    node("p", {id:"assessment-mining-status",class:"assessment-note",role:"status"}, "거래·채굴 기록을 확인하고 있어요."),
    node("section", {id:"assessment-mining-required",class:"assessment-callout",hidden:""},
      node("p", {id:"assessment-mining-explanation",role:"status"}), repair, refresh),
    node("p", {id:"assessment-tamper-launch-note",class:"assessment-note"}, afterAction),
    field("변조 뒤 실패한 검사", state.draft.failure, (draft, value) => { draft.failure = value; }, {id:"auto-failure", placeholder:"검사 결과를 확인하지 못했다면 비워두셔도 됩니다."}),
    field("왜 실패했나요? 한 문장으로 적어 주세요.", state.draft.failure_reason, (draft, value) => { draft.failure_reason = value; },
      {placeholder:"잘 모르겠다면 비워두거나, 실습을 다시 열어 확인해 보세요.", id:"assessment-failure-reason"}),
    paragraph("왜 실패했는지 아직 모르겠다면 비워두셔도 됩니다. 다시 보고 싶다면 변조 실습을 열어 확인하세요.", "assessment-note"),
    retry,
    field("동기화 뒤 Node A와 B의 비교 결과", state.draft.recovery, (draft, value) => { draft.recovery = value; }, {id:"auto-recovery", placeholder:"비교 결과를 확인하지 못했다면 비워두셔도 됩니다."}),
    outcomeField(), helpField(),
  ];
}

function nonceResultFields(difficulty) {
  const key = "d" + difficulty;
  const restore = action("내 실습 결과 적용", () => {
    const result = state.session.nonce_results?.[difficulty];
    if (!result) return;
    updateDraft((draft) => {
      draft[key] = nonceResult(result);
      for (const [name, value] of Object.entries(draft[key])) $(key + "-" + name).value = value;
    });
    $("assessment-proof-" + difficulty).focus();
  });
  restore.id = "assessment-restore-" + difficulty;
  restore.hidden = true;
  return node("fieldset", { class: "assessment-box" }, node("legend", {}, "난이도 " + difficulty),
    field("찾은 넌스", state.draft[key].nonce, (draft, value) => { draft[key].nonce = value; },
      { long: false, numeric: true, maxLength: 32, id: key + "-nonce" }),
    field("SHA-256 해시", state.draft[key].hash, (draft, value) => { draft[key].hash = value; },
      { digest: true, maxLength: 64, id: key + "-hash" }),
    field("시도 횟수", state.draft[key].attempts, (draft, value) => { draft[key].attempts = value; },
      { long: false, numeric: true, maxLength: 32, id: key + "-attempts" }),
    node("div", { class: "assessment-verdict", role: "status", "aria-atomic": "true" },
      node("strong", { id: "assessment-proof-" + difficulty, tabindex: "-1" }),
      node("span", { id: "assessment-execution-" + difficulty })),
    restore,
  );
}

function nonceTransferKey(difficulty) {
  return "blockchain-assessment-nonce:" + state.session.id + ":" + difficulty;
}

function basicTransferKey() {
  return "blockchain-assessment-basic:" + state.session.id + ":" + state.session.phase;
}

function receiveBasicResults() {
  const phase = state.session?.phase;
  if (!(phase === "task1" || phase === "task2") || !canWrite() || state.busy) return;
  let record;
  try { record = JSON.parse(localStorage.getItem(basicTransferKey()) ?? "null"); }
  catch { return; }
  if (!record || typeof record !== "object") return;
  if (phase === "task1" && typeof record.confirmed === "string" && record.confirmed && record.confirmed.length <= 1000)
    markReached("basic-finished");
  if (phase === "task2" && record.failure && record.recovery) {
    const retry = $("assessment-retry-tamper");
    const first = $("assessment-first-tamper");
    if (retry) retry.hidden = false;
    if (first) first.hidden = true;
  }
  for (const k of phase === "task1" ? ["pending","confirmed"] : ["failure","recovery"]) {
    if (state.draft[k] || typeof record[k] !== "string" || !record[k] || record[k].length > 1000) continue;
    updateDraft((draft) => {
      draft[k] = record[k];
      const input = $("auto-" + k);
      if (input) input.value = record[k];
    });
  }
  refreshSurveyCue();
}

let nonceProgress = {};
let nonceSync = Promise.resolve();
function receiveNonceResults(refresh = false) {
  if (state.session?.phase !== "nonce" || !canWrite() || state.busy) return;
  nonceSync = nonceSync.then(() => syncNonceResults(refresh));
}

async function syncNonceResults(refresh) {
  if (state.pending) await state.pending;
  if (state.session?.phase !== "nonce" || !canWrite() || state.busy) return;
  const transfers = new Map();
  for (const difficulty of [2, 3]) {
    const storage = nonceTransferKey(difficulty);
    let result, raw;
    try {
      raw = localStorage.getItem(storage);
      if (!raw) continue;
      result = JSON.parse(raw);
    } catch {
      continue;
    }
    const { nonce, hash, attempts } = nonceResult(result);
    if (!/^(0|[1-9]\d{0,19})$/.test(nonce) || !/^[0-9a-f]{64}$/.test(hash)
        || !hash.startsWith("0".repeat(difficulty)) || !/^[1-9]\d{0,31}$/.test(attempts)) continue;
    transfers.set(storage, raw);
    const slot = "d" + difficulty;
    const draft = state.draft[slot];
    // A different manual proof must stay together rather than be mixed with this result.
    const different = (draft.nonce && draft.nonce !== nonce) || (draft.hash && draft.hash !== hash);
    const fields = different ? [] : Object.entries({ nonce, hash, attempts }).filter(([name]) => !draft[name]);
    if (fields.length) {
      updateDraft((data) => {
        for (const [name, value] of fields) {
          data[slot][name] = value;
          const input = $(slot + "-" + name);
          if (input) input.value = value;
        }
      });
    }
  }
  if (transfers.size && dirty()) {
    window.clearTimeout(state.saveTimer);
    if (!await saveDraft()) return;
  } else if (transfers.size || refresh) {
    // A repeat run can add evidence without changing any answer or revision.
    const before = state.session;
    const reply = await request("/assessment/api/session?code=" + encodeURIComponent(code));
    const current = reply.session;
    if (!reply.ok || state.session !== before || state.busy || !canWrite() ||
        current?.id !== before.id || current.revision < before.revision) return;
    if (current.revision > before.revision) {
      if (dirty() || state.pending) return;
      restoreSession(current);
    } else {
      before.nonce_execution = current.nonce_execution;
      before.nonce_results = current.nonce_results;
      updateNonceProof();
      refreshSurveyCue();
    }
  }
  // Leave unacknowledged transfers for the next reconnect or tab activation.
  try {
    for (const [key, raw] of transfers) {
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
    }
  } catch { /* The server retains the answer and the participant's run. */ }
}

function updateNonceProof(reported) {
  if (state.session?.phase !== "nonce") return;
  const progress = {};
  for (const number of [2, 3]) {
    const element = $("assessment-proof-" + number);
    if (!element) continue;
    const key = "d" + number;
    const current = state.draft[key];
    const stored = state.session.data?.[key];
    const execution = $("assessment-execution-" + number);
    const same = (result) => ["nonce", "hash", "attempts"].every(k => current[k] === result?.[k]);
    const proof = (reported ?? state.session.proof)?.[number];
    const status = !current.nonce || !current.hash ? "empty"
      : !same(stored) && !reported ? "pending"
      : !proof ? "invalid"
      : same(stored) && state.session.nonce_execution?.[number] ? "verified" : "answer";
    const recent = state.session.nonce_results?.[number];
    const recoverable = recent && !same(recent) && !["verified", "pending"].includes(status);
    const [label, hint] = {
      empty: ["결과 대기", "실습 탭에서 난이도 " + number + " 탐색을 시작하세요."],
      pending: ["서버 확인 대기", "저장이 끝나면 판정이 표시됩니다."],
      invalid: ["입력값 불일치", "넌스와 해시가 맞지 않거나 해시 앞의 0이 부족합니다. 난이도 " + number + " 결과를 확인하세요."],
      answer: ["정답 확인 · 실행 기록 미확인", "해시는 맞지만 일치하는 실행 기록이 없습니다. 실습 탭에서 난이도 " + number + "를 다시 탐색하세요."],
      verified: ["실행 기록 확인 완료", "넌스와 해시, 시도 횟수가 내 실습 기록과 일치합니다."],
    }[status];
    const detail = recoverable ? "직접 쓴 값은 유지했습니다. 아래 버튼을 누르면 세 칸을 최근 실습 결과로 바꿉니다." : hint;
    $("assessment-restore-" + number).hidden = !recoverable;
    element.parentElement.dataset.verdict = progress[number] = status;
    if (element.textContent !== label) element.textContent = label;
    if (execution.textContent !== detail) execution.textContent = detail;
  }
  nonceProgress = progress;
  try {
    if (canWrite()) localStorage.setItem("blockchain-assessment-nonce-progress-v2:" + state.session.id, JSON.stringify(progress));
  } catch { /* The visible proof labels and server-side validation still work. */ }
}

function nonceResultsReady() {
  return [2, 3].every(d => nonceProgress[d] === "verified");
}

function nonceFields() {
  const message = node("input", {
    id: "assessment-nonce-message", type: "text", readonly: "", spellcheck: "false",
  });
  message.value = nonceMessage;
  const copyStatus = node("p", { class: "assessment-note", role: "status" });
  const copy = action("메시지 복사", async () => {
    try {
      await navigator.clipboard.writeText(message.value);
      copyStatus.textContent = "메시지를 복사했습니다.";
    } catch {
      message.focus();
      message.select();
      copyStatus.textContent = "메시지를 선택했습니다. 복사 메뉴 또는 Ctrl+C로 복사한 뒤 넌스 찾기를 열어 주세요.";
    }
    markReached("nonce-copied");
    refreshSurveyCue();
  });
  copy.id = "assessment-copy-nonce";
  const link = node("a", {
    href: "/hashcash?" + new URLSearchParams({ assessment: state.session.id, assessmentRound: code }),
    id: "assessment-open-nonce", target: "_blank", rel: "noopener noreferrer", class: "assessment-button",
  }, "넌스 찾기 열기 (새 탭)");
  link.addEventListener("click", (event) => {
    event.preventDefault();
    if (!canWrite() || state.busy) return;
    const finished = nonceResultsReady();
    if (reached("nonce-opened") || finished) {
      const waiting = [2, 3].some(d => nonceProgress[d] === "pending");
      const message = waiting
        ? "서버가 넌스 결과를 확인하고 있어요. 판정이 표시되기 전에 새 탭으로 다시 여시겠어요?"
        : finished
        ? "넌스 실습 결과가 이미 있어요. 아래 결과를 확인하고 다음 단계로 갈 수 있습니다. 그래도 넌스 찾기를 다시 여시겠어요?"
        : "넌스 찾기를 이미 열었어요. 열려 있는 실습 탭에서 계속할 수 있습니다. 그래도 새 탭으로 다시 여시겠어요?";
      if (!window.confirm(message)) return;
    }
    const tab = openPracticeTab();
    if (!tab) return;
    state.retryMessage = "";
    showIssue();
    tab.location.replace(link.href);
    markReached("nonce-opened");
    refreshSurveyCue();
  });
  return [
    taskGuide("난이도 두 가지를 같은 조건으로 실행하기", [
      "아래 메시지를 복사해 실습 탭의 ‘메시지’ 칸에 붙여넣고, 시작 넌스를 0으로 설정하세요. 실습 탭의 메시지 칸은 처음에 비어 있습니다.",
      "난이도 2나 3 중 하나를 골라 탐색하세요. 어느 쪽부터 해도 됩니다. 확인한 결과는 이 탭의 해당 입력칸에 자동으로 채워집니다.",
      "아직 하지 않은 난이도로 바꿔 한 번 더 탐색한 뒤 두 난이도의 결과가 채워졌는지 확인하세요.",
    ]),
    node("div", { class: "assessment-box assessment-form" },
      node("label", { class: "assessment-field" }, "사용할 메시지", message),
      node("div", { class: "assessment-actions" }, copy),
      copyStatus),
    node("div", { class: "assessment-actions" }, link),
    paragraph("빈 입력칸만 자동으로 채웁니다. 결과가 보이지 않으면 직접 적을 수 있고, 끝내지 못했다면 ‘미완료’를 선택할 수 있습니다.", "assessment-note"),
    node("div", { class: "assessment-results" }, nonceResultFields(2), nonceResultFields(3)),
    outcomeField(), helpField(),
  ];
}

function usabilityFields(mode, title) {
  const data = state.draft.usability[mode];
  const current = state.session.question_version !== "original";
  return node("section", { class: "assessment-box assessment-form" },
    node("h2", {}, title),
    paragraph("1 전혀 그렇지 않다 · 2 그렇지 않다 · 3 보통 · 4 그렇다 · 5 매우 그렇다", "assessment-scale"),
    ...usabilityItems.map((text, index) => {
      const choices = [1, 2, 3, 4, 5].map((value) => [value, String(value)]);
      const guide = index === 1;
      if (guide) choices.push([0, current ? "안내를 보지 않음" : "보지 않음"]);
      const options = optionalRadios(mode + "-rating-" + index, choices, data.ratings[index],
        (draft, next) => { draft.usability[mode].ratings[index] = next; });
      return node("fieldset", { class: "assessment-box" }, node("legend", {}, current && guide ? introGuideItem : text), options);
    }),
    field("어느 화면에서 막혔나요? (선택)", data.stuck, (draft, value) => { draft.usability[mode].stuck = value; }),
    field(current ? "그때 어떤 안내나 도움이 필요했나요? (선택)" : "어떤 도움을 받았나요? (선택)",
      data.help, (draft, value) => { draft.usability[mode].help = value; }),
  );
}

function populateClock(minutes) {
  const element = node("div", { class: "assessment-clock", role: "timer" });
  const start = Number(state.session.phase_started_at ?? state.session.started_at);
  function tick() {
    if (!(start > 0)) {
      element.textContent = `권장 시간 ${minutes}분`;
      return;
    }
    const elapsed = Math.max(0, Math.floor((Date.now() - start) / 1000));
    const time = Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");
    element.textContent = `경과 ${time} · 권장 ${minutes}분`;
  }
  tick();
  state.clock = window.setInterval(tick, 1000);
  return element;
}

function renderProgress(index) {
  const items = phases.map(({ name }, position) => {
    const label = node("li", {}, node("span", { class: "assessment-step-number", "aria-hidden": "true" },
      position < index ? "✓" : String(position + 1)), name);
    if (position === index) label.setAttribute("aria-current", "step");
    if (position < index) label.dataset.complete = "";
    return label;
  });
  $("assessment-progress").replaceChildren(node("ol", {}, ...items));
}

function finishNote(phase) {
  if (phase === "post") return "작성한 답안과 선택한 의견을 함께 제출합니다.";
  return "다음 단계로 넘어가면 이 단계의 응답은 수정할 수 없습니다.";
}

function openSubmitDialog() {
  const { answers, choices } = state.draft;
  const written = answers.filter((answer) => answer.trim()).length;
  const reasons = state.session.questions
    ?.filter(({ reason }, index) => reason && answers[index]?.trim()).length ?? 0;
  const summary = choices
    ? `선택지에 응답한 문항 ${choices.filter(Boolean).length}/6개, 이유를 작성한 문항 ${reasons}/2개입니다.`
    : `사후 평가 6문항 중 ${written}개를 작성했습니다.`;
  $("assessment-submit-summary").textContent = summary + " 빈 칸은 비워 둔 상태로 제출됩니다.";
  dialog.returnValue = "";
  dialog.showModal();
  dialog.scrollTop = 0;
}

function renderStage(focusStage = false) {
  window.clearInterval(state.clock);
  recordsObserver?.disconnect();
  activeCue = null;
  const { phase, nickname } = state.session;
  if (phase !== "task2") { tamperReadiness = null; readinessRequest = null; }
  const index = phases.findIndex((item) => item.key === phase);
  const page = phases[index];
  $("assessment-round").textContent = state.round.title;
  $("assessment-participant").textContent = nickname;
  renderProgress(index);
  const title = node("h1", { id: "assessment-stage-title", tabindex: "-1" }, page.name);
  const region = $("assessment-stage");
  region.replaceChildren(title);
  if (phase === "submitted") {
    region.append(paragraph("설문이 끝났어요. 응답이 제출됐고, 이제 이 탭을 닫아도 돼요."));
    if (state.session.submitted_at) {
      const submitted = new Intl.DateTimeFormat("ko-KR", {
        dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul",
      }).format(new Date(state.session.submitted_at));
      region.append(paragraph("제출 시각 " + submitted, "assessment-note"));
    }
    region.append(learningReview(state.session.review, node));
    region.append(node("a", {href:"/", class:"assessment-optional-link"}, "자유 실습 열기 · 선택"));
    setStatus("제출 완료", "saved");
  } else {
    region.append(populateClock(page.minutes));
    const fields = node("fieldset", { id: "assessment-fields", class: "assessment-fields" });
    if (phase === "pre" || phase === "post") {
      const directions = state.draft.choices
        ? "실습 화면과 안내를 닫고 문항마다 하나를 골라 주세요. 이유를 묻는 문항은 한 문장으로 적어 주세요. 모르는 항목은 비워 둘 수 있습니다."
        : "실습 화면과 안내를 닫고 아는 만큼 직접 적어 주세요. 답을 모르면 비워 둘 수 있습니다.";
      fields.append(paragraph(directions, "assessment-description"), ...questionFields());
    }
    if (phase === "task1" || phase === "task2") fields.append(...taskFields(phase));
    if (phase === "nonce") fields.append(...nonceFields());
    if (phase === "post") fields.append(usabilityFields("basic", "기초 실습 사용 경험"), usabilityFields("nonce", "넌스 찾기 사용 경험"));
    const form = node("form", { class: "assessment-form" }, fields, node("div", { class: "assessment-finish" },
      paragraph(finishNote(phase), "assessment-note"),
      node("p", {id:"assessment-next-hint", class:"assessment-note", hidden:""},
        "위의 ‘실습 결과’에서 하나를 선택한 뒤 다음 단계로 넘어가세요."),
      node("button", { id: "assessment-next", type: "button" }, phase === "post" ? "제출 확인" : "다음 단계")));
    form.querySelector("#assessment-next").addEventListener("click", () => {
      if (!canWrite() || state.busy || !form.reportValidity()) return;
      if (phase === "pre") {
        preDialog.returnValue = "";
        preDialog.showModal();
      } else if (phase === "post") openSubmitDialog();
      else void advance();
    });
    form.addEventListener("submit", (event) => event.preventDefault());
    region.append(form);
    updateNonceProof();
    if (state.conflict) setStatus("응답 확인 필요", "error");
    else if (!state.round.open) setStatus("평가 마감", "error");
    else if (dirty()) setStatus("초안 복원됨 · 서버 저장 대기", "pending");
    else setStatus("서버 응답 불러옴", "saved");
  }
  showIssue();
  updateControls();
  receiveNonceResults();
  receiveBasicResults();
  refreshSurveyCue();
  const confirmed = $("auto-confirmed");
  if (phase === "task1" && confirmed && typeof IntersectionObserver === "function" && !reached("basic-records")) {
    const onSeen = () => { markReached("basic-records"); recordsObserver?.disconnect(); refreshSurveyCue(); };
    confirmed.addEventListener("focus", onSeen, {once:true});
    recordsObserver = new IntersectionObserver(entries => {
      if (reached("basic-finished") && entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= .5)) onSeen();
    }, {threshold:.5});
    recordsObserver.observe(confirmed);
  }
  if (phase === "task2") void checkTamperReadiness();
  if (focusStage) title.focus();
}

async function advance() {
  if (!canWrite() || state.busy) return;
  state.busy = true;
  updateControls();
  window.clearTimeout(state.saveTimer);
  if (state.pending) await state.pending;
  window.clearTimeout(state.saveTimer);
  if (canWrite() && state.session.phase === "nonce" && state.draft.outcome !== "incomplete") {
    // Verify the actual values, including manual edits made just before this click.
    const saved = await saveDraft();
    const missing = [2, 3].filter(d => nonceProgress[d] === "answer");
    if (!saved || !canWrite() || (missing.length &&
        [2, 3].every(d => ["answer", "verified"].includes(nonceProgress[d])) &&
        !window.confirm("난이도 " + missing.join(", ") + "의 정답은 맞지만 실행 기록이 확인되지 않았습니다.\n확인을 누르면 실행 미확인으로 남습니다. 실습 결과를 다시 확인하려면 취소하세요."))) {
      state.busy = false;
      updateControls();
      if (saved && missing.length) $("assessment-proof-" + missing[0])?.focus();
      return;
    }
  }
  if (canWrite()) {
    const sending = requestData();
    setStatus("현재 단계 제출 중", "pending");
    const reply = await request("/assessment/api/advance", "POST", sending);
    if (reply.ok) {
      clearLocal(sending.phase, sending.data);
      state.busy = false;
      restoreSession(reply.session, true);
      return;
    }
    handleWriteError(reply, "응답을 제출하지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.");
    if (reply.proof) updateNonceProof(reply.proof);
    issueArea.setAttribute("tabindex", "-1");
    issueArea.focus();
  }
  state.busy = false;
  updateControls();
}

function renderJoin() {
  const title = $("assessment-load-title");
  const info = $("assessment-load-status");
  title.textContent = state.round.title;
  if (!state.round.open) {
    info.textContent = "진행자가 평가를 마감했습니다.";
    return;
  }
  info.textContent = "별명으로 참여합니다. 진행자는 응답과 실습 기록을 학습 평가에 사용합니다. 넌스 찾기는 난이도별 탐색 범위, CPU·GPU 계산 횟수와 실행 시간도 저장합니다.";
  const nickname = node("input", { type: "text", maxlength: "24", required: "", autocomplete: "nickname" });
  const experience = node("select", { required: "" },
    node("option", { value: "" }, "선택하세요"),
    node("option", { value: "none" }, "해 본 적 없음(추천)"),
    node("option", { value: "some" }, "해 본 적 있음(난이도 상)"));
  const join = node("button", { type: "submit" }, "동의하고 참여");
  const form = node("form", { id: "assessment-join", class: "assessment-form" },
    node("label", { class: "assessment-field" }, "별명", nickname),
    node("label", { class: "assessment-field" }, "블록체인 실습 경험", experience),
    paragraph("이름·학번 대신 별명을 써 주세요. 같은 브라우저에서 이 주소를 열면 작성하던 단계로 돌아올 수 있습니다.", "assessment-note"),
    join);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!nickname.value.trim() || join.disabled) return;
    join.disabled = true;
    join.textContent = "참여 연결 중";
    const result = await request("/assessment/api/join", "POST", {
      code, nickname: nickname.value.trim(), experience: experience.value,
    });
    if (result.ok && result.session) {
      state.round = result.round ?? state.round;
      restoreSession(result.session, true);
      return;
    }
    if (result.code === "ROUND_CLOSED") {
      state.round.open = false;
      form.remove();
      info.textContent = "진행자가 평가를 마감했습니다.";
      return;
    }
    info.textContent = errorText(result, "참여할 수 없습니다. 연결을 확인한 뒤 다시 시도하세요.");
    join.disabled = false;
    join.textContent = "동의하고 참여";
  });
  $("assessment-load").append(form);
}

async function loadAssessment() {
  $("assessment-retry").hidden = true;
  const info = $("assessment-load-status");
  if (!code) {
    info.textContent = "진행자가 공유한 평가 링크를 열어 주세요.";
    return;
  }
  info.textContent = "평가를 불러오는 중입니다.";
  const response = await sessionRequest();
  if (!response.ok || !response.round) {
    info.textContent = errorText(response, "평가를 불러올 수 없습니다. 연결 상태와 초대 링크를 확인해 주세요.");
    $("assessment-retry").hidden = false;
    return;
  }
  state.round = response.round;
  if (response.session) restoreSession(response.session);
  else renderJoin();
}

$("assessment-retry").addEventListener("click", () => void loadAssessment());
preDialog.addEventListener("close", () => {
  if (preDialog.returnValue === "advance" && state.session?.phase === "pre") void advance();
});
dialog.addEventListener("close", () => {
  if (dialog.returnValue === "submit") void advance();
});
window.addEventListener("online", () => {
  if (canWrite()) void saveDraft();
  receiveNonceResults(true);
});
window.addEventListener("storage", (event) => {
  if (state.session && event.key === basicTransferKey() && event.newValue) receiveBasicResults();
  if (state.session?.phase === "task2" && event.key === firstTaskEvidenceKey() && event.newValue)
    void checkTamperReadiness();
  if (state.session?.phase === "nonce"
      && [2, 3].some((difficulty) => event.key === nonceTransferKey(difficulty))) receiveNonceResults(!event.newValue);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && canWrite() && !state.busy) void saveDraft();
  if (document.visibilityState === "visible") { receiveNonceResults(true); receiveBasicResults(); void checkTamperReadiness(); }
});
window.addEventListener("focus", () => void checkTamperReadiness());
void loadAssessment();
