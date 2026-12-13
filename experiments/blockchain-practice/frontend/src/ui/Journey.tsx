import { NODE_IDS, type LabSnapshot } from "../api/types";
import { lessonId, type TransactionLesson } from "./learning";
import { transactionPresence, lessonTotals } from "./learningInsights";
import { short } from "./shared";
import "./journey.css";

// The lab creates one recipient output and at most one change output.
// Do not infer a fee from wrong outpoints, missing values or another layout.
function allocationFor(lesson: TransactionLesson) {
  const tx = lesson.checked ?? lesson.signed;
  if (!tx || !tx.inputs.length || tx.inputs.length !== lesson.inputs.length ||
      !tx.outputs.length || tx.outputs.length > 2) return null;
  const available = new Set(lesson.inputs.map(i => i.txId + ":" + i.outputIndex));
  if (available.size !== tx.inputs.length ||
      !tx.inputs.every(i => available.delete(i.txId + ":" + i.outputIndex))) return null;
  if (![...lesson.inputs, ...tx.outputs].every(({ amount }) => Number.isSafeInteger(amount) && amount > 0) ||
      !lesson.inputs.every(i => i.address === lesson.inputs[0].address) ||
      (tx.outputs[1] && tx.outputs[1].address !== lesson.inputs[0].address)) return null;
  const { input, sent, change } = lessonTotals(lesson);
  const fee = input - sent - change;
  if (!Number.isSafeInteger(input) || fee < 0) return null;
  return { input, sent, change, fee };
}

function AmountFlow({ lesson }: { lesson: TransactionLesson }) {
  const values = allocationFor(lesson);
  const rejected = lesson.validation?.valid === false;
  if (!values || rejected || (lesson.checked && lesson.checked.id !== lesson.signed?.id)) {
    return (
      <p className="journey-alert" role="status">
        {rejected
          ? "검증이 거부된 거래예요. 실패 이유를 확인하세요."
          : "입력과 출력을 대조할 수 없어 금액 비율을 표시하지 않았어요."}
      </p>
    );
  }
  const { input, sent, change, fee } = values;
  return (
    <div className="journey-flow">
      <div className="journey-amounts">
        <span className="journey-source">입력 <b>{input}</b></span>{" "}
        <span className="journey-arrow">→</span>{" "}
        <span className="journey-output journey-sent">송금 <b>{sent}</b></span>{" "}
        <span className="journey-add">+</span>{" "}
        <span className="journey-output journey-change">거스름돈 <b>{change}</b></span>{" "}
        <span className="journey-add">+</span>{" "}
        <span className="journey-output journey-fee">수수료 <b>{fee}</b></span>
      </div>
      <div className="journey-scale">
        <span>UTXO {lesson.inputs.length}개 · 단위 코인</span>
        <svg data-testid="journey-allocation" aria-hidden="true" focusable="false"
          viewBox={`0 0 ${input} 1`} preserveAspectRatio="none">
          <rect className="journey-sent" width={sent} height="1" />
          {change > 0 && <rect className="journey-change" x={sent} width={change} height="1" />}
          {fee > 0 && <rect className="journey-fee" x={sent + change} width={fee} height="1" />}
        </svg>
      </div>
    </div>
  );
}

function optionLabel(lesson: TransactionLesson) {
  const sent = lessonTotals(lesson).sent;
  return short(lessonId(lesson)) + " · " +
    (Number.isSafeInteger(sent) && sent > 0 ? sent + " 코인" : "금액 확인 필요");
}

