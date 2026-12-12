const topics = ["송금이 확정되는 시점", "난이도와 채굴 조건", "블록의 연결", "전자서명", "메시지와 넌스", "실제 비트코인과의 차이"];
const labels = { correct: "정답", incorrect: "오답", unknown: "잘 모르겠음", blank: "미응답" };

function switcher(node, label, options, onSelect) {
  const group = node("div", { class: "review-switch", role: "group", "aria-label": label });
  function select(index) {
    Array.from(group.children).forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    onSelect(index);
  }
  options.forEach((option, i) => {
    const button = node("button", { type: "button" }, option);
    button.addEventListener("click", () => select(i));
    group.append(button);
  });
  select(0);
  return group;
}

function choiceReview(review, node) {
  const summary = node("p", { class: "review-summary", "aria-live": "polite" });
  const answers = node("div", { class: "review-list" });
  const picker = switcher(node, "평가 시점", ["사후 평가", "사전 평가"], (phase) => {
    const items = phase === 0 ? review.post : review.pre;
    const total = items.filter((item) => item.status === "correct").length;
    summary.textContent = (phase === 0 ? "사후" : "사전") + " 선택형 " + items.length + "문항 중 " + total + "문항 정답";
    const firstMiss = items.findIndex((item) => item.status !== "correct");
    answers.replaceChildren(...items.map((item, i) => {
      const status = node("span", { class: "review-status", "data-result": item.status }, labels[item.status]);
      const detail = node("details", {},
        node("summary", {}, node("span", {}, (i + 1) + ". " + topics[i]), status),
        node("p", { class: "review-question" }, item.question),
        node("p", {}, node("strong", {}, "내 선택　"), item.selected || "미응답"),
      );
      if (item.status !== "correct") detail.append(node("p", {}, node("strong", {}, "정답　"), item.answer));
      detail.append(node("p", { class: "review-explanation" }, item.explanation));
      detail.open = i === (firstMiss < 0 ? 0 : firstMiss);
      return detail;
    }));
  });
  return node("section", { class: "review-section", "aria-labelledby": "review-title" },
    node("h2", { id: "review-title" }, "내 답과 해설"),
    node("p", { class: "assessment-note" }, "선택한 답만 비교했어요. 블록 연결과 전자서명에 적은 이유는 운영자가 따로 채점해요."),
    picker, summary, answers);
}

function chainExample(node) {
  const diagram = node("div", { class: "review-chain" });
  const explanation = node("p", { class: "review-caption", "aria-live": "polite" });
  const picker = switcher(node, "블록 연결 예시", ["원본", "변조", "동기화 복구"], (step) => {
    const broken = step === 1;
    diagram.dataset.link = broken ? "broken" : "valid";
    diagram.replaceChildren(
      node("div", {}, node("strong", {}, "블록 2 · " + (broken ? "30" : "20") + "코인"),
        node("span", {}, "다시 계산한 해시"), node("code", {}, broken ? "00d9…" : "00a2…")),
      node("div", { class: "review-link" },
        node("b", { "aria-hidden": "true" }, broken ? "≠" : "="),
        broken ? "연결 실패" : "연결 일치"),
      node("div", {}, node("strong", {}, "블록 3"), node("span", {}, "기록된 앞 블록 해시"), node("code", {}, "00a2…")),
    );
    explanation.textContent = [
      "블록 2의 해시와 블록 3에 적힌 앞 블록 해시가 같아요. ‘변조’를 눌러 금액이 달라지면 어떻게 되는지 살펴보세요.",
      "20코인을 30코인으로 바꾸고 블록 2의 해시를 다시 계산했어요. 블록 3에는 예전 해시가 남아 있어 연결 검사가 실패해요.",
      "다른 노드의 유효한 체인으로 동기화했어요. 금액이 20코인으로 돌아오고 두 해시가 다시 일치해요.",
    ][step];
  });
  return node("section", { class: "review-section", "aria-labelledby": "review-chain-title" },
    node("h2", { id: "review-chain-title" }, "변조한 블록은 어떻게 찾을까요?"),
    node("p", { class: "assessment-note" }, "해시의 앞부분만 표시한 예시예요. 실제 실습 기록은 바뀌지 않아요."),
    picker, diagram, explanation);
}

export function learningReview(review, node) {
  const fragment = document.createDocumentFragment();
  if (review) fragment.append(choiceReview(review, node));
  fragment.append(chainExample(node));
  return fragment;
}
