const get = (id) => document.getElementById(id);
const state = {
  rounds: [], round: null, responses: [], deleted: [], rubric: [], picked: null, detailKey: null,
  dirty: false, loading: false, scoreVersion: 0, loadId: 0, responseAction: false, deleteTarget: null,
};
const root = "/assessment/api/admin";
const phases = { pre: "사전 평가", task1: "송금·채굴", task2: "변조·복구", nonce: "넌스 찾기", post: "사후 평가", submitted: "제출 완료" };
const outcomes = { independent: "독립 완료", assisted: "도움 후 완료", incomplete: "미완료" };
const taskNames = { task1: "송금·채굴", task2: "변조·복구", nonce: "넌스 찾기" };
const items = ["다음 버튼 찾기", "실습 안내", "결과 이해"];
const questionSets = {
  intro: { label: "입문형", guideLabel: "실습 안내" },
  advanced: { label: "심화형", guideLabel: "실습 안내" },
  original: { label: "기존 자유응답형", guideLabel: "안내와 사진" },
};
const topics = ["대기와 확정", "작업증명", "체인 연결", "전자서명", "해시 재검증", "Bitcoin과의 차이"];
const modes = [
  { key: "basic", name: "기초 실습", min: 0, max: 4, tasks: ["task1", "task2"] },
  { key: "nonce", name: "넌스 찾기", min: 4, max: 6, tasks: ["nonce"] },
];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function request(path, method = "GET", body) {
  const response = await fetch(root + path, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    const failure = new Error(data.error || "서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.");
    failure.code = data.code;
    failure.currentRound = data.round;
    failure.currentResponse = data.response;
    throw failure;
  }
  return data;
}

function status(message, error = false, id = "status") {
  const node = get(id);
  node.textContent = message;
  node.classList.toggle("error", error);
}

function showLogin() {
  get("login").hidden = false;
  get("dashboard").hidden = true;
  get("signout").hidden = true;
  for (const id of ["people", "details", "mode-stats", "totals", "deleted-people", "stage-rows",
    "stage-overview", "stage-highlight"]) get(id).replaceChildren();
  get("stage-progress").open = false;
  get("stage-audience").value = "all";
  if (get("delete-dialog").open) get("delete-dialog").close();
  state.responses = [];
  state.deleted = [];
  state.rubric = [];
  state.detailKey = null;
  get("password").focus();
}

function showDashboard() {
  get("login").hidden = true;
  get("dashboard").hidden = false;
  get("signout").hidden = false;
}

function showError(error, where) {
  if (error.code === "ADMIN_REQUIRED") {
    state.dirty = false;
    showLogin();
    status("운영자 로그인이 필요합니다.", true, "login-status");
    return;
  }
  status(error.message || "연결을 확인한 뒤 다시 시도하세요.", true, where);
}

function displayRound() {
  const choice = get("round");
  choice.replaceChildren(...state.rounds.map((round) => {
    const option = element("option", round.title + (round.open ? "" : " · 마감"));
    option.value = round.id;
    return option;
  }));
  choice.value = state.round?.id ?? "";
  choice.disabled = !state.round;
  get("sharing").hidden = !state.round;
  get("results").hidden = !state.round;
  if (!state.round) {
    get("export").disabled = true;
    get("export-operator").disabled = true;
    return;
  }
  get("join-url").value = new URL("/assessment/join/" + encodeURIComponent(state.round.code), location.origin).href;
  const toggle = get("round-toggle");
  toggle.dataset.action = state.round.open ? "close" : "reopen";
  toggle.textContent = state.round.open ? "회차 마감" : "회차 다시 열기";
}

function syncRound(round) {
  if (state.round?.id !== round.id) return;
  const changed = state.round.open !== round.open;
  state.round = round;
  if (changed) {
    state.rounds = state.rounds.map((row) => row.id === round.id ? round : row);
    displayRound();
  }
}

function average(numbers) {
  return numbers.length ? (numbers.reduce((sum, x) => sum + x, 0) / numbers.length).toFixed(2) : "—";
}

function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const midpoint = Math.floor(sorted.length / 2);
  if (!sorted.length) return "—";
  return ((sorted[midpoint] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2).toFixed(1);
}

function scoreFor(row, phase, mode) {
  const values = (row.score?.[phase] ?? []).slice(mode.min, mode.max);
  if (values.length !== mode.max - mode.min || !values.every(Number.isInteger)) return null;
  return values.reduce((sum, score) => sum + score, 0);
}

