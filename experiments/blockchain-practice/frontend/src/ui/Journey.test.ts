import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DraftResult, LabSnapshot, Transaction, ValidationResult } from "../api/types";
import scenarios from "../test-fixtures/lab-scenarios.json";
import { Journey } from "./Journey";
import type { TransactionLesson } from "./learning";

const sample = scenarios.learning as unknown as {
  draft: DraftResult;
  signed: Transaction;
  wrong: Transaction;
  validation: ValidationResult;
  wrongValidation: ValidationResult;
  initial: LabSnapshot;
  submitted: LabSnapshot;
  otherNodeAccepted: LabSnapshot;
  minedAtA: LabSnapshot;
  oneMessageLeft: LabSnapshot;
  delivered: LabSnapshot;
};
const signed: TransactionLesson = {
  ...sample.draft, signed: sample.signed, origin: "A", phase: "signed",
};

function render(lesson: TransactionLesson, lab: LabSnapshot = sample.initial, automatic?: boolean) {
  return renderToStaticMarkup(createElement(Journey, {
    lab, current: lesson, history: [], automatic, onSelect: () => undefined,
  }));
}

function expectCounts(html: string, received: number, included: number) {
  const visible = html.replace(/<[^>]*>/g, "");
  expect(visible).toContain("거래 수신 " + received + " / 3");
  expect(visible).toContain("블록 포함 " + included + " / 3");
  expect(html.match(/data-active="true"/g) ?? []).toHaveLength(received + included);
}