// Derive both counts from the same snapshot. A node may learn a transaction
// directly from a block, and a reorganisation may remove it again.
function currentProgress(lab: LabSnapshot, lesson: TransactionLesson, automatic?: boolean) {
  const nodes = NODE_IDS.map(id => ({ id, ...transactionPresence(lab, lesson, id) }));
  const included = nodes.filter(n => n.state === "included");
  const received = nodes.filter(n => n.state === "pending" || n.state === "included");
  const blocks = new Set(included.map(n => n.block?.hash));
  const next = lab.queue.filter(message => {
    const target = nodes.find(n => n.id === message.to);
    if (!target || !message.payloadId) return false;
    if (message.kind === "transaction")
      return target.state === "unseen" && message.payloadId === lessonId(lesson);
    return target.state !== "included" && blocks.has(message.payloadId);
  });
  const beforeSubmit = !received.length && lesson.phase === "signed" && !lesson.validation;
  const pendingBlock = next.some(message => message.kind === "block");
  const prompt = () => {
    if (lesson.validation?.valid === false)
      return "검증 거부 기록만 있는 노드는 ‘거래 수신’에 포함되지 않아요.";
    if (beforeSubmit) return "서명만 마쳤어요. ‘검증·전파’를 누르면 첫 노드가 거래를 검사해요.";
    if (included.some(n => lab.nodes[n.id].chainValidation?.valid === false))
      return "거래가 들어 있는 체인 중 검증에 실패한 체인이 있어요. 노드별 검사 결과를 확인하세요.";
    if (blocks.size > 1)
      return "같은 거래가 서로 다른 블록에 들어 있어요. ‘노드·블록체인’에서 각 노드의 체인을 비교하세요.";
    if (included.length === nodes.length)
      return "세 노드의 현재 체인에 이 거래가 들어 있어요. 분기가 생기면 포함 상태가 달라질 수 있어요.";
    if (!included.length && received.length === nodes.length)
      return "세 노드 모두 거래를 대기열에 넣었어요. 자동 전달만으로는 블록이 생기지 않아요. ‘채굴’에서 블록을 만드세요.";
    if (next.length) {
      const action = automatic === true ? "메시지 자동 전달이 켜져 있어요."
        : automatic === false ? "‘노드·블록체인’에서 ‘메시지 자동 전달’을 켜 보세요."
        : "‘노드·블록체인’에서 ‘메시지 자동 전달’ 설정을 확인하세요.";
      return action + (pendingBlock
        ? " 다른 노드가 블록을 채택하면 ‘블록 포함’이 늘어요."
        : " 다른 노드가 검증한 거래를 대기열에 넣으면 ‘거래 수신’이 늘어요.");
    }
    return "이 거래를 전달할 메시지가 보이지 않아요. ‘노드·블록체인’에서 현재 체인과 검증 결과를 비교하세요.";
  };
  return {
    nodes: nodes.map(node => {
      if (node.state !== "unseen") return node;
      if (beforeSubmit) return { ...node, label: "○ 아직 제출 전" };
      if (next.some(message => message.to === node.id)) return node;
      return { ...node, label: "○ 현재 기록 없음" };
    }),
    received: received.length, included: included.length, note: prompt(),
  };
}

export function Journey({
  lab,
  history,
  current,
  automatic,
  onSelect,
}: {
  lab: LabSnapshot;
  history: TransactionLesson[];
  current: TransactionLesson | null;
  automatic?: boolean;
  onSelect: (lesson: TransactionLesson) => void;
}) {
  const entries = history.filter(entry => !current || lessonId(entry) !== lessonId(current));
  if (current?.signed) entries.push(current);
  const lesson = current?.signed ? current : null;
  const choose = (id: string) => {
    const selected = entries.find(entry => lessonId(entry) === id);
    if (selected) onSelect(selected);
  };
  if (!lesson) return entries.length ? (
    <section className="journey personal-journey" aria-label="거래 여정">
      <label>관찰 거래
        <select value="" onChange={event => choose(event.target.value)}>
          <option value="">현재 거래 작성 중 · 이전 거래 선택</option>
          {entries.map(entry => <option key={lessonId(entry)} value={lessonId(entry)}>{optionLabel(entry)}</option>)}
        </select>
      </label>
    </section>
  ) : null;
  const { nodes, received, included, note } = currentProgress(lab, lesson, automatic);
  return (
    <section className="journey personal-journey" aria-label="거래 여정">
      <div className="journey-heading">
        <strong>이 거래는 지금 어디에 있나요?</strong>
        <label>
          관찰 거래
          <select
            value={lessonId(lesson)}
            onChange={(event) => choose(event.target.value)}
          >
            {entries.map((e) => (
              <option key={lessonId(e)} value={lessonId(e)}>
                {optionLabel(e)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <AmountFlow lesson={lesson} />
      <div className="journey-progress" role="status" aria-atomic="true">
        <div className="journey-counts" data-action="progress" tabIndex={-1}>
          <div data-testid="journey-received">
            거래 수신 <strong>{received} / {nodes.length}</strong>
            <span aria-hidden="true">
              {nodes.map(n => <i key={n.id} data-active={n.state === "included" || n.state === "pending"} />)}
            </span>
          </div>
          <div data-testid="journey-included" title={`블록에 포함한 노드 ${included} / ${nodes.length}`}>
            블록 포함 <strong>{included} / {nodes.length}</strong>
            <span aria-hidden="true">
              {nodes.map(n => <i key={n.id} data-active={n.state === "included"} />)}
            </span>
          </div>
        </div>
        <p>수신은 현재 대기열이나 체인에 이 거래가 있는 노드 수예요.</p>
        <p data-testid="journey-progress-note">{note}</p>
      </div>
      <div className="journey-nodes" role="list" aria-label="노드별 거래 상태">
        {nodes.map(({ id, state, label }) => (
          <div key={id} role="listitem" data-state={state}>
            <strong>Node {id}</strong>
            <span data-testid={`presence-${id}`}>{label}</span>
          </div>
        ))}
      </div>
      {entries.length > 1 && <small>‘관찰 거래’에서 이전 거래를 다시 볼 수 있어요.</small>}
    </section>
  );
}