function submitted() {
  return state.responses.filter((row) => row.phase === "submitted");
}

function questionVersion(row) {
  return Object.hasOwn(questionSets, row.question_version) ? row.question_version : "original";
}

function meter(label, value, max) {
  const bar = element("meter");
  bar.setAttribute("aria-label", label);
  bar.min = 0;
  bar.max = max;
  bar.value = value;
  return bar;
}

function addStat(list, label, value, bar = null) {
  const item = element("div");
  const result = element("dd", value);
  if (bar) {
    item.classList.add("with-meter");
    result.prepend(bar);
  }
  item.append(element("dt", label), result);
  list.append(item);
}

function timeFor(row, task) {
  const value = row.durations?.[task];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function taskStarted(row, task) {
  return !!row.records?.[task]?.outcome || timeFor(row, task) !== null;
}

function runLabel(row, difficulty, detail = false) {
  if (!row.nonce_execution) return "기록 수집 전";
  const run = row.nonce_execution[difficulty];
  if (!run) return "실행 미확인";
  if (!detail) return "실행 확인";
  return `실행 확인 · CPU ${run.cpu}회 · GPU ${run.gpu}회 · 기기 보고 ${run.elapsed_ms}ms`;
}

function evidenceLabel(row, task) {
  const value = row.verified?.[task];
  if (typeof value !== "boolean") return "기록 없음";
  return value ? "확인" : "미확인";
}

function addScoreStats(block, mode, rows, version) {
  const { label } = questionSets[version];
  const pairs = rows.map((row) => [scoreFor(row, "pre", mode), scoreFor(row, "post", mode)])
    .filter(([pre, post]) => pre !== null && post !== null);
  const maximum = (mode.max - mode.min) * 2;
  const group = element("div", null, "score-group");
  group.dataset.questionVersion = version;
  group.append(element("p", `${label} · 채점된 대응 표본 ${pairs.length}명 · ${maximum}점 만점`, "secondary"));
  const pre = average(pairs.map(([before]) => before));
  const post = average(pairs.map(([, after]) => after));
  const change = average(pairs.map(([before, after]) => after - before));
  group.append(element("p", "사전 " + pre + " / 사후 " + post + " / 변화 " + change, "averages"));
  if (pairs.length) {
    const chart = element("div", null, "score-bars");
    chart.append(element("span", "사전"), meter(mode.name + " " + label + " 사전 평균", pre, maximum),
      element("span", "사후"), meter(mode.name + " " + label + " 사후 평균", post, maximum));
    group.append(chart);
  }
  block.append(group);
}

// A phrase may refer to several stages. Count mentions once per person and
// stage, and never repeat unredacted comments in aggregate statistics.
const stageKeywords = {
  basic: [
    ["지갑·시작 코인", /지갑|50코인|시작코인|초기지급/],
    ["송금·서명", /송금|서명|20코인|거래대기|대기열/],
    ["채굴", /채굴|난이도|작업증명/],
    ["변조·검증", /변조|위조|검증|연결검사|해시비교/],
    ["동기화·복구", /동기화|복구|복원|체인교체/],
  ],
  nonce: [
    ["메시지 입력", /메[시세]지|복사|붙여넣|복붙|원문|공백/],
    ["난이도·시작 넌스", /난이도|시작[넌논]스|시작값/],
    ["탐색 실행", /탐색|실행|중지|시작버튼|모드|cpu|gpu/i],
    ["결과·재검증", /해시|검증|결과|시도횟수|자동입력/],
  ],
};

function addStageMentions(block, mode, complete) {
  const comments = complete.map((row) => row.records?.post?.usability?.[mode.key]?.stuck?.replace(/\s+/gu, ""))
    .filter(Boolean);
  block.append(element("h3", "막힌 화면에서 언급한 단계"));
  if (!comments.length) {
    block.append(element("p", "막힌 화면 응답 없음", "note"));
    return;
  }
  const counts = stageKeywords[mode.key].map(([stage, pattern]) => [stage, comments.filter((text) => pattern.test(text)).length])
    .filter(([, count]) => count).sort((a, b) => b[1] - a[1]);
  const unmatched = comments.filter((text) => !stageKeywords[mode.key].some(([, pattern]) => pattern.test(text))).length;
  const mentions = element("dl", null, "stats stage-mentions");
  for (const [stage, count] of counts) {
    addStat(mentions, stage, count + "명", meter(mode.name + " " + stage + " 언급 인원", count, comments.length));
  }
  block.append(element("p", "자유 응답 " + comments.length + "명 중 단어로 분류한 인원이에요. 한 사람이 여러 단계에 포함될 수 있어요.", "secondary"), mentions);
  if (unmatched) block.append(element("p", "관련 단어 없음 · " + unmatched + "명", "secondary"));
}

function statsFor(mode, complete) {
  const block = element("section", null, "card");
  block.append(element("h2", mode.name));
  const versionRows = Object.keys(questionSets).map((version) => [version, complete.filter((row) => questionVersion(row) === version)]);
  for (const [version, rows] of versionRows) {
    if (version !== "original" || rows.length) addScoreStats(block, mode, rows, version);
  }
  const tasks = element("dl", null, "stats");
  for (const task of mode.tasks) {
    const rows = complete.filter((row) => taskStarted(row, task));
    const passed = rows.filter((row) => row.records?.[task]?.outcome === "independent").length;
    const helped = rows.filter((row) => row.records?.[task]?.outcome === "assisted").length;
    const times = rows.map((row) => timeFor(row, task)).filter((time) => time !== null);
    const over = times.filter((time) => time > 600).length;
    addStat(tasks, taskNames[task] + " · 자기보고 " + rows.length + "명", `독립 ${passed} · 도움 ${helped} · 미완료 ${rows.length - passed - helped}`);
    if (task !== "nonce") {
      const recorded = rows.filter((row) => typeof row.verified?.[task] === "boolean");
      const verified = recorded.filter((row) => row.verified[task]).length;
      addStat(tasks, taskNames[task] + " · 수행 기록", recorded.length
        ? `기록 ${recorded.length}명 중 ${verified}명 확인` : "기록 없음");
    }
    addStat(tasks, "경과 중앙값 · " + times.length + "명", times.length ? `${median(times)}초 · 권장 시간 초과 ${over}명` : "미측정");
    if (task === "task2") addStat(tasks, "준비된 체인으로 시작", rows.filter((row) => row.prepared).length + "명");
    if (task === "nonce") addStat(tasks, "난이도 2·3 해시 조건 충족", rows.filter((row) => row.proof?.[2] && row.proof?.[3]).length + "명");
    if (task === "nonce") addStat(tasks, "난이도 2·3 각각 실행 확인", rows.filter((row) => row.nonce_execution?.[2] && row.nonce_execution?.[3]).length + "명");
  }
  block.append(tasks, element("h3", "사용 편의성"));
  const ratingRows = versionRows.filter(([, rows]) => rows.length);
  const combined = ratingRows.filter(([version]) => version !== "original");
  if (combined.length > 1) ratingRows.unshift(["combined", combined.flatMap(([, rows]) => rows)]);
  for (const [version, rows] of ratingRows.length ? ratingRows : [["intro", []]]) {
    const { label, guideLabel } = version === "combined"
      ? { label: "입문형·심화형 전체", guideLabel: questionSets.intro.guideLabel } : questionSets[version];
    if (ratingRows.length > 1) block.append(element("p", label, "secondary rating-group"));
    const ratings = element("dl", null, "stats");
    items.forEach((item, i) => {
      const values = rows.map((row) => row.records?.post?.usability?.[mode.key]?.ratings?.[i])
        .filter((rating) => Number.isInteger(rating) && rating >= 1 && rating <= 5);
      const name = i === 1 ? guideLabel : item;
      const mean = average(values);
      const chart = values.length && (combined.length < 2 || version === "combined" || version === "original")
        ? meter(mode.name + " " + label + " " + name + " 평균", mean, 5) : null;
      addStat(ratings, name, mean + " / 5 · " + values.length + "명", chart);
    });
    const notViewed = rows.filter((row) => row.records?.post?.usability?.[mode.key]?.ratings?.[1] === 0).length;
    addStat(ratings, guideLabel + " 보지 않음", notViewed + "명");
    block.append(ratings);
  }
  addStageMentions(block, mode, complete);
  return block;
}

function renderDeleted() {
  const list = get("deleted-people");
  get("deleted-count").textContent = `${state.deleted.length}명`;
  if (!state.deleted.length) {
    list.replaceChildren(element("li", "삭제한 응답이 없습니다.", "note"));
    return;
  }
  list.replaceChildren(...state.deleted.map((row) => {
    const item = element("li", null, "deleted-person");
    const identity = element("span");
    identity.append(element("strong", row.nickname), element("small", row.id));
    const restore = element("button", "복원", "quiet");
    restore.type = "button";
    restore.setAttribute("aria-label", row.nickname + " 응답 복원");
    restore.addEventListener("click", () => void mutateResponse("restore", row, restore));
    item.append(identity, restore);
    return item;
  }));
}

// Phases advance in order. A saved phase says nothing about current activity
// or success in the lab. No answers or participant identifiers enter this view.
function renderStageProgress() {
  const filter = get("stage-audience");
  const order = Object.keys(phases);
  const rows = state.responses.filter(row => filter.value === "all" || row.experience === filter.value)
    .map(row => ({position: order.indexOf(row.phase), durations: row.durations}));
  const stages = order.slice(0, -1).map((key, index) => {
    const active = rows.filter(row => row.position === index).length;
    const past = rows.filter(row => row.position > index);
    const times = past.map(row => timeFor(row, key)).filter(time => time !== null);
    return {key, active, complete: past.length, reached: active + past.length, times};
  });
  const current = stages.reduce((sum, stage) => sum + stage.active, 0);
  const registered = rows.filter(row => row.position >= 0).length;
  const audience = filter.selectedOptions[0].textContent;
  get("stage-overview").textContent = `${audience} · 등록 ${registered}명 중 ${current}명 진행 중`;
  const peak = Math.max(...stages.map(stage => stage.active));
  const highlight = get("stage-highlight");
  if (current) {
    highlight.textContent = "진행 중 인원이 가장 많은 단계";
    for (const stage of stages.filter(stage => stage.active === peak)) {
      highlight.append(element("span", `${phases[stage.key]} ${peak}명`));
    }
  } else {
    highlight.textContent = registered ? "선택한 참여자가 모두 제출했습니다." : "선택한 조건에 해당하는 참여자가 없습니다.";
  }
  const headers = get("stage-progress").querySelectorAll("thead th");
  get("stage-rows").replaceChildren(...stages.map(({key, active, complete, reached, times}) => {
    const tr = element("tr");
    const title = element("th", phases[key]);
    title.scope = "row";
    tr.append(title);
    const percent = reached ? (complete / reached * 100).toFixed(1) + "%" : "—";
    const duration = times.length ? `${median(times)}초 · ${times.length}명` : "미측정";
    const values = [reached + "명", active + "명", complete + "명", percent, duration];
    values.forEach((text, index) => {
      const cell = element("td");
      const label = element("span", headers[index + 1].textContent, "stage-label");
      label.setAttribute("aria-hidden", "true");
      cell.append(label, element("span", text));
      tr.append(cell);
    });
    if (active && active === peak) tr.classList.add("in-progress");
    return tr;
  }));
}

get("stage-audience").addEventListener("change", renderStageProgress);

function renderStats() {
  const complete = submitted();
  const graded = complete.filter((row) => modes.every((mode) => scoreFor(row, "pre", mode) !== null && scoreFor(row, "post", mode) !== null));
  get("totals").replaceChildren(...[
    ["참가 등록", state.responses.length], ["최종 제출", complete.length], ["전체 채점 완료", graded.length],
  ].map(([name, count]) => {
    const node = element("div", null, "metric");
    node.append(element("strong", String(count)), element("span", name));
    return node;
  }));
  renderStageProgress();
  get("mode-stats").replaceChildren(...modes.map((mode) => statsFor(mode, complete)));
  get("export").disabled = !complete.length;
  get("export-operator").disabled = !complete.length;
}

function renderPeople() {
  const list = get("people");
  if (!state.responses.length) {
    list.replaceChildren(element("p", "참여자가 아직 없습니다.", "note"));
    return;
  }
  list.replaceChildren(...state.responses.map((row) => {
    const button = element("button", null, "quiet person");
    button.type = "button";
    button.setAttribute("aria-pressed", String(state.picked === row.id));
    button.append(element("span", row.nickname + " · " + row.id), element("small", phases[row.phase] ?? "진행 중"));
    button.addEventListener("click", () => {
      if (state.dirty && state.picked !== row.id) {
        status("채점을 저장하거나 되돌린 뒤 다른 참가자를 열어 주세요.", true);
        return;
      }
      state.picked = row.id;
      renderPeople();
      renderDetail();
    });
    return button;
  }));
}

function addResponse(form, row, phase, index) {
  const group = element("div", null, "response");
  const autoGraded = questionVersion(row) !== "original";
  const graded = (autoGraded ? row.reason_scores : row.score)?.[phase]?.[index];
  const answer = row.records?.[phase]?.answers?.[index] ?? "";
  const selection = row.records?.[phase]?.choices?.[index];
  const left = element("div");
  left.append(element("strong", `${index + 1}. ${topics[index]}`));
  const question = row.questions?.[phase]?.[index];
  if (question) left.append(element("p", question.text ?? question, "prompt"));
  if (autoGraded) {
    const choice = question?.choices?.find((candidate) => candidate.id === selection);
    left.append(element("p", `선택 · ${choice?.text ?? "무응답"}`, "answer"));
    if (question?.reason) left.append(element("p", `이유 · ${answer || "무응답"}`, "answer"));
  } else {
    left.append(element("p", answer || "무응답", "answer"));
  }
  const rules = (row.rubric ?? state.rubric)[index]?.points;
  if (rules?.length) {
    const details = element("details");
    const list = element("ul");
    list.append(...rules.map((text) => element("li", text)));
    details.append(element("summary", "채점 기준"), list);
    left.append(details);
  }
  const gradeArea = element("div", null, "response-grade");
  if (autoGraded) {
    gradeArea.append(element("p", `선택 자동 채점 · ${row.auto_scores?.[phase]?.[index] ?? "—"}점`, "automatic-score"));
  }
  if (!autoGraded || (question?.reason && answer.trim())) {
    const label = element("label", `${index + 1}번 ${autoGraded ? "이유 " : ""}점수`);
    const select = element("select");
    select.name = phase + "-" + index;
    const options = [["", "미채점"], ["0", "0점"], ["1", "1점"]];
    if (!autoGraded) options.push(["2", "2점"]);
    for (const [value, text] of options) {
      const option = element("option", text);
      option.value = value;
      select.append(option);
    }
    select.value = Number.isInteger(graded) ? String(graded) : (!autoGraded && !answer.trim() ? "0" : "");
    label.append(select);
    gradeArea.append(label);
  } else if (question?.reason) {
    gradeArea.append(element("p", "이유 무응답 · 0점", "secondary"));
  }
  group.append(left, gradeArea);
  form.append(group);
}

function detailsForTasks(row, node) {
  const lines = [];
  for (const [key, label] of Object.entries(taskNames)) {
    const data = row.records?.[key];
    if (!data?.outcome) continue;
    const time = timeFor(row, key);
    const fields = key === "task1" ? [["대기", data.pending], ["확정", data.confirmed]]
      : key === "task2" ? [["실패", data.failure], ["실패 이유", data.failure_reason], ["복구", data.recovery]]
        : [["난이도 2", row.proof?.[2] ? "검증 통과" : "미확인"], ["난이도 3", row.proof?.[3] ? "검증 통과" : "미확인"]];
    if (data.help) fields.push(["도움", data.help]);
    lines.push(element("p", `${label} · 자기보고 ${outcomes[data.outcome]} · ${time ?? "—"}초`, "record"));
    if (key !== "nonce") fields.unshift(["시스템 수행 기록", evidenceLabel(row, key)]);
    else for (const d of [2, 3]) fields.push(["난이도 " + d + " 실행 기록", runLabel(row, d, true)]);
    for (const [title, value] of fields) {
      if (value) lines.push(element("p", title + " · " + value, "record"));
    }
  }
  for (const mode of modes) {
    const feedback = row.records?.post?.usability?.[mode.key];
    if (!feedback) continue;
    const ratings = (feedback.ratings ?? []).map((value) => value === 0 ? "보지 않음" : value ?? "—").join(" / ");
    lines.push(element("p", mode.name + " 편의성 · " + ratings, "record"));
    if (feedback.stuck) lines.push(element("p", "막힌 화면 · " + feedback.stuck, "record"));
    if (feedback.help) lines.push(element("p", "필요한 도움 · " + feedback.help, "record"));
  }
  const details = element("details");
  details.append(element("summary", "실습 결과와 편의성 응답"), ...lines);
  node.append(details);
}

function renderDetail(force = false) {
  if (state.dirty || get("delete-dialog").open) return;
  const node = get("details");
  const selected = state.responses.find((row) => row.id === state.picked);
  // Polling must not replace an open rubric, a focused select or a text selection.
  const key = selected ? [selected.id, selected.phase, selected.score_revision].join("/") : "";
  const sameParticipant = selected && node.dataset.participant === selected.id;
  if (!force && (key === state.detailKey || (sameParticipant && node.contains(document.activeElement)))) return;
  const expanded = sameParticipant ? Array.from(node.querySelectorAll("details"), (details) => details.open) : [];
  node.dataset.participant = selected?.id ?? "";
  state.detailKey = key;
  const heading = element("h2", "답안과 채점");
  heading.id = "detail-title";
  node.replaceChildren(heading);
  if (!selected || selected.phase !== "submitted") {
    node.append(element("p", selected ? "최종 제출이 끝나면 이곳에서 답안을 열 수 있습니다." : "참가자를 선택하면 제출한 답안과 실습 결과를 볼 수 있습니다."));
    return;
  }
  node.append(element("p", selected.nickname + " · " + selected.id + " · " + questionSets[questionVersion(selected)].label));
  detailsForTasks(selected, node);
  const form = element("form", null, "detail-body");
  for (const phase of ["pre", "post"]) {
    const type = phase === "pre" ? selected.pre_form : selected.pre_form === "A" ? "B" : "A";
    form.append(element("h3", (phase === "pre" ? "사전" : "사후") + " " + type + "형"));
    topics.forEach((_, index) => addResponse(form, selected, phase, index));
  }
  const actions = element("div", null, "form-actions");
  const notice = element("p", "", "status error");
  notice.setAttribute("role", "alert");
  notice.hidden = true;
  const save = element("button", "채점 저장");
  save.type = "submit";
  const undo = element("button", "변경 되돌리기", "quiet");
  undo.type = "button";
  const remove = element("button", "응답 삭제", "quiet danger");
  remove.type = "button";
  remove.addEventListener("click", () => openDeleteDialog(selected));
  if (form.querySelector("select")) actions.append(save, undo);
  actions.append(remove);
  form.append(notice, actions);
  form.addEventListener("change", () => { state.dirty = true; });
  undo.addEventListener("click", () => {
    state.dirty = false;
    renderDetail(true);
    status("저장된 최신 점수를 표시합니다.");
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = { score_revision: selected.score_revision };
    for (const phase of ["pre", "post"]) {
      body[phase] = topics.map((_, i) => {
        const value = form.elements.namedItem(phase + "-" + i)?.value ?? "";
        return value === "" ? null : Number(value);
      });
    }
    for (const control of form.elements) control.disabled = true;
    state.dirty = true;
    try {
      const { response } = await request("/responses/" + encodeURIComponent(selected.id) + "/scores", "POST", body);
      state.scoreVersion++;
      state.responses = state.responses.map((row) => row.id === response.id ? response : row);
      state.dirty = false;
      status("채점을 저장했습니다.");
      state.detailKey = null;
      renderAll();
    } catch (error) {
      if (error.code === "STALE_SCORE" && error.currentResponse?.id === selected.id) {
        state.scoreVersion++;
        state.responses = state.responses.map((row) => row.id === selected.id ? error.currentResponse : row);
        renderStats();
      }
      notice.textContent = error.message;
      notice.hidden = false;
      showError(error);
    } finally {
      for (const control of form.elements) control.disabled = false;
    }
  });
  node.append(form);
  node.querySelectorAll("details").forEach((item, index) => { item.open = !!expanded[index]; });
}

function renderAll() {
  renderStats();
  renderPeople();
  renderDetail();
  renderDeleted();
}

async function loadResponses(force = false) {
  if (!state.round || (state.loading && !force)) return;
  const id = state.round.id;
  const scoreVersion = state.scoreVersion;
  const loadId = ++state.loadId;
  state.loading = true;
  try {
    const data = await request("/rounds/" + encodeURIComponent(id) + "/responses");
    if (state.round?.id !== id || scoreVersion !== state.scoreVersion || loadId !== state.loadId) return;
    syncRound(data.round);
    state.responses = data.responses;
    state.deleted = data.deleted ?? [];
    state.rubric = data.rubric ?? [];
    renderAll();
  } finally {
    if (loadId === state.loadId) {
      state.loading = false;
      if (state.round && state.round.id !== id) await loadResponses();
    }
  }
}

async function loadRounds(select) {
  const data = await request("/rounds");
  state.rounds = data.rounds;
  state.round = state.rounds.find((row) => row.id === (select ?? state.round?.id)) ?? state.rounds[0] ?? null;
  showDashboard();
  displayRound();
  if (state.round) await loadResponses();
  else status("먼저 평가 회차를 만드세요.");
}

function openDeleteDialog(row) {
  if (state.dirty || state.responseAction) {
    status("채점을 저장하거나 되돌린 뒤 응답을 삭제하세요.", true);
    return;
  }
  state.deleteTarget = row;
  get("delete-nickname").textContent = row.nickname;
  get("delete-id").textContent = row.id;
  status("", false, "delete-status");
  get("delete-dialog").showModal();
}

async function mutateResponse(action, row, button) {
  if (state.responseAction || !state.round) return;
  if (state.dirty) {
    status("채점을 저장하거나 되돌린 뒤 다시 시도하세요.", true);
    return;
  }
  const roundId = state.round.id;
  const deletion = action === "delete";
  state.responseAction = true;
  button.disabled = true;
  if (deletion) get("delete-cancel").disabled = true;
  try {
    await request("/responses/" + encodeURIComponent(row.id) + "/" + action, "POST", { round_id: roundId });
    state.scoreVersion++;
    if (state.round?.id !== roundId) return;
    if (deletion) {
      if (state.picked === row.id) state.picked = null;
      state.responses = state.responses.filter((candidate) => candidate.id !== row.id);
      if (!state.deleted.some((candidate) => candidate.id === row.id)) state.deleted.push(row);
      get("delete-dialog").close();
      get("deleted-responses").open = true;
    } else {
      state.picked = row.id;
      state.deleted = state.deleted.filter((candidate) => candidate.id !== row.id);
    }
    renderAll();
    const message = deletion ? "응답을 삭제했습니다. 삭제한 응답에서 복원할 수 있습니다." : "응답을 복원했습니다.";
    try {
      await loadResponses(true);
      status(message);
    } catch (error) {
      if (error.code === "ADMIN_REQUIRED") showError(error);
      else status(message + " 목록을 새로고침해 확인할 수 있습니다.");
    }
    if (!get("dashboard").hidden && state.round?.id === roundId) {
      (deletion ? get("deleted-summary") : get("people").querySelector('[aria-pressed="true"]'))?.focus();
    }
  } catch (error) {
    if (deletion && get("delete-dialog").open && error.code !== "ADMIN_REQUIRED") {
      status(error.message, true, "delete-status");
    } else {
      showError(error);
    }
  } finally {
    state.responseAction = false;
    button.disabled = false;
    if (deletion) get("delete-cancel").disabled = false;
  }
}

function csvField(value) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text) && typeof value !== "number") text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function exportCsv(anonymous) {
  const column = anonymous ? ["문항 버전"] : ["참가번호", "선행경험", "문항 버전", "사전형"];
  column.push("기초 사전", "기초 사후", "넌스 사전", "넌스 사후");
  for (const label of Object.values(taskNames)) {
    column.push(label + " 결과(자기보고)");
    if (!anonymous) column.push(label + " 경과(초)");
  }
  column.push("과제 2 준비 체인", "넌스 2 해시 조건", "넌스 3 해시 조건", "송금·채굴 수행 기록", "변조·복구 수행 기록");
  column.push("넌스 2 실행 기록", "넌스 3 실행 기록");
  for (const mode of modes) for (const item of items) column.push(mode.name + " " + item);
  const commentColumns = [
    ...Object.entries(taskNames).map(([key, label]) => [label + " 받은 도움 또는 막힌 부분", (row) => row.records?.[key]?.help]),
    ["변조·복구 실패 이유", (row) => {
      const task = row.records?.task2;
      // Before the separate reason field, this contained both the failed check and its reason.
      return task?.failure_reason ?? task?.failure;
    }],
    ...modes.flatMap(({ key, name }) => [
      [name + " 막힌 화면", (row) => row.records?.post?.usability?.[key]?.stuck],
      [name + " 필요한 도움", (row) => row.records?.post?.usability?.[key]?.help],
    ]),
    ...["pre", "post"].flatMap((phase) => topics.map((_, index) => [
      `${phases[phase]} ${index + 1}번 서술 답변`, (row) => row.records?.[phase]?.answers?.[index],
    ])),
  ];
  if (!anonymous) column.push(...commentColumns.map(([label]) => label));
  const rows = submitted().map((row) => {
    const result = anonymous ? [questionVersion(row)]
      : [row.id, row.experience === "some" ? "있음" : "없음", questionVersion(row), row.pre_form];
    for (const mode of modes) result.push(scoreFor(row, "pre", mode), scoreFor(row, "post", mode));
    for (const task of Object.keys(taskNames)) {
      result.push(outcomes[row.records?.[task]?.outcome]);
      if (!anonymous) result.push(timeFor(row, task));
    }
    result.push(row.prepared ? "사용" : "", row.proof?.[2] ? "통과" : "", row.proof?.[3] ? "통과" : "");
    for (const task of ["task1", "task2"]) result.push(evidenceLabel(row, task));
    result.push(runLabel(row, 2), runLabel(row, 3));
    for (const mode of modes) {
      const values = row.records?.post?.usability?.[mode.key]?.ratings ?? [];
      for (let i = 0; i < items.length; i++) result.push(values[i] === 0 ? "보지 않음" : values[i]);
    }
    if (!anonymous) result.push(...commentColumns.map(([, valueFor]) => valueFor(row)));
    return result;
  });
  // Remove the registration order as well as identifiers and free text.
  if (anonymous) {
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
  }
  const body = [column, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", body], { type: "text/csv;charset=utf-8" }));
  const link = element("a");
  link.href = url;
  link.download = anonymous ? "블록체인-학습-평가-익명.csv" : "블록체인-학습-평가-운영자용.csv";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

get("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = get("password");
  const button = event.submitter;
  button.disabled = true;
  try {
    await request("/login", "POST", { password: password.value });
    password.value = "";
    await loadRounds();
  } catch (error) {
    showError(error, "login-status");
  } finally {
    button.disabled = false;
  }
});

get("signout").addEventListener("click", async () => {
  try {
    await request("/logout", "POST", {});
    state.dirty = false;
    state.round = null;
    state.picked = null;
    state.responses = [];
    showLogin();
  } catch (error) {
    showError(error);
  }
});

get("round-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.dirty) {
    status("채점을 저장하거나 되돌린 뒤 회차를 만드세요.", true);
    return;
  }
  const button = event.submitter;
  button.disabled = true;
  try {
    const data = await request("/rounds", "POST", { title: get("title").value });
    get("title").value = "";
    state.picked = null;
    await loadRounds(data.round.id);
    status("평가 회차를 열었습니다. 팀원 링크를 복사할 수 있습니다.");
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
});

