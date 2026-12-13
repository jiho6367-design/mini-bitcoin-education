import { describe, expect, it } from "vitest";
import type {
  Block, DraftResult, LabSnapshot, MiningSnapshot, RaceSnapshot, Transaction, ValidationResult,
} from "../api/types";
import scenarios from "../test-fixtures/lab-scenarios.json";
import type { TransactionLesson } from "./learning";
import { practiceStep, type PracticeInputs } from "./practiceStep";

const sample = scenarios.learning as unknown as {
  draft: DraftResult;
  secondDraft: DraftResult;
  signed: Transaction;
  wrong: Transaction;
  validation: ValidationResult;
  wrongValidation: ValidationResult;
  initial: LabSnapshot;
  submitted: LabSnapshot;
  otherNodeAccepted: LabSnapshot;
  minedAtA: LabSnapshot;
  oneMessageLeft: LabSnapshot;
  afterWrong: LabSnapshot;
  delivered: LabSnapshot;
  candidate: Block;
};
const draft: TransactionLesson = { ...sample.draft, origin: "A", phase: "draft" };
const signed: TransactionLesson = { ...draft, phase: "signed", signed: sample.signed };
const sent: TransactionLesson = { ...signed, phase: "validated", checked: sample.signed, validation: sample.validation };
const form = { sender: "", receiver: "", amount: "30", fee: "1" };
const idle: PracticeInputs["mining"] = {
  status: "idle", attempts: 0, elapsedMs: 0, observationMs: 0, samples: [], mode: "fast",
};
const base: PracticeInputs = {
  page: 1, walletCount: 2, composer: form, lab: sample.initial, nodeId: "A", lesson: null,
  guided: true, automatic: false, tamperResult: false, mining: idle,
};
function guide(changes: Partial<PracticeInputs>) {
  const input = { ...base, ...changes };
  const next = practiceStep(input);
  // Every transition has a concrete destination and a label for the navigation control.
  expect(next.target).toBeTruthy();
  if (input.page !== next.page) {
    expect(next.button).toBeTruthy();
    expect(next.kind).toBe("action");
  }
  return next;
}

function ready() {
  const lab = structuredClone(sample.otherNodeAccepted);
  lab.nodes.C = { ...structuredClone(lab.nodes.B), id: "C" };
  lab.queue = [];
  return lab;
}
function race(): RaceSnapshot {
  const job: MiningSnapshot = { ...idle, node: "A", status: "paused", jobId: "a", seq: 1,
    message: null, nextTickInMs: null, block: structuredClone(sample.candidate) };
  return {
    id: "first", status: "paused", seq: 1, mode: "fast", guided: true, message: "", advance: null,
    enabled: { A: true, B: true, C: true }, completed: [],
    jobs: { A: job, B: { ...structuredClone(job), node: "B", jobId: "b" },
      C: { ...structuredClone(job), node: "C", jobId: "c" } },
  };
}

describe("실습 준비와 송금 조건", () => {
  it("예제와 직접 시작의 실제 지갑 개수에 맞는 버튼만 가리킨다", () => {
    const start = (walletCount: number) => guide({ page: 0, lab: null, walletCount });
    expect(start(0)).toMatchObject({ page: 0, target: "start", text: expect.stringContaining("직접 시작") });
    expect(start(1)).toMatchObject({ target: "add-wallet", text: expect.stringContaining("Bob") });
    for (const n of [2, 4]) expect(start(n)).toMatchObject({ target: "start", text: expect.stringContaining("생성한 지갑") });
  });

  it.each([
    [{ sender: "없는 주소" }, "sender"],
    [{ receiver: "없는 주소" }, "receiver"],
    [{ receiver: sample.initial.wallets[0].address }, "draft"],
    [{ sender: sample.initial.wallets[1].address, receiver: sample.initial.wallets[0].address }, "sender"],
    [{ amount: "" }, "amount"], [{ amount: "1.1" }, "amount"], [{ amount: "100" }, "amount"],
    [{ fee: "" }, "fee"], [{ fee: "-1" }, "fee"], [{ fee: "100" }, "fee"],
    [{ amount: "100", fee: "0" }, "draft"],
  ] as const)("작성 전 입력 %o 확인", (change, target) => {
    expect(guide({ composer: { ...form, ...change } }).target).toBe(target);
  });

  it("자동 선택, 직접 선택 없음, 사용 가능한 입력과 예약된 입력을 구별한다", () => {
    const [key] = Object.keys(sample.initial.nodes.A.utxos);
    expect(guide({}).target).toBe("draft");
    expect(guide({ manualInputs: [] }).target).toBe("inputs");
    expect(guide({ manualInputs: ["missing"] }).target).toBe("inputs");
    expect(guide({ manualInputs: [key] }).target).toBe("draft");
    expect(guide({ lab: sample.submitted, manualInputs: [key] }).target).toBe("mempool");
  });

  it("채굴 보상의 직접 선택 가능 여부는 다음 블록 높이 기준으로 바뀐다", () => {
    const lab = structuredClone(sample.initial);
    const [key] = Object.keys(lab.nodes.A.utxos);
    Object.assign(lab.nodes.A.utxos[key], { coinbase: true, createdHeight: 1 });
    lab.nodes.A.chain[0].height = 99;
    expect(guide({ lab, manualInputs: [key] }).target).toBe("inputs");
    lab.nodes.A.chain[0].height = 100;
    expect(guide({ lab, manualInputs: [key] }).target).toBe("draft");
  });
});

