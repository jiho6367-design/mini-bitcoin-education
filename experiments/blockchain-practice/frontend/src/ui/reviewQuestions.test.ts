import { describe, expect, it } from "vitest";
import type { Block, LabSnapshot, Transaction } from "../api/types";
import scenarios from "../test-fixtures/lab-scenarios.json";
import { reviewQuestions } from "./reviewQuestions";

const { signed, delivered } = scenarios.learning as unknown as { signed: Transaction; delivered: LabSnapshot };
const chain = delivered.nodes.A.chain;

describe("복사본을 검사한 뒤 복습", () => {
  it("수수료가 0인 실습의 입력과 거스름돈을 확인한다", () => {
    const questions = reviewQuestions(chain, signed, "transaction");
    expect(questions).toHaveLength(3);
    expect(questions.map(q => q.choices[q.answer])).toEqual(["세 노드의 대기열에 있다", "0코인", "거래 전자서명"]);
    expect(questions[1].why).toContain("100 − 30 − 70 = 0");
  });

  it("여러 입력과 거스름돈 없는 송금을 계산하고 중복 선택지를 만들지 않는다", () => {
    const tx = { ...signed, inputs: [{ txId: "first", outputIndex: 0 }, { txId: "other", outputIndex: 0 }],
      outputs: [{ address: "recipient", amount: 48 }] };
    const blocks = [{ transactions: [
      { id: "first", outputs: [{ amount: 19 }] }, { id: "other", outputs: [{ amount: 31 }] }, tx,
    ] }] as Block[];
    const questions = reviewQuestions(blocks, tx, "header");
    expect(questions[1].why).toContain("50 − 48 − 0 = 2");
    expect(questions[1].choices[questions[1].answer]).toBe("2코인");
    expect(questions[2].topic).toBe("블록 연결");
    expect(questions.every(q => new Set(q.choices).size === 3)).toBe(true);
  });

  it("보상 거래와 입력이 보이지 않는 과거 거래의 수수료를 추측하지 않는다", () => {
    const reward = { ...signed, kind: "coinbase" as const, inputs: [] };
    expect(reviewQuestions(chain, reward, "transaction").map(q => q.topic))
      .toEqual(["전파와 기록", "채굴 보상", "보상 검증"]);
    expect(reviewQuestions([], signed, "transaction")[1].topic).toBe("채굴 보상");
  });
});