get("round").addEventListener("change", async (event) => {
  if (state.dirty) {
    event.target.value = state.round.id;
    status("채점을 저장하거나 되돌린 뒤 회차를 바꾸세요.", true);
    return;
  }
  state.round = state.rounds.find((row) => row.id === event.target.value);
  state.picked = null;
  state.responses = [];
  state.deleted = [];
  displayRound();
  renderAll();
  try {
    await loadResponses();
  } catch (error) {
    showError(error);
  }
});

get("copy-link").addEventListener("click", async () => {
  const link = get("join-url");
  try {
    await navigator.clipboard.writeText(link.value);
    status("팀원 링크를 복사했습니다.");
  } catch {
    link.focus();
    link.select();
    status("링크를 선택했습니다. 복사해서 팀원에게 공유하세요.");
  }
});

get("round-toggle").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const id = state.round.id;
  const open = button.dataset.action === "reopen";
  button.disabled = true;
  try {
    const update = await request("/rounds/" + encodeURIComponent(id), "PATCH", { open, expected_open: !open });
    if (state.round?.id !== id) return;
    state.scoreVersion++;
    syncRound(update.round);
    status(update.round.open ? "회차를 다시 열었습니다." : "회차를 마감했습니다.");
  } catch (error) {
    if (error.code === "STALE_ROUND" && error.currentRound?.id === id) {
      state.scoreVersion++;
      syncRound(error.currentRound);
    }
    showError(error);
  } finally {
    button.disabled = false;
  }
});

