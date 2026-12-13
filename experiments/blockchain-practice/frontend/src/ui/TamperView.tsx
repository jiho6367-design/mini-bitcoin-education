import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  LabSnapshot,
  NodeId,
  TamperMode,
  TamperReport,
  TamperRequest,
} from "../api/types";
import { Code, Notice, Panel, short, Validation } from "./shared";
import { useInteraction } from "./useInteraction";
import { PracticeReview } from "./PracticeReview";
import type { LabActions } from "./useLab";

export function TamperView({
  lab,
  nodeId,
  actions,
  reportError,
  onResult,
  onInvalidAmount,
  selectedTransaction,
}: {
  lab: LabSnapshot;
  nodeId: NodeId;
  actions: LabActions;
  reportError: (error: unknown) => void;
  onResult: (result: string) => void;
  onInvalidAmount: (invalid: boolean) => void;
  selectedTransaction: string;
}) {
  // 백엔드가 체인의 복사본을 바꿔 검사한 결과와, 그때 적용한 변경 내용
  const [inspection, setCopy] = useState<{
    applied: TamperRequest;
    report: TamperReport;
    before?: TamperReport["checks"];
    nextHash?: string;
  } | null>(null);
  const chain = lab.nodes[nodeId].chain;
  const [height, setHeight] = useState(() =>
    chain.find(b => b.transactions.some(tx => tx.id === selectedTransaction))?.height ?? 1,
  );
  const [amount, setAmount] = useState("999");
  const [picked, setPicked] = useState("");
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
  const nextHash = chain[h + 1]?.hash;
  // Do not pair a previous report with a new branch or a newly arrived child.
  const copy = inspection?.applied.blockHash === original.hash && inspection?.nextHash === nextHash
    ? inspection : null;
  const altered = copy?.report.altered;
  const transfers = original.transactions.filter(tx => !tx.kind || tx.kind === "regular");
  const target = transfers.find(tx => tx.id === (picked || selectedTransaction))
    ?? transfers[0] ?? original.transactions[0];
  const reward = target?.kind === "coinbase";
  const amountLabel = reward ? "보상액" : "송금액";
  const output = (block: typeof original) =>
    block.transactions.find(tx => tx.id === target?.id)?.outputs[0].amount;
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
    const field = copy.applied.mode === "header" ? "시각" : reward ? "보상액" : "금액";
    const reason = failure ? `검사 목록에서 ‘${failure.label}’이 실패했어요. 원본은 그대로예요.`
      : copy.report.chainValidation.message;
    onResult(`블록 #${copy.applied.height} 복사본의 ${field} ${originalValue} → ${changedValue}. ${reason}`);
    return () => onResult("");
  }, [copy, altered, originalValue, changedValue, reward, onResult]);
  async function inspect(applied: TamperRequest) {
    const token = ++latest.current;
    try {
      const report = await actions.tamper(nodeId, applied);
      if (report && token === latest.current) setCopy({
        applied, report, nextHash,
        before: applied.recomputeHashes ? copy?.before ?? copy?.report.checks : undefined,
      });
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
        Node {nodeId}의 복사본만 수정합니다. 원본을 보존한 채 어떤 검사에서 변경을 알아내는지 확인하세요.
      </Notice>
      {chain.length < 2 ? (
        <Panel title="먼저 거래가 담긴 블록을 채굴하세요">
          <p>
            과거 블록의 변경을 관찰하려면 Genesis 다음에 최소 한 블록이
            필요합니다. 블록을 두 개 이상 채굴하면 다음 블록과의 연결도 검사할 수 있습니다.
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
                    setPicked("");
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
                    {amountLabel}
                  </option>
                  <option value="header">블록 시각 +1ms</option>
                </select>
              </label>
              {mode === "transaction" && transfers.length > 1 && (
                <label>
                  변조할 거래
                  <select value={target.id} onChange={e => { setPicked(e.target.value); discard(); }}>
                    {transfers.map((tx, index) => (
                      <option value={tx.id} key={tx.id}>
                        {index + 1} · {tx.outputs[0].amount}코인 · {short(tx.id, 6)}
                        {tx.id === selectedTransaction ? " (관찰 중)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {mode === "transaction" && (
                <label>
                  변경 금액
                  <input
                    data-action="tamper-amount"
                    aria-invalid={invalid}
                    aria-describedby="tamper-target"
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
              <p id="tamper-target" className="muted">
                블록 #{h} · {amountLabel} {output(original)}코인 · 거래 ID {short(target.id, 8)}
                {selectedTransaction && !original.transactions.some(tx => tx.id === selectedTransaction)
                  ? " 관찰 중인 거래는 이 블록에 없습니다."
                  : selectedTransaction && target.id !== selectedTransaction
                    ? " 현재 관찰 중인 거래와 다른 거래를 선택했습니다." : ""}
                {invalid && <strong className="bad-text" role="alert"> {output(original)}과 다른 양의 정수를 입력하세요.</strong>}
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
                      blockHash: original.hash,
                      transactionId: target.id,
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
                {amountLabel}{" "}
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
                    {amountLabel}{" "}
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
            <Panel title="어떤 관계가 깨졌을까요?" className="change-flash">
              <div className="change-comparison" data-testid="tamper-change" data-action="tamper-result" tabIndex={-1}>
                <strong>
                  {copy.applied.mode === "transaction"
                    ? amountLabel + " 변경"
                    : "블록 시각 변경"}
                </strong>
                <p>{originalValue} → {changedValue}</p>
                <p>
                  {copy.applied.mode === "transaction"
                    ? reward
                      ? "채굴 보상에는 송금 서명이 없습니다. 보상 거래의 식별자와 지급 금액을 확인하세요."
                      : "서명한 금액과 달라졌습니다. 전자서명과 거래 ID 검사 결과를 확인하세요."
                    : "시각은 블록 헤더에 들어갑니다. 헤더 해시와 작업증명 검사 결과를 확인하세요."}
                </p>
                <p>
                  {copy.applied.recomputeHashes
                    ? "거래 목록과 블록 해시를 다시 계산했습니다. 넌스와 다음 블록은 그대로입니다."
                    : "원래 해시를 남겨 둔 채 데이터만 바꿨습니다."}
                </p>
              </div>
              <ul className="diagnostics">
                {copy.report.checks.map(({ label, ok }, index) => (
                  <li key={label} className={ok ? "good-text" : "bad-text"}>
                    <strong>
                      {copy.before && copy.before[index]?.ok !== ok && (
                        <span>{copy.before[index]?.ok ? "일치" : "실패"} → </span>
                      )}
                      {ok ? "✓ 일치" : "✕ 실패"}
                    </strong>
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
              {!copy.report.hasNextBlock && (
                <p className="muted">
                  뒤에 연결된 블록이 없습니다. 블록을 하나 더 채굴한 뒤 이 블록의 금액을 바꾸고
                  ‘해시만 재계산’을 누르면 다음 블록의 연결이 끊기는 것을 확인할 수 있습니다.
                </p>
              )}
              <PracticeReview key={original.hash + target.id + copy.applied.mode}
                chain={chain} tx={target} mode={copy.applied.mode} />
            </Panel>
          )}
        </>
      )}
      <Panel title="변조 탐지는 왜 가능한가요?" eyebrow="WHAT THIS MEANS">
        <p>
          송금액을 바꾸면 원래 서명이 맞지 않습니다. 거래 목록의 해시까지 새로 계산하면
          블록의 헤더가 바뀝니다. 다음 블록은 여전히 예전 해시를 가리킵니다.
        </p>
        <p>
          새 해시도 난이도 조건을 만족해야 합니다. 같은 넌스로 우연히 조건을 만족하더라도
          노드는 서명과 거래 규칙, 앞 블록과의 연결을 각각 검사합니다.
        </p>
      </Panel>
    </>
  );
}