describe("개인 통합 실습의 거래 여정", () => {
  it("서명 전에는 금액 비율을 그리지 않고 서명 후에는 수수료 0도 그대로 표시한다", () => {
    expect(render({ ...signed, signed: undefined, phase: "draft" })).toBe("");
    const html = render(signed);
    expect(html).toContain('aria-label="거래 여정"');
    expectCounts(html, 0, 0);
    expect(html).toContain("아직 제출 전");
    expect(html.replace(/<[^>]*>/g, "")).toContain("입력 100 → 송금 30 + 거스름돈 70 + 수수료 0");
    expect(html).toContain('viewBox="0 0 100 1"');
    expect(html).toContain('class="journey-sent" width="30"');
    expect(html).toContain('class="journey-change" x="30" width="70"');
    expect(html).not.toContain('<rect class="journey-fee"');
  });

  it("여러 입력과 거스름돈이 없는 거래에서 수수료의 실제 비율을 유지한다", () => {
    const inputs = [{ ...signed.inputs[0], amount: 40 }, { ...signed.inputs[0], outputIndex: 1, amount: 60 }];
    const tx = { ...sample.signed, inputs, outputs: [{ ...sample.signed.outputs[0], amount: 99 }] };
    const html = render({ ...signed, inputs, signed: tx });
    expect(html.replace(/<[^>]*>/g, "")).toContain("입력 100 → 송금 99 + 거스름돈 0 + 수수료 1");
    expect(html).toContain("UTXO 2개");
    expect(html).toContain('class="journey-fee" x="99" width="1"');
    expect(html).not.toContain('<rect class="journey-change"');
  });

  it("위조 서명과 정상 제출 거래의 상태를 구분한다", () => {
    const html = render({ ...signed, checked: sample.wrong, validation: sample.wrongValidation }, sample.submitted);
    expectCounts(html, 0, 0);
    expect(html).toContain('data-state="rejected"');
    expect(html).toContain("검증 거부");
    expect(html).not.toContain("journey-allocation");
    expect(html).not.toContain('data-state="pending"');
  });

  it("참조가 다른 입력, 부정확한 금액, 과지출, 불명확한 출력에는 비율을 만들지 않는다", () => {
    const mismatch = { ...signed.inputs[0], outputIndex: 1 };
    const other = { ...sample.signed.outputs[1], address: "unknown" };
    for (const lesson of [
      { ...signed, inputs: [mismatch] },
      { ...signed, inputs: [{ ...signed.inputs[0], amount: Number.NaN }] },
      { ...signed, inputs: [{ ...signed.inputs[0], amount: 99 }] },
      { ...signed, signed: { ...sample.signed, outputs: [sample.signed.outputs[0], other] } },
    ]) {
      const html = render(lesson);
      expect(html).toContain("비율을 표시하지 않았어요");
      expect(html).not.toMatch(/NaN|수수료 -|journey-allocation/);
    }
  });

  it("블록에 처음 포함된 노드와 전파를 마친 뒤의 상태를 각각 반영한다", () => {
    const current = { ...signed, validation: sample.validation };
    const pending = render(current, sample.submitted);
    expect(pending).toContain('data-state="pending"');
    expect(pending).toContain("블록에 포함한 노드 0 / 3");
    const first = render(current, sample.minedAtA);
    expectCounts(first, 1, 1);
    expect(first).toContain("블록에 포함한 노드 1 / 3");
    expect(first).toContain('data-testid="presence-A">✓ 블록 #1 포함');
    expect(first).toContain('data-testid="presence-B">○ 미수신');
    expect(render(current, sample.delivered)).toContain("블록에 포함한 노드 3 / 3");
  });

  it("자동 전달로 세 노드가 거래를 받아도 채굴 전에는 블록 포함 수가 0이다", () => {
    const current = { ...signed, validation: sample.validation };
    const first = render(current, sample.submitted, false);
    expectCounts(first, 1, 0);
    expect(first).toContain("‘메시지 자동 전달’을 켜");
    const second = render(current, sample.otherNodeAccepted, true);
    expectCounts(second, 2, 0);
    expect(second).toContain("메시지 자동 전달이 켜져");
    const pending = structuredClone(sample.otherNodeAccepted);
    pending.nodes.C.mempool = [sample.signed];
    pending.queue = [];
    const allWaiting = render(current, pending, true);
    expectCounts(allWaiting, 3, 0);
    expect(allWaiting).toContain("자동 전달만으로는 블록이 생기지 않아요");
    const partial = render(current, sample.oneMessageLeft, true);
    expectCounts(partial, 3, 2);
    expect(partial).toContain("블록을 채택하면");
    const delivered = render(current, sample.delivered, true);
    expectCounts(delivered, 3, 3);
    expect(delivered).toContain("세 노드의 현재 체인");
  });

  it("같은 거래를 포함한 분기와 현재 체인에서 빠진 거래를 구별한다", () => {
    const current = { ...signed, validation: sample.validation };
    const fork = structuredClone(sample.delivered);
    fork.nodes.C.chain[1].hash = "other-block";
    const differentBlocks = render(current, fork);
    expectCounts(differentBlocks, 3, 3);
    expect(differentBlocks).toContain("서로 다른 블록");
    fork.nodes.C.chain.pop();
    fork.nodes.C.branches = [{ hash: "other-block", previousHash: fork.genesis.hash, height: 1, active: false, work: "16" }];
    fork.queue = [{ ...sample.submitted.queue[0], to: "C", payloadId: "another-tx" }];
    const removed = render(current, fork);
    expectCounts(removed, 2, 2);
    expect(removed).toContain('data-testid="presence-C">○ 현재 기록 없음');
    expect(removed).not.toContain("‘메시지 자동 전달’을 켜");
    fork.nodes.C.mempool = [sample.signed];
    expectCounts(render(current, fork), 3, 2);
  });

  it("현재 체인에 기록된 여부와 체인 검증 결과를 혼동하지 않는다", () => {
    const lab = structuredClone(sample.delivered);
    lab.nodes.C.chainValidation = { ...lab.nodes.C.chainValidation, valid: false };
    const invalid = render(signed, lab);
    expectCounts(invalid, 3, 3);
    expect(invalid).toContain("검증에 실패한 체인");
    expect(invalid).not.toContain("세 노드의 현재 체인");
  });

  it("선택한 거래 ID에만 반응하고 한 노드를 두 번 세지 않는다", () => {
    const lab = structuredClone(sample.delivered);
    lab.nodes.A.mempool = [sample.signed];
    expectCounts(render(signed, lab), 3, 3);
    const other = { ...signed, signed: { ...sample.signed, id: "other" }, validation: sample.validation };
    const selected = renderToStaticMarkup(createElement(Journey, {
      lab, current: other, history: [signed], onSelect: () => undefined,
    }));
    expectCounts(selected, 0, 0);
    expect(selected).toContain('value="other" selected=""');
    expect(selected).toContain('data-testid="journey-allocation"');
    expect(selected).not.toContain("아직 제출 전");
  });
});
