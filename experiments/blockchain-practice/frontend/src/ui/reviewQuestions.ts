import type { Block, TamperMode, Transaction } from "../api/types";

type Question = {
  topic: string;
  prompt: string;
  choices: string[];
  answer: number;
  why: string;
};

// Resolve the original transaction on the observed branch. A later spend
// removes its input from the UTXO set but not from the original block.
function payment(chain: Block[], tx: Transaction): Question | null {
  if (tx.kind === "coinbase" || !tx.inputs.length || !tx.outputs.length || tx.outputs.length > 2)
    return null;
  const outputs = new Map<string, number>();
  for (const block of chain) {
    for (const entry of block.transactions) {
      if (entry.id === tx.id) {
        const amounts = tx.inputs.map(input => outputs.get(input.txId + ":" + input.outputIndex));
        if (!amounts.every((v): v is number => v !== undefined && Number.isSafeInteger(v) && v > 0))
          return null;
        const total = amounts.reduce((a, b) => a + b, 0);
        const sent = tx.outputs[0].amount;
        const change = tx.outputs[1]?.amount ?? 0;
        const fee = total - sent - change;
        if (!Number.isSafeInteger(total) || !Number.isSafeInteger(fee) || fee < 0) return null;
        const alternatives = [...new Set([change, total - sent, sent, 0, fee + 1, fee + 2])]
          .filter(value => value !== fee).slice(0, 2);
        const choices = [alternatives[0], fee, alternatives[1]].sort((a, b) => a - b);
        return {
          topic: "수수료",
          prompt: `원본 거래의 입력은 ${total}코인, 송금액은 ${sent}코인, 거스름돈은 ${change}코인입니다. 수수료는 얼마일까요?`,
          choices: choices.map(value => value + "코인"),
          answer: choices.indexOf(fee),
          why: `${total} − ${sent} − ${change} = ${fee}코인입니다. ` +
            (fee ? "채굴자는 블록 보조금에 거래 수수료를 더해 받습니다." : "입력 전액을 출력에 배분해 이 거래의 수수료는 없습니다."),
        };
      }
      entry.outputs.forEach((out, i) => outputs.set(entry.id + ":" + i, out.amount));
    }
  }
  return null;
}

export function reviewQuestions(chain: Block[], tx: Transaction, mode: TamperMode): Question[] {
  const reward = tx.kind === "coinbase";
  return [
    {
      topic: "전파와 기록",
      prompt: "거래 수신 3/3, 블록 포함 0/3인 거래는 어떤 상태일까요?",
      choices: ["세 번의 확인을 마쳤다", "세 노드의 대기열에 있다", "거래가 거절됐다"],
      answer: 1,
      why: "세 노드가 거래를 받았습니다. 한 노드가 거래를 담은 블록을 채굴하고 두 노드도 검증해 연결하면 블록 포함이 3/3이 됩니다.",
    },
    payment(chain, tx) ?? {
      topic: "채굴 보상",
      prompt: "이 실습의 채굴자는 블록에서 무엇을 보상으로 받을까요?",
      choices: ["보조금과 거래 수수료", "송금한 금액 전부", "보낸 사람의 거스름돈"],
      answer: 0,
      why: "일반 블록의 첫 거래는 보상 거래입니다. 실습의 보조금 50코인과 블록에 든 거래들의 수수료를 합칩니다.",
    },
    mode === "header" ? {
      topic: "블록 연결",
      prompt: "블록 시각만 바꾸고 해시를 다시 계산하면 뒤에 연결된 블록은 무엇을 가리킬까요?",
      choices: ["새 해시", "기존 해시", "송금인의 주소"],
      answer: 1,
      why: "시각은 헤더의 일부입니다. 뒤 블록에 저장된 앞 블록 해시는 자동으로 바뀌지 않아 연결이 끊깁니다.",
    } : reward ? {
      topic: "보상 검증",
      prompt: "보상 금액을 바꾸고 블록 해시만 다시 계산하면 어떤 검사가 변경을 알아낼까요?",
      choices: ["송금인 전자서명", "수신 시간", "코인베이스 식별자"],
      answer: 2,
      why: "보상 거래에는 일반 송금 서명이 없습니다. 금액을 바꾸면 기존 보상 거래의 식별자가 내용과 맞지 않습니다.",
    } : {
      topic: "서명 검증",
      prompt: "송금액을 바꾼 뒤 거래 목록과 블록의 해시를 다시 계산했습니다. 여전히 실패하는 검사는 무엇일까요?",
      choices: ["거래 전자서명", "거래 목록 해시", "헤더와 블록 해시 일치"],
      answer: 0,
      why: "서명은 원래 송금액을 포함한 거래에 묶여 있습니다. 해시를 다시 계산해도 바꾼 금액에 대한 서명이 생기지 않습니다.",
    },
  ];
}
