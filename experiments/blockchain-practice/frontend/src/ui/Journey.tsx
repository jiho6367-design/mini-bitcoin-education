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

export function Journey({
  lab,
  history,
  current,
  onSelect,
}: {
  lab: LabSnapshot;
  history: TransactionLesson[];
  current: TransactionLesson | null;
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
  const nodes = NODE_IDS.map(id => ({ id, ...transactionPresence(lab, lesson, id) }));
  const included = nodes.filter(n => n.state === "included").length;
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
      <div className="journey-nodes" role="list" aria-label="노드별 거래 상태">
        {nodes.map(({ id, state, label }) => (
          <div key={id} role="listitem" data-state={state}>
            <strong>Node {id}</strong>
            <span data-testid={`presence-${id}`}>{label}</span>
          </div>
        ))}
      </div>
      <span className="journey-count" role="status">블록에 포함한 노드 {included} / {nodes.length}</span>
      <small>
        체인이 분기되면 포함 상태가 바뀔 수 있어요. ‘관찰 거래’에서 이전 거래를 다시 볼 수 있어요.
      </small>
    </section>
  );
}