describe("작성·서명·검증과 거래별 안내", () => {
  it("화면을 먼저 바꿔도 아직 마치지 않은 단계로 돌아간다", () => {
    for (const page of [0, 2, 3, 4, 5]) {
      expect(guide({ page })).toMatchObject({ page: 1, target: "draft" });
      expect(guide({ page, lesson: draft })).toMatchObject({ page: 1, target: "sign" });
      expect(guide({ page, lesson: signed })).toMatchObject({ page: 1, target: "submit" });
    }
  });

  it("거래에 필요한 출력을 받지 않은 노드에서 검증을 반복시키지 않는다", () => {
    const lesson: TransactionLesson = { ...sample.secondDraft, origin: "A", phase: "draft" };
    const lab = sample.minedAtA;
    expect(guide({ lab, lesson, nodeId: "B" })).toMatchObject({ target: "node", text: expect.stringContaining("Node A") });
    expect(guide({ lab, lesson, nodeId: "A" }).target).toBe("sign");
    const mining = { ...idle, status: "paused" as const, node: "B" as const, block: sample.candidate };
    expect(guide({ lab, lesson, nodeId: "B", mining }).target).toBe("stop");
    const busy = { ...lab, race: { ...race(), status: "running" as const } };
    expect(guide({ lab: busy, lesson, nodeId: "B" }).target).toBe("race-start");
  });

  it("이미 예약된 입력을 쓰려고 늦게 수신한 노드로 바꾸는 경로를 제안하지 않는다", () => {
    const conflict = { ...signed, signed: { ...sample.signed, id: "different" } };
    const next = guide({ lab: sample.submitted, lesson: conflict });
    expect(next).toMatchObject({ page: 2, target: "mempool", text: expect.stringContaining("더 이상") });
  });

  it("거부된 서명 사본은 원본이나 대기열의 다른 거래로 오인하지 않는다", () => {
    const lesson = { ...sent, checked: sample.wrong, validation: sample.wrongValidation };
    expect(guide({ lab: sample.afterWrong, lesson })).toMatchObject({
      kind: "result", target: "validation", text: expect.stringContaining("원래 거래"),
    });
    expect(guide({ lab: sample.initial, lesson, page: 4 })).toMatchObject({
      page: 1, target: "validation", text: expect.stringContaining("원본 서명"),
    });
  });

  it("이중 지출은 재제출 대신 원래 대기 거래를 확인하도록 한다", () => {
    const lesson = { ...sent, checked: sample.wrong, signed: sample.wrong,
      validation: { ...sample.wrongValidation, code: "DOUBLE_SPEND" } };
    expect(guide({ lab: sample.submitted, lesson })).toMatchObject({
      kind: "result", target: "validation", text: expect.stringContaining("같은 입력"),
    });
  });

  it("승인된 거래가 관찰 노드에 있을 때만 해당 화면의 검증 결과 확인 버튼을 안내한다", () => {
    const input = { lab: sample.submitted, lesson: sent };
    expect(guide(input)).toMatchObject({ page: 1, target: "review" });
    expect(guide({ ...input, nodeId: "C" })).toMatchObject({ page: 2, target: "mempool" });
    expect(guide({ ...input, lesson: { ...sent, phase: "mempool" } }).target).toBe("automatic");
    expect(guide({ lesson: sent, page: 4 })).toMatchObject({ kind: "result", target: "chains" });
  });

  it("서로 다른 거래로 대기열이 찼어도 선택 거래의 실제 전파 여부를 따른다", () => {
    const lab = structuredClone(sample.submitted);
    for (const key of ["B", "C"] as const) lab.nodes[key].mempool.push({ ...sample.signed, id: "another" });
    const input = { lab, page: 3, lesson: sent };
    expect(guide(input)).toMatchObject({ page: 4, target: "automatic" });
    lab.queue[0].payloadId = "another";
    lab.queue[1].to = "A";
    expect(guide(input).target).toBe("single-mine");
    expect(guide({ ...input, nodeId: "C" }).target).toBe("node");
    expect(guide({ ...input, guided: false }).target).toBe("mine");
    lab.nodes.A.canStartMining = false;
    expect(guide(input).target).toBe("chains");
  });
});

