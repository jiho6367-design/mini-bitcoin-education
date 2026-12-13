import { NODE_IDS, type Block, type LabSnapshot, type NodeId, type NodeSnapshot } from "../api/types";
import { lessonId, type TransactionLesson } from "./learning";
import { transactionPresence } from "./learningInsights";
import type { MiningState } from "./useLab";

export type PracticeStep = {
  page: number;
  target?: string;
  title: string;
  text: string;
  kind: "action" | "result";
  button?: string;
};

export type PracticeInputs = {
  page: number;
  lab: LabSnapshot | null;
  walletCount: number;
  composer: { sender: string; receiver: string; amount: string; fee: string };
  manualInputs?: string[];
  lesson: TransactionLesson | null;
  mining: MiningState;
  nodeId: NodeId;
  guided: boolean;
  automatic: boolean;
  tamperResult: boolean;
};

function step(page: number, target: string, title: string, text: string,
  button: string, kind: PracticeStep["kind"] = "action"): PracticeStep {
  return { page, target, title, text, button, kind };
}

function compareChains(text: string) {
  return step(4, "chains", "노드별 기록 비교하기", text, "노드 기록 비교하기", "result");
}

function relay(automatic: boolean, included: number) {
  const title = included ? "나머지 노드에 블록 전달하기" : "세 노드에 거래 전달하기";
  const button = included ? "전달 상태 살펴보기" : "거래 전달 살펴보기";
  if (automatic) {
    return step(4, "chains", "메시지 자동 전달 중",
      included ? "노드가 블록을 검증하고 채택할 때마다 ‘블록 포함’ 수가 늘어납니다."
        : "‘거래 수신’이 늘어나는지 확인하세요. 대기열에 들어간 거래는 아직 블록에 기록되지 않았습니다.",
      button, "result");
  }
  return step(4, "automatic", title, included
    ? "일부 노드에 블록이 반영됐습니다. ‘메시지 자동 전달’을 켜고 나머지 노드의 검증 결과를 확인하세요."
    : "‘메시지 자동 전달’을 켜세요. 세 노드가 거래를 받아 대기열에 넣으면 채굴을 준비할 수 있습니다.", button);
}

function wallet(target: string, title: string, text: string) {
  return step(1, target, title, text, "거래부터 준비하기");
}

function choosePending(text: string) {
  return step(2, "mempool", "대기 거래 확인하기", text, "대기 상태 살펴보기", "result");
}

function spendable(node: NodeSnapshot, key: string) {
  const u = node.utxos[key];
  return !!u && !node.reserved.includes(key)
    && (!u.coinbase || node.chain.at(-1)!.height + 1 - (u.createdHeight ?? 0) >= 100);
}

// Use the selected node's spendable amount, not the wallet's confirmed balance.
// An empty manual selection is different from automatic input selection.
function compose(input: PracticeInputs, lab: LabSnapshot): PracticeStep {
  const { composer, manualInputs, nodeId } = input;
  const node = lab.nodes[nodeId];
  const wallets = [...lab.wallets, ...Object.values(lab.minerWallets ?? {})];
  const sender = composer.sender || lab.wallets[0]?.address;
  const receiver = composer.receiver || lab.wallets[1]?.address;
  const amount = Number(composer.amount);
  const fee = Number(composer.fee);
  if (!wallets.some(w => w.address === sender))
    return wallet("sender", "보내는 지갑 고르기", "현재 실습에서 잔액이 있는 지갑을 선택하세요.");
  if (!wallets.some(w => w.address === receiver))
    return wallet("receiver", "받는 지갑 고르기", "송금액을 받을 지갑을 선택하세요.");
  if (!Number.isSafeInteger(amount) || amount < 1)
    return wallet("amount", "송금액 확인하기", "송금액에 1 이상의 정수를 입력하세요.");
  if (!composer.fee.trim() || !Number.isSafeInteger(fee) || fee < 0)
    return wallet("fee", "수수료 확인하기", "수수료에 0 이상의 정수를 입력하세요.");

  const available = node.balances[sender]?.spendable ?? 0;
  if (!available) {
    const funded = wallets.find(w => node.balances[w.address]?.spendable > 0);
    if (funded) return wallet("sender", "보내는 지갑 바꾸기",
      `Node ${nodeId}에서 지금 쓸 수 있는 잔액이 없습니다. ${funded.name} 지갑을 선택해 보세요.`);
    if (node.mempool.length) return choosePending(
      "대기 거래에 사용한 입력은 예약됩니다. ‘관찰 거래’에서 먼저 보낸 거래를 골라 채굴 과정을 이어 가세요.");
    return step(1, "balances", "사용 가능한 잔액 확인하기",
      "미성숙한 보상과 예약된 입력은 쓸 수 없습니다. 관찰 노드의 잔액과 블록 수신 상태를 확인하세요.", "잔액 확인하기", "result");
  }
  if (fee >= available)
    return wallet("fee", "수수료 확인하기", `사용 가능 금액은 ${available}코인입니다. 송금액이 남도록 수수료를 줄이세요.`);
  if (amount > available - fee)
    return wallet("amount", "송금액 확인하기", `수수료 ${fee}코인을 제외하고 지금 최대 ${available - fee}코인을 보낼 수 있습니다.`);
  if (manualInputs) {
    const selected = Object.entries(node.utxos).filter(([key, u]) =>
      manualInputs.includes(key) && u.address === sender && spendable(node, key));
    const total = selected.reduce((sum, [, u]) => sum + u.amount, 0);
    if (selected.length !== manualInputs.length || total < amount + fee)
      return wallet("inputs", "사용할 입력 고르기",
        `송금액과 수수료를 합쳐 ${amount + fee}코인 이상이 되도록 미사용 출력을 고르거나 ‘UTXO 직접 선택’을 끄세요.`);
  }
  if (sender === receiver)
    return wallet("draft", "같은 지갑으로 보내기",
      "보내는 지갑과 받는 지갑이 같아요. 수수료만 빠지는 거래를 보려면 ‘1. 거래 작성’을 누르세요.");
  return wallet("draft", "거래 작성하기",
    "지갑·송금액·수수료를 확인하고 ‘1. 거래 작성’을 누르세요. 서명 전에 거스름돈을 볼 수 있어요.");
}