get("export").addEventListener("click", () => exportCsv(true));
get("export-operator").addEventListener("click", () => exportCsv(false));
get("delete-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.deleteTarget) void mutateResponse("delete", state.deleteTarget, get("delete-confirm"));
});
get("delete-cancel").addEventListener("click", () => get("delete-dialog").close());
get("delete-dialog").addEventListener("cancel", (event) => {
  if (state.responseAction) event.preventDefault();
});
get("delete-dialog").addEventListener("close", () => { state.deleteTarget = null; });
window.setInterval(() => {
  if (!document.hidden && !get("dashboard").hidden) loadResponses().catch((error) => showError(error));
}, 5000);
loadRounds().catch((error) => {
  if (error.code === "ADMIN_REQUIRED") showLogin();
  else showError(error, "login-status");
});

get("start-test").addEventListener("click", async () => {
  const button = get("start-test");
  button.disabled = true;
  try {
    const data = await request("/test-runs", "POST", {});
    if (typeof data.url !== "string" || !/^\/assessment\/join\/test-[A-Za-z0-9_-]+$/.test(data.url))
      throw new Error("테스트 설문 주소를 확인할 수 없습니다.");
    window.location.assign(data.url);
  } catch (failure) {
    showError(failure);
    button.disabled = false;
  }
});
