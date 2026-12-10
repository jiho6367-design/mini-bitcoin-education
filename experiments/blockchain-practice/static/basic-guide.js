import { makeGuide } from "./interactive-guide.js";

// No preset answers: only report observations from the actual wallet, pool and validated chain snapshots.
export function mountBasicGuide({ model, params, go, observe }) {
  let mode = params?.get("guide") === "task2" ? "task2" : "task1";
  const participant = params?.get("participant") ?? "";
  const key = /^[a-f0-9]{32}$/.test(participant)
    ? "blockchain-assessment-basic:" + participant + ":" + mode : "";
  const code = params?.get("code");
  const back = code ? "/assessment/join/" + encodeURIComponent(code) : undefined;
  const guide = makeGuide("basic:" + (params ? participant + ":" + mode : "general"),
    document.querySelector("#interactive-guide-toggle"),
    back ? {url:back,host:document.querySelector("#guide-return-host")} : undefined);
  let practice = null, evidence = {}, transferId, highlightedPayment = null, lastResult = "", retrying = false, retrySawFailure = false;
  function restore() {
    try {
      const saved = key ? JSON.parse(localStorage.getItem(key) || "{}") : {};
      if (saved.practice === practice) {
        evidence = saved;
        transferId = evidence.transferId;
      }
    } catch {}
  }
  function record(values) {
    const next = {...evidence, ...values, practice};
    if (JSON.stringify(evidence) === JSON.stringify(next)) return;
    evidence = next;
    if (key) {
      try { localStorage.setItem(key, JSON.stringify(evidence)); } catch {}
    }
  }
  const nav = p => '#primary-nav [data-page="' + p + '"]';
  const help = (page, label) => ({label, run: () => go(page)});
  const action = (key, page, selector, text, extra = {}) => ({
    key, selector: model.page === page ? selector : nav(page),
    text, ...extra, direction: model.page !== page,
    ...(model.page !== page ? {action: help(page, extra.label || "해당 화면으로 가기")} : {}),
  });
  function render() {
    const {state, chain, wallets, mempool} = model;
    if (!state || !chain || !model.serverReady) return;
    if (practice !== model.practice?.id) {
      practice = model.practice?.id;
      evidence = {};
      transferId = undefined;
      lastResult = "";
      retrying = retrySawFailure = false;
      if (!params) mode = "task1";
      restore();
    }
    const users = wallets.filter(w => !w.is_node_wallet);
    const node = state.nodes.find(n => n.id === model.node);
    const a = state.nodes.find(n => n.id === "A"), b = state.nodes.find(n => n.id === "B");
    const blocks = chain.blocks ?? [];
    const allTx = blocks.flatMap(block => block.transactions.map(tx => ({tx, block})));
    const observedTransfer = model.tx?.signed?.txid;
    const eligible = t => t.type === "transfer" && (!params || t.amount === 20)
      && users.some(w => w.address === t.sender_address) && users.some(w => w.address === t.receiver_address);
    const pending = mempool.find(t => eligible(t) && t.txid === (transferId || observedTransfer))
      ?? (!transferId && mempool.find(eligible));
    const confirmed = chain.valid && (allTx.find(({tx}) => eligible(tx) && tx.txid === (transferId || observedTransfer))
      ?? (!transferId && allTx.find(({tx}) => eligible(tx))));
    const balance = t => {
      const [from,to] = [t.sender_address,t.receiver_address].map(id => users.find(w => w.address === id));
      return [from,to].every(w => w && Number.isFinite(w.balance) && w.balance_valid !== false)
        ? `${from.name}: ${from.balance}코인 · ${to.name}: ${to.balance}코인` : "";
    };
    const observing = !params || model.node === "A";
    if (mode === "task1" && observing && pending && chain.valid && balance(pending) && !evidence.pending) {
      transferId = pending.txid;
      record({transferId, pending:`Node ${model.node} 대기열: ${pending.amount}코인 송금 · ${balance(pending)}`});
    }
    if (mode === "task1" && observing && confirmed && balance(confirmed.tx) && !evidence.confirmed) {
      record({confirmed:`Node ${model.node} 블록 #${confirmed.block.index}에 반영 · ${balance(confirmed.tx)}`});
    }
    if (mode === "task2" && model.node === "B" && chain.valid === false) {
      if (retrying) retrySawFailure = true;
      const labels = {hash:"해시",merkle:"Merkle",pow:"작업증명",link:"연결",txs:"거래"};
      const checks = [...new Set(blocks.flatMap(block => Object.keys(labels).filter(k => block.checks?.[k] === false)))];
      if (checks.length) record({failure:"실패 검사: " + checks.map(k => labels[k]).join(", ")});
    }
    const restored = model.node === "B" && chain.valid && a?.tip_hash && a.tip_hash === b?.tip_hash;
    if (mode === "task2" && evidence.failure && restored) {
      if (!retrying || retrySawFailure)
        record({recovery:"Node B 체인 유효 · Node A와 B의 끝 블록 해시가 일치합니다."});
      if (retrySawFailure) retrying = retrySawFailure = false;
    }
    const scroll = (step) => guide.update(step, true);
    if (mode === "task2") {
      if (!retrying && evidence.recovery && chain.valid !== false)
        return scroll({key:"recovered", selector:model.page === "network" ? "#network-list .observed dd.mono" : nav("network"),
          text:evidence.recovery + " ‘노드·동기화’에서 확인하거나 변조를 다시 해보세요.",
          result:true, direction:model.page !== "network", returnTo:back,
          action:{label:"변조 다시 해보기",run:async () => {
            retrying = true;
            if (model.node !== "B") await observe("B");
            document.querySelector("#tamper-value").value = "";
            go("chain");
          }},
        });
      if (chain.valid === false && model.node === "B")
        return scroll(action("invalid","chain","#chain-sync",
          params ? "실패한 검사를 확인한 뒤 ‘다른 노드와 동기화’를 누르세요."
            : "바뀐 내용이 기존 검증 정보와 맞지 않아요. 다른 노드와 동기화하면 정상 장부를 다시 가져올 수 있어요.",
          {label:"실패 검사·복구 보기"}));
      if (model.node !== "B") return scroll({key:"pick-node",selector:"#node-select",text:"관찰 노드를 Node B로 바꾸세요.",intro:true,direction:true});
      if (model.page !== "chain")
        return scroll(action("go-tamper","chain","#tamper-block","‘블록·변조’ 탭으로 가세요.",{label:"블록·변조로 가기"}));
      const blockControl = document.querySelector("#tamper-block");
      const target = blocks.find(x => x.index === Number(blockControl.value));
      const tx = target?.transactions[Number(document.querySelector("#tamper-tx").value)];
      if (!target?.transactions.some(t => t.type === "transfer"))
        return scroll(action("tamper-block","chain","#tamper-block","송금이 담긴 블록을 고르세요."));
      if (!tx || tx.type !== "transfer")
        return scroll(action("tamper-target","chain","#tamper-tx","‘서명된 송금’ 거래를 고르세요."));
      if (document.querySelector("#tamper-field").value !== "amount")
        return scroll(action("tamper-field","chain","#tamper-field","바꿀 항목을 ‘거래 금액’으로 고르세요."));
      if (document.querySelector("#tamper-mode").value !== "simple")
        return scroll(action("tamper-mode","chain","#tamper-mode","변경 방식을 ‘내용만 변경’으로 고르세요."));
      const nextAmount = document.querySelector("#tamper-value").value.trim();
      if (!/^\d+$/.test(nextAmount) || Number(nextAmount) <= 0 || Number(nextAmount) === tx.amount)
        return scroll(action("tamper-input","chain","#tamper-value","현재 거래 금액과 다른 양의 정수를 입력하세요."));
      return scroll(action("tamper","chain","#tamper-start",
        retrying ? "‘대상 확인 후 변조’를 눌러 실패한 검사를 다시 관찰하세요. 설문에 적은 답은 유지됩니다."
          : "‘대상 확인 후 변조’를 눌러 실패한 검사를 확인하세요."));
    }
    if (params && model.node !== "A")
      return scroll({key:"node-a",selector:"#node-select",text:"관찰 노드를 Node A로 돌려주세요.",direction:true});
    if (users.length < 2) {
      return scroll(action("wallet-" + users.length, "wallet", "#wallet-create",
        users.length ? "첫 지갑이 생겼어요. 받을 지갑도 만들어 주세요." : "지갑 화면에서 이름을 적고 첫 지갑을 만드세요.",
        {intro:!users.length,result:users.length === 1,label:"지갑 만들러 가기"}));
    }
    if (model.looping || (model.mining?.status === "running" && model.mining?.node === model.node))
      return scroll(action("mining-active","mining","#mining-status",`Node ${model.node}의 계산 상태를 확인하세요.`,{result:true}));
    if (confirmed) {
      if (model.page === "wallet") highlightedPayment = confirmed.tx.receiver_address;
      const row = [...document.querySelectorAll("#wallet-list [data-wallet-address]")]
        .find(x => x.dataset.walletAddress === highlightedPayment);
      if (row) row.id = "guide-receiving-wallet";
      return scroll(action("transfer-confirmed","wallet",row ? "#guide-receiving-wallet" : "#wallet-list",
        params ? "송금이 블록에 기록됐어요. 두 지갑의 확정 잔액을 확인한 뒤 설문으로 돌아가세요."
          : "송금이 블록에 기록됐어요. 지갑을 보면 송금액이 이제 확정 잔액에 반영된 것을 확인할 수 있어요.",
        {result:true,returnTo:back,label:"바뀐 잔액 보기",...(!params && model.page === "wallet" ? {
          action:{label:"변조·복구도 해보기",run:() => { mode = "task2"; go("chain"); }},
        } : {})}));
    }
    if (pending) {
      if (model.page === "mempool") lastResult = pending.txid;
      if (lastResult !== pending.txid)
        return scroll(action("pool-result","mempool","#mempool-list",
          params ? "거래 대기열과 채굴 전 잔액을 비교해 보세요." : "송금이 대기열에 들어갔어요. 아직 블록에 없어서 확정 잔액은 그대로예요.",
          {result:true,label:"대기열 보기"}));
      if (model.page === "mempool") return scroll({key:"pool-seen",selector:"#mempool-list",
        text:"대기열을 확인했으면 채굴 화면에서 다음 블록을 만드세요.",result:true,action:help("mining","채굴 화면으로")});
    }
    const hasFunds = w => (w.balance ?? 0) > 0;
    const funds = params ? users.slice(0, 2).every(hasFunds) : users.some(hasFunds);
    if (!funds || pending) {
      if (model.page !== "mining")
        return scroll(action(pending ? "go-mine-transfer" : "go-mine-funding","mining","#mining-fast",
          pending ? "‘채굴’ 탭으로 가서 송금을 블록에 기록하세요."
            : "‘채굴’ 탭으로 가세요. 새 지갑에 자동 지급된 50코인을 첫 채굴로 확정합니다.",
          {label:"채굴 화면으로"}));
      if (model.page === "mining" && model.miningView !== "single")
        return scroll(action("mine-mode","mining","#mining-view-single","‘한 노드 채굴’을 선택하세요."));
      if (params && node?.wallet && document.querySelector("#mining-wallet").value !== node.wallet)
        return scroll(action("mine-reward","mining","#mining-wallet","‘보상을 받을 지갑’을 ‘Node A 채굴자’로 선택하세요."));
      if (params && state.difficulty !== 2) {
        const setToTwo = document.querySelector("#difficulty").value === "2";
        return scroll(action(setToTwo ? "confirm-difficulty" : "set-difficulty","mining",
          setToTwo ? "#difficulty-apply" : "#difficulty",
          setToTwo ? "‘적용’을 눌러 난이도 2를 확정하세요." : "목표 난이도를 2로 바꾸세요."));
      }
      return scroll(action(pending ? "mine-transfer" : "mine-funding","mining","#mining-fast",
        pending ? "‘연속 실행’으로 대기 중인 송금이 반영되는지 관찰하세요."
          : params ? "보상 지갑을 ‘Node A 채굴자’, 난이도를 2로 두고 ‘연속 실행’을 누르세요."
            : "두 지갑에 아직 확정 코인이 없어요. 첫 채굴에서 지급 요청을 블록에 넣어 보세요.",
        {label:"채굴 화면으로"}));
    }
    const tx = model.txStage;
    if (model.page === "transaction" && tx !== "prepared" && tx !== "signed") {
      if (!document.querySelector("#tx-from").value)
        return scroll(action("pick-sender","transaction","#tx-from","보내는 지갑을 고르세요."));
      if (!document.querySelector("#tx-to").value ||
          document.querySelector("#tx-from").value === document.querySelector("#tx-to").value)
        return scroll(action("pick-recipient","transaction","#tx-to","보내는 지갑과 다른 받는 지갑을 고르세요."));
      if (params && document.querySelector("#tx-amount").value !== "20")
        return scroll(action("amount","transaction","#tx-amount","송금액을 20코인으로 맞춰 주세요."));
    }
    const id = tx === "prepared" ? "#tx-sign" : tx === "signed" ? "#tx-submit" : "#tx-prepare";
    return scroll(action("transaction-" + tx,"transaction",id,
      tx === "prepared" ? "작성됐어요. ‘개인키로 서명’을 누르세요."
        : tx === "signed" ? "서명됐어요. ‘검증·제출’을 누르세요."
        : params ? "보내는 지갑과 받는 지갑을 골라 20코인 거래를 작성하세요."
          : "보내는 지갑과 받는 지갑, 금액을 정한 뒤 거래를 작성하세요.",
      {result:tx === "prepared" || tx === "signed",label:"거래·서명으로"}));
  }
  return {render,reset() { evidence = {}; transferId = undefined; lastResult = ""; retrying = retrySawFailure = false; if (!params) mode = "task1"; }};
}