function computing({ mining }: PracticeInputs, lab: LabSnapshot, selected: string): PracticeStep | null {
  const current = (block?: Block, node?: NodeId) =>
    (!selected || block?.transactions.some(tx => tx.id === selected))
    && (!node || block?.previousHash === lab.nodes[node].chain.at(-1)?.hash);
  if (mining.status === "running" || mining.status === "paused") {
    if (!current(mining.block, mining.node))
      return step(3, "stop", "채굴 후보 다시 확인하기",
        "현재 후보가 선택 거래나 최신 블록과 맞지 않습니다. 다시 준비하려면 먼저 ‘채굴 중지’를 누르세요.", "채굴 상태 살펴보기");
    return step(3, "pause", mining.status === "running" ? "한 채굴자의 계산 관찰하기" : "채굴 계속하기",
      mining.status === "running" ? "넌스와 해시가 바뀌는 과정을 보세요. 일시정지하면 계산 표본을 비교할 수 있습니다."
        : "‘계속 채굴’을 누르거나 ‘한 번 계산하기’로 넌스를 하나씩 바꿔 보세요.", "채굴 결과 살펴보기");
  }

  const race = lab.race;
  if (!race || race.status === "stopped") return null;
  const running = race.status === "running";
  if (race.advance) return step(3, "race-start", "보상 성숙 과정 확인하기", running
    ? "보상이 성숙할 때까지 블록 높이가 늘어나는 과정을 관찰하세요."
    : "성숙 빠른 진행이 멈췄습니다. ‘경쟁 시작 / 계속’으로 이어 가세요.", "채굴 상태 살펴보기");

  const contenders = NODE_IDS.filter(id => {
    const job = race.jobs[id];
    return job && (job.status === "running" || job.status === "paused") && current(job.block, id);
  });
  if (contenders.length && !contenders.some(id => race.enabled[id])) {
    const id = contenders[0];
    return step(3, "miner-" + id, "멈춘 채굴자 참여시키기",
      `해당 후보를 계산할 채굴자가 모두 멈춰 있습니다. ‘채굴자 ${id} 참여’를 누르세요.`, "채굴자 살펴보기");
  }
  if (running) return step(3, "race-start", "채굴 경쟁 관찰하기", contenders.length || !selected
    ? "후보별 넌스와 해시를 비교하세요. 필요하면 경쟁을 일시정지할 수 있습니다."
    : "진행 중인 경쟁에 선택 거래를 담은 유효한 후보가 없습니다. 경쟁을 일시정지하고 후보를 다시 준비하세요.",
  "채굴 상태 살펴보기");
  if (!contenders.length) return null;
  return step(3, "race-start", "채굴 경쟁 시작하기",
    "‘경쟁 시작 / 계속’을 눌러 어느 채굴자가 먼저 조건에 맞는 해시를 찾는지 확인하세요.", "채굴 결과 살펴보기");
}

function tamper(result: boolean) {
  return result
    ? step(5, "tamper-result", "변조 검사 결과 읽기",
      "복사본의 검사 항목과 체인 검증 결과를 비교하세요. 실습의 원본 체인은 그대로입니다.", "검사 결과 확인하기", "result")
    : step(5, "tamper", "복사본 변조·검증하기",
      "변조할 블록과 변경할 데이터를 고른 뒤 ‘복사본 변조·검증’을 누르세요. 원본 체인은 그대로입니다.", "변조 실험으로 이동");
}

