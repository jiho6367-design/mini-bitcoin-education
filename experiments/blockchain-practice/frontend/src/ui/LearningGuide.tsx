import { NODE_IDS, type LabSnapshot } from "../api/types";
import type { TransactionLesson } from "./learning";
import { allIncluded, lessonTotals, transactionPresence } from "./learningInsights";
import { Panel } from "./shared";

export function LessonRecap({
  lab,
  lesson,
  newTransaction,
  tamper,
}: {
  lab: LabSnapshot;
  lesson: TransactionLesson;
  newTransaction: () => void;
  tamper?: () => void;
}) {
  if (!allIncluded(lab, lesson)) return null;
  const totals = lessonTotals(lesson);
  return (
    <Panel title="이번 거래로 확인한 것" className="lesson-recap">
      <p>
        ✓ 선택 거래가 세 노드의 블록체인에 포함되었습니다 아래 잔액은 각 노드의
        현재 값입니다
      </p>
      <div className="transaction-summary">
        <div>
          <span>사용한 입력 합계</span>
          <strong>{totals.input} 코인</strong>
        </div>
        <div>
          <span>보낸 금액</span>
          <strong>{totals.sent} 코인</strong>
        </div>
        <div>
          <span>거스름돈</span>
          <strong>{totals.change} 코인</strong>
        </div>
      </div>
      <div className="three-col">
        {NODE_IDS.map((id) => (
          <div className="presence-card" key={id}>
            <strong>
              Node {id} · 블록 #
              {transactionPresence(lab, lesson, id).block!.height}
            </strong>
            {lab.wallets.map((w) => (
              <p key={w.address}>
                {w.name}: {lab.nodes[id].balances[w.address]?.confirmed ?? 0}{" "}
                코인
              </p>
            ))}
          </div>
        ))}
      </div>
      <p>
        작성 → 서명 → 검증·대기 → 채굴 → 다른 노드의 검증을 거쳤습니다 다음에는
        다른 금액을 보내거나 과거 데이터를 바꿔 결과를 비교하세요
      </p>
      <div className="actions">
        <button onClick={newTransaction}>새 거래 만들기</button>
        {tamper && <button className="secondary" onClick={tamper}>
          변조 실험으로 이동
        </button>}
      </div>
    </Panel>
  );
}
