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
  minedAtA: LabSnapshot;
  delivered: LabSnapshot;
};
const signed: TransactionLesson = {
  ...sample.draft, signed: sample.signed, origin: "A", phase: "signed",
};

function render(lesson: TransactionLesson, lab: LabSnapshot = sample.initial) {
  return renderToStaticMarkup(createElement(Journey, {
    lab, current: lesson, history: [], onSelect: () => undefined,
  }));
}

describe("개인 통합 실습의 거래 여정", () => {
  it("서명 전에는 금액 비율을 그리지 않고 서명 후에는 수수료 0도 그대로 표시한다", () => {
    expect(render({ ...signed, signed: undefined, phase: "draft" })).toBe("");
    const html = render(signed);
    expect(html).toContain('aria-label="거래 여정"');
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
    expect(first).toContain("블록에 포함한 노드 1 / 3");
    expect(first).toContain('data-testid="presence-A">✓ 블록 #1 포함');
    expect(first).toContain('data-testid="presence-B">○ 미수신');
    expect(render(current, sample.delivered)).toContain("블록에 포함한 노드 3 / 3");
  });
});