function inputsAvailable(node: NodeSnapshot, lesson: TransactionLesson) {
  return lesson.draft.inputs.every(tx => spendable(node, tx.txId + ":" + tx.outputIndex));
}

function rejection(lab: LabSnapshot, node: NodeSnapshot, lesson: TransactionLesson) {
  const original = lesson.signed?.id;
  const known = original && NODE_IDS.some(id =>
    lab.nodes[id].mempool.some(tx => tx.id === original) ||
    lab.nodes[id].chain.some(b => b.transactions.some(tx => tx.id === original)));
  const code = lesson.validation?.code;
  const reason = code === "SIGNATURE" ? "서명과 거래 내용이 일치하지 않습니다."
    : code === "DOUBLE_SPEND" ? "다른 대기 거래가 같은 입력을 이미 사용했습니다."
      : code === "MISSING_UTXO" ? "이 노드에서 사용할 입력을 찾지 못했습니다."
        : "아래에서 실패한 검사를 확인하세요.";
  let recovery = code === "DOUBLE_SPEND" ? "먼저 보낸 거래의 대기 상태를 확인하세요."
    : "사용할 수 있는 입력으로 거래를 다시 작성하세요.";
  if (original && original !== lessonId(lesson)) {
    if (known) recovery = "‘관찰 거래’에서 먼저 보낸 원래 거래를 골라 이어 가세요.";
    else if (code === "SIGNATURE" && inputsAvailable(node, lesson))
      recovery = "‘3. 검증·전파’를 눌러 바뀌지 않은 원본 서명도 확인해 보세요.";
  }
  return step(1, "validation", "거래 검증에서 거부됐습니다",
    reason + " " + recovery, "거부 이유 확인하기", "result");
}

