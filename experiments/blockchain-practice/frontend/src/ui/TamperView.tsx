import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  LabSnapshot,
  NodeId,
  TamperMode,
  TamperReport,
  TamperRequest,
} from "../api/types";
import { Code, Notice, Panel, Validation } from "./shared";
import { useInteraction } from "./useInteraction";
import type { LabActions } from "./useLab";

export function TamperView({
  resultGuide,
  lab,
  nodeId,
  actions,
  reportError,
  onResult,
  onInvalidAmount,
  selectedTransaction,
}: {
  resultGuide: ReactNode;
  lab: LabSnapshot;
  nodeId: NodeId;
  actions: LabActions;
  reportError: (error: unknown) => void;
  onResult: (result: string) => void;
  onInvalidAmount: (invalid: boolean) => void;
  selectedTransaction: string;
}) {
  // 백엔드가 체인의 복사본을 바꿔 검사한 결과와, 그때 적용한 변경 내용
  const [copy, setCopy] = useState<{
    applied: TamperRequest;
    report: TamperReport;
  } | null>(null);
  const chain = lab.nodes[nodeId].chain;
  const [height, setHeight] = useState(() =>
    chain.find(b => b.transactions.some(tx => tx.id === selectedTransaction))?.height ?? 1,
  );
  const [amount, setAmount] = useState("999");
  const [mode, setMode] = useState<TamperMode>("transaction");
  const latest = useRef(0);
  const interaction = useInteraction();
  useEffect(
    () => () => {
      latest.current++;
    },
    [],
  );
  const h = Math.min(height, chain.length - 1);
  const original = chain[h];
  const altered = copy?.report.altered;
  const firstTransfer = (block: typeof original) =>
    block.transactions.find(tx => !tx.kind || tx.kind === "regular") ?? block.transactions[0];
  const output = (block: typeof original) => firstTransfer(block).outputs[0].amount;
  const invalid = chain.length > 1 && mode === "transaction" && (
    !Number.isSafeInteger(Number(amount)) || Number(amount) <= 0 || Number(amount) === output(original)
  );
  useLayoutEffect(() => {
    onInvalidAmount(invalid);
    return () => onInvalidAmount(false);
  }, [invalid, onInvalidAmount]);
  const originalValue = copy?.applied.mode === "header" ? original.timestamp
    : copy ? output(original) : undefined;
  const changedValue = altered && (copy?.applied.mode === "header" ? altered.timestamp : output(altered));
  useLayoutEffect(() => {
    if (!copy || !altered) return;
    const failure = copy.report.checks.find(check => !check.ok);
    const field = copy.applied.mode === "header" ? "시각" : "금액";
    const reason = failure ? `검사 목록에서 ‘${failure.label}’이 실패했어요. 원본은 그대로예요.`
      : copy.report.chainValidation.message;
    onResult(`블록 #${copy.applied.height} 복사본의 ${field} ${originalValue} → ${changedValue}. ${reason}`);
    return () => onResult("");
  }, [copy, altered, originalValue, changedValue, onResult]);
  async function inspect(applied: TamperRequest) {
    const token = ++latest.current;
    try {
      const report = await actions.tamper(nodeId, applied);
      if (report && token === latest.current) setCopy({ applied, report });
    } catch (e) {
      if (token === latest.current) reportError(e);
    }
  }
  function discard() {
    latest.current++;
    setCopy(null);
  }
  return (
    <>
      <Notice>
        정상 체인은 보존하고 복사본만 수정합니다 개별 검사와 체인 전체 검증을
        함께 보며, 첫 실패 이후에도 어떤 관계가 깨지는지 확인하세요
      </Notice>
      {chain.length < 2 ? (
        <Panel title="먼저 거래가 담긴 블록을 채굴하세요">
          <p>
            과거 블록의 변경을 관찰하려면 Genesis 다음에 최소 한 블록이
            필요합니다 두 블록 이상 채굴하면 다음 블록과의 연결 실패도 확인할
            수 있습니다
          </p>
        </Panel>
      ) : (
        <>
          <Panel title="변조 실험 설정" eyebrow="TAMPER LAB">
            {interaction.busy && <p role="status">변조·검증 처리 중…</p>}
            <div className="form-grid">
              <label>
                변조할 블록
                <select
                  value={h}
                  onChange={(e) => {
                    setHeight(Number(e.target.value));
                    discard();
                  }}
                >
                  {chain.slice(1).map((b) => (
                    <option value={b.height} key={b.height}>
                      블록 #{b.height}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                변경할 데이터
                <select
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value as TamperMode);
                    discard();
                  }}
                >
                  <option value="transaction">
                    일반 송금액 (없으면 보상액)
                  </option>
                  <option value="header">블록 시각 +1ms</option>
                </select>
              </label>
              {mode === "transaction" && (
                <label>
                  변경 금액
                  <input
                    data-action="tamper-amount"
                    inputMode="numeric"
                    type="number"
                    min="1"
                    step="1"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      discard();
                    }}
                  />
                </label>
              )}
            </div>
            {mode === "transaction" && (
              <p className="muted">
                블록 #{h}의 {firstTransfer(original).kind === "coinbase" ? "보상" : "첫 일반 거래"} 금액 {output(original)}코인을 복사본에서 변경합니다.
                {selectedTransaction && !original.transactions.some(tx => tx.id === selectedTransaction)
                  ? " 관찰 중인 거래는 이 블록에 없습니다."
                  : selectedTransaction && firstTransfer(original).id !== selectedTransaction
                    ? " 관찰 중인 거래와 이 블록의 첫 거래가 다릅니다." : ""}
              </p>
            )}
            <div className="actions">
              <button
                data-action="tamper"
                disabled={interaction.busy || invalid}
                onClick={() =>
                  interaction.run("변조·검증", () =>
                    inspect({
                      height: h,
                      mode,
                      amount:
                        mode === "transaction" ? Number(amount) : undefined,
                      recomputeHashes: false,
                    }),
                  )
                }
              >
                복사본 변조·검증
              </button>
              <button
                className="secondary"
                disabled={interaction.busy || !copy}
                onClick={() =>
                  copy &&
                  interaction.run("해시 재계산", () =>
                    inspect({ ...copy.applied, recomputeHashes: true }),
                  )
                }
              >
                해시만 재계산
              </button>
              <button
                className="secondary"
                disabled={interaction.busy || !copy}
                onClick={discard}
              >
                복사본 지우기
              </button>
            </div>
          </Panel>
          <div className="two-col">
            <Panel title="원본 · 정상 체인">
              <div className="result good">✓ 원본 검증 통과</div>
              <p>
                첫 출력 금액{" "}
                <b>{output(original)}</b>{" "}
                코인
              </p>
              <p className="label">블록 해시</p>
              <Code>{original.hash}</Code>
              <p className="label">시각</p>
              <Code>{original.timestamp}</Code>
            </Panel>
            <Panel title="실험용 복사본">
              {copy && altered ? (
                <>
                  <p>
                    첫 출력 금액{" "}
                    <b>{output(altered)}</b>{" "}
                    코인
                  </p>
                  <p className="label">저장된 블록 해시</p>
                  <Code>{altered.hash}</Code>
                  <p className="label">실제 헤더를 다시 해시한 값</p>
                  <Code>{copy.report.recomputedHash}</Code>
                  <Validation value={copy.report.chainValidation} />
                </>
              ) : (
                <p className="empty">
                  데이터를 바꾸고 검증 결과를 비교해 보세요
                </p>
              )}
            </Panel>
          </div>
          {copy && altered && (
            <Panel title="어떤 관계가 깨졌을까요?" className="change-flash tamper-report">
              <div className="change-comparison" data-testid="tamper-change" data-action="tamper-result" tabIndex={-1}>
                <strong>
                  {copy.applied.mode === "transaction"
                    ? "송금액 변경"
                    : "블록 시각 변경"}
                </strong>
                <p>{originalValue} → {changedValue}</p>
                <p>
                  {copy.applied.mode === "transaction"
                    ? "서명했던 금액과 달라졌습니다 아래 서명·거래 ID·거래 목록 검사 결과를 함께 확인하세요"
                    : "시각은 헤더의 일부입니다 헤더 해시와 작업증명 검사 결과를 확인하세요"}
                </p>
                <p>
                  {copy.applied.recomputeHashes
                    ? "해시를 다시 계산한 결과입니다 해시를 갱신해도 서명과 다른 블록의 연결까지 자동으로 고쳐지지 않습니다"
                    : "원래 해시를 남겨 둔 채 데이터만 바꾼 결과입니다"}
                </p>
              </div>
              {resultGuide}
              <ul className="diagnostics">
                {copy.report.checks.map(({ label, ok }) => (
                  <li key={label} className={ok ? "good-text" : "bad-text"}>
                    <strong>{ok ? "✓ 일치" : "✕ 실패"}</strong>
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
              {!copy.report.hasNextBlock && (
                <p className="muted">
                  아직 후속 블록이 없습니다 블록을 하나 더 채굴한 뒤 이전
                  블록을 수정하면 연결 실패를 볼 수 있습니다
                </p>
              )}
            </Panel>
          )}
        </>
      )}
      <Panel title="변조 탐지는 왜 가능한가요?" eyebrow="WHAT THIS MEANS">
        <p>
          거래 변경은 서명을 깨뜨립니다 헤더 변경은 블록 해시를 바꿉니다 그
          해시를 고쳐도 작업증명을 다시 만족시켜야 하며, 다음 블록의 연결도
          고쳐야 합니다
        </p>
        <p>
          데이터를 수정하는 행위 자체가 불가능한 것은 아닙니다 실제 Bitcoin은
          노드의 검증과 누적 작업량을 통한 체인 선택으로 과거 기록의 변경을
          어렵게 만듭니다 이 실습은 체인 분기 경쟁과 재구성을 다루지 않습니다
        </p>
      </Panel>
    </>
  );
}
