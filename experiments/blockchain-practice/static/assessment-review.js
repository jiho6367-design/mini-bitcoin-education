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

// Illustrations only. No response, score or live ledger is needed, including
// for older free-response submissions that have no choice review.
function bitcoinComparison(node) {
  const examples = [
    {
      topic: "넌스 찾기",
      question: "‘찾기 성공’이 뜨면 실제 비트코인 블록이 생길까요?",
      lab: "넌스 찾기 실습",
      steps: [
        ["입력", "메시지 뒤에 넌스 숫자를 붙여요.", "앞 블록 해시, 거래 요약값, 넌스 등을 담은 블록 헤더 80바이트를 써요."],
        ["계산", "SHA-256으로 해시를 한 번 계산해요.", "SHA-256으로 계산한 해시를 다시 SHA-256에 넣어요."],
        ["통과 조건", "해시 맨 앞의 0이 설정한 개수 이상인지 확인해요.", "해시를 숫자로 읽어 네트워크가 정한 목표값 이하인지 확인해요."],
      ],
      takeaway: "실습에서 찾은 넌스로는 실제 블록이 생기거나 비트코인이 지급되지 않아요. 실제 노드는 작업증명과 함께 블록 안의 거래도 검증해요.",
    },
    {
      topic: "송금",
      question: "송금한 뒤 남은 돈은 어디에 기록될까요?",
      lab: "기초 실습",
      steps: [
        ["지갑 만들기", "새 지갑에 실습용 50코인을 지급하는 거래가 대기열에 들어가요.", "지갑을 만드는 것만으로는 비트코인을 받지 않아요."],
        ["보낼 때", "지급이 확정된 뒤 20코인을 보내면, 보낸 사람의 잔액과 거래 순번을 검사해요.", "이전에 받은 금액 중 아직 쓰지 않은 거래 출력(UTXO)을 골라요. 선택한 출력은 통째로 사용해요."],
        ["남은 금액", "송금이 장부에 반영되면 보낸 사람의 잔액은 50코인에서 30코인으로 줄어요.", "송금액과 수수료를 빼고 남는 돈은 보통 거스름돈으로 돌려받아요. 이 금액은 새 거래 출력에 기록돼요."],
      ],
      takeaway: "기초 실습은 주소별 잔액을 갱신해요. 비트코인 지갑은 내가 쓸 수 있는 거래 출력을 합해 잔액을 보여 줘요.",
    },
    {
      topic: "동기화",
      question: "노드 A·B·C는 서로 다른 컴퓨터일까요?",
      lab: "기초 실습",
      steps: [
        ["노드 구성", "한 서버에서 A·B·C의 장부를 따로 관리해요.", "서로 독립적으로 실행되는 노드들이 네트워크로 연결돼요."],
        ["기록 전달", "서버 안에서 세 노드가 거래와 블록을 주고받는 과정을 재현해요.", "각 노드는 연결된 다른 노드와 거래와 블록을 주고받아요."],
        ["체인 선택", "동기화하면 변조된 장부를 다른 모의 노드의 유효한 체인으로 복구할 수 있어요.", "각 노드는 직접 검증한 유효한 체인 중 누적 작업량이 가장 큰 체인을 선택해요."],
      ],
      takeaway: "실습에서 변조하거나 복구한 기록은 실습용 장부에만 적용돼요. 실제 비트코인 네트워크에 전송되지 않아요.",
    },
  ];
  const question = node("h3");
  const tracks = node("div", { class: "comparison-tracks" });
  const takeaway = node("p", { class: "review-explanation", role: "status" });
  const picker = switcher(node, "비교할 주제", examples.map(({ topic }) => topic), (index) => {
    const example = examples[index];
    question.textContent = example.question;
    tracks.replaceChildren(...[example.lab, "실제 비트코인"].map((title, column) => {
      const steps = example.steps.map((step) => node("li", {},
        node("strong", {}, step[0]), node("span", {}, step[column + 1])));
      return node("div", { class: "comparison-track" },
        node("h4", {}, title), node("ol", { "aria-label": title }, ...steps));
    }));
    takeaway.textContent = example.takeaway;
  });
  return node("section", { class: "review-section review-comparison", "aria-labelledby": "comparison-title" },
    node("h2", { id: "comparison-title" }, "실습과 실제 비트코인 비교"),
    node("p", { class: "assessment-note" }, "주제를 골라 두 과정을 비교해 보세요. 아래 예시는 제출한 답이나 점수에 영향을 주지 않아요."),
    picker, question, tracks, takeaway);
}

export function learningReview(review, node) {
  const fragment = document.createDocumentFragment();
  if (review) fragment.append(choiceReview(review, node));
  fragment.append(chainExample(node), bitcoinComparison(node));
  return fragment;
}