function decide(input: PracticeInputs): PracticeStep {
  const { page, lab, lesson, nodeId, walletCount, guided, automatic, tamperResult } = input;
  if (!lab) {
    if (walletCount === 1) return step(0, "add-wallet", "Bob 지갑 만들기",
      "Alice 지갑이 준비됐습니다. ‘Bob 지갑 생성’을 눌러 송금받을 지갑을 만드세요.", "지갑 생성 위치로 이동");
    if (walletCount >= 2) return step(0, "start", "만든 지갑으로 시작하기",
      "‘생성한 지갑으로 시작’을 눌러 첫 송금을 준비하세요.", "시작 위치로 이동");
    return step(0, "start", "예제 실습 시작하기",
      "‘예제 실습 시작’을 누르면 지갑 두 개가 준비됩니다. 직접 만들려면 ‘직접 시작’으로 Alice 지갑부터 만드세요.", "시작 위치로 이동");
  }

  const node = lab.nodes[nodeId];
  if (page === 5 && node.chain.length > 1 && (tamperResult || !lesson)) return tamper(tamperResult);
  if (!lesson) {
    const active = page === 3 ? computing(input, lab, "") : null;
    return active ?? compose(input, lab);
  }
  if (lesson.validation?.valid === false) return rejection(lab, node, lesson);
  const id = lessonId(lesson);
  const nodes = NODE_IDS.map(key => ({ id: key, ...transactionPresence(lab, lesson, key) }));
  const included = nodes.filter(n => n.state === "included");
  const pending = nodes.filter(n => n.state === "pending");
  const hashes = new Set(included.map(n => n.block?.hash));

  if (included.some(n => !lab.nodes[n.id].chainValidation.valid))
    return compareChains("선택 거래가 들어 있는 체인 중 검증에 실패한 체인이 있습니다. 노드별 검사 결과를 비교하세요.");
  if (hashes.size > 1)
    return compareChains("선택 거래가 서로 다른 블록에 기록됐습니다. 노드마다 채택한 블록의 해시를 비교하세요.");
  if (included.length === NODE_IDS.length) {
    if (page === 5) return tamper(tamperResult);
    if (page === 1) return { ...tamper(false), title: "잔액 확인 후 변조 실험하기",
      text: "세 노드에 같은 블록이 기록됐습니다. 보낸 지갑과 받은 지갑의 잔액을 확인한 뒤 복사본에서 변조를 실험하세요." };
    return step(1, "balances", "송금 후 잔액 확인하기",
      "세 노드의 블록에 모두 포함됐습니다. 지갑에서 송금 후 잔액을 확인하세요.", "잔액 확인하기");
  }
  if (included.length) {
    const hasBlock = lab.queue.some(m => m.kind === "block" && m.payloadId && hashes.has(m.payloadId)
      && !included.some(n => n.id === m.to));
    return hasBlock ? relay(automatic, included.length)
      : compareChains("선택 거래가 일부 노드의 블록에만 있고 전달할 해당 블록이 보이지 않습니다. 각 노드의 체인을 비교하세요.");
  }

  if (!pending.length) {
    if (lesson.validation) return compareChains(
      "현재 이 거래가 대기열이나 블록에 없습니다. 이전 승인 기록과 지금의 체인을 비교하세요.");
    // A draft may outlive its inputs after another transfer, a node change or a fork.
    if (!inputsAvailable(node, lesson)) {
      // Do not propose resubmitting a spent input on a lagging node.
      if (lesson.origin !== nodeId && inputsAvailable(lab.nodes[lesson.origin], lesson)) {
        if (input.mining.status === "running" || input.mining.status === "paused")
          return step(3, "stop", "관찰 노드 전환 준비하기",
            "이 거래를 작성한 노드로 돌아가려면 ‘채굴 중지’를 누르세요. 일시정지 중에도 노드는 바꿀 수 없습니다.", "채굴 상태 살펴보기");
        if (lab.race?.status === "running")
          return step(3, "race-start", "관찰 노드 전환 준비하기",
            "이 거래를 작성한 노드로 돌아가려면 먼저 ‘경쟁 일시정지’를 누르세요.", "채굴 상태 살펴보기");
        return step(page, "node", "관찰 노드 바꾸기",
          `Node ${nodeId}에서는 입력을 쓸 수 없습니다. 거래를 작성한 Node ${lesson.origin}의 기록을 확인하세요.`, "관찰 노드 바꾸기");
      }
      const recovery = compose(input, lab);
      return { ...recovery, text: "작성한 거래의 입력을 더 이상 쓸 수 없습니다. " + recovery.text };
    }
    if (lesson.signed) return wallet("submit", "검증·전파하기",
      "‘3. 검증·전파’를 누르세요. 선택한 노드가 서명의 유효성과 이중 지출 여부를 검사합니다.");
    return wallet("sign", "거래에 전자서명하기", "입력과 거스름돈을 확인하고 ‘2. 전자서명’을 누르세요. 보내는 지갑이 거래를 승인하는 단계예요.");
  }

  const active = computing(input, lab, id);
  if (active) return active;
  if (page === 1 && lesson.phase === "validated" && lesson.validation?.valid) {
    if (pending.some(n => n.id === nodeId) && lesson.signed?.id === id)
      return step(1, "review", "검증 결과 확인하기",
        "거래가 승인됐습니다. ‘검증 결과 확인 · Mempool로 이동’을 눌러 노드별 대기 상태를 비교하세요.", "대기 상태 살펴보기");
    return choosePending("관찰 노드에는 선택 거래가 없습니다. 먼저 이 거래를 받은 노드의 대기열을 확인하세요.");
  }
  if (guided && pending.length < NODE_IDS.length) {
    const hasTransfer = lab.queue.some(m => m.kind === "transaction" && m.payloadId === id
      && !pending.some(n => n.id === m.to));
    if (hasTransfer) return relay(automatic, 0);
    const source = pending.find(n => lab.nodes[n.id].canStartMining);
    if (!source) return compareChains("아직 선택 거래로 채굴을 시작할 수 없습니다. 노드별 대기 상태와 검증 결과를 확인하세요.");
    if (!pending.some(n => n.id === nodeId) || !node.canStartMining)
      return step(page, "node", "관찰 노드 바꾸기",
        `이 거래를 전달할 메시지가 없습니다. 대기 거래가 있는 Node ${source.id}를 관찰 노드로 고르세요.`, "관찰 노드 바꾸기");
    return step(3, "single-mine", "한 채굴자로 계산하기",
      `전달할 거래 메시지가 없습니다. Node ${nodeId}의 대기 거래로 ‘한 번 계산하기’를 눌러 보세요.`, "채굴 상태 살펴보기");
  }
  return step(3, "mine", "채굴 후보 준비하기",
    pending.length === NODE_IDS.length
      ? "세 노드가 거래를 받았습니다. ‘세 후보 준비’를 눌러 각 채굴자가 계산할 블록을 만드세요."
      : "‘세 후보 준비’를 누르세요. 각 노드는 자기 대기열에서 거래를 고르므로 후보의 내용이 다를 수 있습니다.",
    "채굴 준비 살펴보기");
}

// Navigation only changes the screen and focus. No lab operation is implied.
export function practiceStep(input: PracticeInputs): PracticeStep {
  const next = decide(input);
  if (next.page === input.page) return next;
  if (next.target === "automatic") return {
    ...next, text: next.button === "거래 전달 살펴보기"
      ? "거래가 아직 모든 노드에 도착하지 않았어요. 노드·블록체인에서 대기 중인 거래를 전달해 보세요."
      : "채굴한 노드가 블록을 만들었어요. 나머지 노드도 이 블록을 받아 검증해야 합니다.",
  };
  return { ...next, kind: "action" };
}