describe("채굴과 블록 전파", () => {
  it("자동 전달을 켜면 노드 관찰로 바뀌고 거래만 전파된 뒤에는 채굴을 준비한다", () => {
    const input = { lab: sample.submitted, lesson: sent, page: 4 };
    expect(guide(input).target).toBe("automatic");
    expect(guide({ ...input, automatic: true })).toMatchObject({ kind: "result", target: "chains" });
    expect(guide({ ...input, automatic: true, lab: ready() })).toMatchObject({ page: 3, target: "mine" });
  });

  it("현재 경쟁의 유효한 후보만 본다. 참여 중인 후보가 없으면 채굴자를 먼저 켠다", () => {
    const lab = { ...ready(), race: race() };
    const input = { page: 3, lab, lesson: sent };
    expect(guide(input).target).toBe("race-start");
    lab.race.enabled = { A: false, B: false, C: false };
    expect(guide(input).target).toBe("miner-A");
    lab.race.enabled.C = true;
    lab.race.status = "running";
    expect(guide(input)).toMatchObject({ target: "race-start", text: expect.stringContaining("해시") });
    lab.race.status = "paused";
    for (const job of Object.values(lab.race.jobs)) job.block.previousHash = "old tip";
    expect(guide(input).target).toBe("mine");
    lab.race.jobs.A.block = sample.candidate;
    lab.race.status = "stopped";
    expect(guide(input).target).toBe("mine");
  });

  it("다른 거래의 후보에 선택 거래가 있다고 안내하지 않는다", () => {
    const lab = { ...ready(), race: race() };
    for (const job of Object.values(lab.race.jobs)) job.block.transactions = [];
    const input = { page: 3, lab, lesson: sent };
    expect(guide(input).target).toBe("mine");
    lab.race.status = "running";
    expect(guide(input).text).toContain("선택 거래를 담은 유효한 후보가 없습니다");
  });

  it("한 채굴자의 진행 중·일시정지·완료와 관계없는 후보를 구별한다", () => {
    const input = { page: 3, lab: sample.submitted, lesson: sent };
    const mining = { ...idle, block: sample.candidate, node: "A" as const };
    expect(guide({ ...input, mining: { ...mining, status: "running" } }).target).toBe("pause");
    expect(guide({ ...input, mining: { ...mining, status: "paused" } }).text).toContain("계속 채굴");
    expect(guide({ ...input, mining: { ...mining, status: "paused", block: sample.initial.genesis } }).target).toBe("stop");
    const stale = { ...sample.candidate, previousHash: "prior-tip" };
    expect(guide({ ...input, mining: { ...mining, status: "paused", block: stale } }).target).toBe("stop");
    expect(guide({ ...input, mining: { ...mining, status: "found" } }).target).toBe("automatic");
  });

  it("보상 성숙 빠른 진행에서는 사용 중지된 참여 버튼을 제안하지 않는다", () => {
    const lab = { ...ready(), race: race() };
    lab.race.advance = { reward: "output", node: "A", startHeight: 1, height: 25 };
    lab.race.enabled = { A: false, B: false, C: false };
    expect(guide({ page: 3, lab, lesson: sent })).toMatchObject({
      target: "race-start", text: expect.stringContaining("성숙"),
    });
  });

  it("거래 수신과 블록 전파를 나누고, 완료 뒤 잔액과 변조 실험으로 이어진다", () => {
    const input = { page: 4, lesson: sent };
    const lab = sample.delivered;
    expect(guide({ ...input, lab: sample.minedAtA }).target).toBe("automatic");
    expect(guide({ ...input, lab: sample.oneMessageLeft, automatic: true }).target).toBe("chains");
    expect(guide({ ...input, lab })).toMatchObject({ page: 1, target: "balances" });
    expect(guide({ ...input, lab, page: 1 })).toMatchObject({ page: 5, target: "tamper" });
    expect(guide({ ...input, lab, page: 5 }).target).toBe("tamper");
    expect(guide({ ...input, lab, page: 5, tamperResult: true })).toMatchObject({ kind: "result", target: "tamper-result" });
  });

  it("이미 채택한 블록을 다시 보내는 메시지, 다른 블록, 거래만 있어도 완료로 보지 않는다", () => {
    const lab = structuredClone(sample.minedAtA);
    const block = lab.queue.find(message => message.kind === "block")!;
    lab.queue = [lab.queue[0], { ...block, to: "A" }, { ...block, payloadId: "other" }];
    expect(guide({ page: 4, lab, lesson: sent })).toMatchObject({ kind: "result", target: "chains" });
  });

  it("유효하지 않은 체인과 같은 거래가 서로 다른 블록에 들어간 분기를 구별한다", () => {
    const lab = structuredClone(sample.delivered);
    const input = { page: 4, lab, lesson: sent };
    lab.nodes.C.chain[1] = { ...lab.nodes.C.chain[1], hash: "fork" };
    expect(guide(input)).toMatchObject({ target: "chains", text: expect.stringContaining("서로 다른 블록") });
    lab.nodes.C.chainValidation = { ...sample.validation, valid: false };
    expect(guide(input)).toMatchObject({ target: "chains", text: expect.stringContaining("실패한 체인") });
  });
});
