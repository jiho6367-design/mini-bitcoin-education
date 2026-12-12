import { makeGuide } from "./interactive-guide.js";
import { jobIsActive, strictInteger } from "./ui-state.js";

export const assessmentPayment = (tx, users) =>
  tx?.type === "transfer" && tx.amount === 20 && Boolean(tx.signature) &&
  tx.sender_address !== tx.receiver_address &&
  users.some(w => w.address === tx.sender_address) &&
  users.some(w => w.address === tx.receiver_address);

export function confirmedGrants(chain) {
  return new Set((chain?.valid ? chain.blocks : []).flatMap(block => block.transactions)
    .filter(tx => tx.type === "faucet" && tx.amount === 50).map(tx => tx.receiver_address));
}

// No preset answers: only report observations from the actual wallet, pool and validated chain snapshots.
export function mountBasicGuide({ model, params }) {
  let mode = params?.get("guide") === "task2" ? "task2" : "task1";
  const participant = params?.get("participant") ?? "";
  const key = /^[a-f0-9]{32}$/.test(participant)
    ? "blockchain-assessment-basic:" + participant + ":" + mode : "";
  const code = params?.get("code");
  const repairing = params?.get("repair") === "1";
  const retryRequested = mode === "task2" && params?.get("retry") === "1";
  const back = code ? "/assessment/join/" + encodeURIComponent(code) : undefined;
  const guide = makeGuide("basic:" + (params ? participant + ":" + mode : "general"),
    document.querySelector("#interactive-guide-toggle"),
    back ? {url:back,host:document.querySelector("#guide-return-host")} : undefined);
  let practice = null, evidence = {}, transferId, highlightedPayment = null, lastResult = "";
  let retrying = false, retrySawFailure = false, repeated = false;
  let seenFailure = false, failureObserver, observedReason;
  let viewedBalances = false;
  const retryButton = document.querySelector("#guide-retry-tamper");
  const note = document.querySelector("#chain-survey-evidence");
  const noteText = note.querySelector("span");
  const assessmentTamper = Boolean(params && mode === "task2");
  const progress = document.querySelector("#assessment-tamper-progress");
  const progressHeading = progress.querySelector("strong");
  const progressText = progress.querySelector("span");
  const formSteps = new Set(["retry-ready", "tamper-block", "tamper-target", "tamper-field", "tamper-mode", "tamper-input", "tamper", "stop-previous-tamper"]);
  const progressAnchors = {
    chain: document.querySelector("#chain-status"),
    form: document.querySelector("#tamper-target"),
    network: document.querySelector("#page-network .soft-panel h2"),
  };
  retryButton.addEventListener("click", () => {
    retrying = true;
    repeated = seenFailure = false;
    document.querySelector("#tamper-value").value = "";
    render();
  });
  function restore() {
    try {
      const saved = key ? JSON.parse(localStorage.getItem(key) || "{}") : {};
      if (saved.practice === practice) {
        evidence = saved;
        transferId = evidence.transferId;
      }
    } catch { /* Continue with the current evidence if the cache is unavailable. */ }
  }
  function record(values) {
    const next = {...evidence, ...values, practice};
    if (JSON.stringify(evidence) === JSON.stringify(next)) return;
    evidence = next;
    if (key) {
      try { localStorage.setItem(key, JSON.stringify(evidence)); } catch { /* Evidence remains available on this page. */ }
    }
  }
  const nav = p => '#primary-nav [data-page="' + p + '"]';
  const names = {wallet:"지갑",transaction:"거래·서명",mining:"채굴",mempool:"거래 대기열",chain:"블록·변조",network:"노드·동기화"};
  const action = (key, page, selector, text, extra = {}) => {
    const onPage = model.page === page;
    return {key, selector:onPage ? selector : nav(page), ...extra,
      text:onPage ? text : `상단 ‘${names[page]}’ 탭을 직접 누르세요. ${extra.navHint ?? ""}`.trim()};
  };
  function render() {
    const {state, chain, wallets, mempool} = model;
    if (!state || !chain || !model.serverReady) return;
    if (practice !== model.practice?.id) {
      practice = model.practice?.id;
      evidence = {};
      transferId = undefined;
      lastResult = "";
      retrying = retrySawFailure = repeated = seenFailure = viewedBalances = false;
      if (!params) mode = "task1";
      restore();
    }
    const users = wallets.filter(w => !w.is_node_wallet);
    const node = state.nodes.find(n => n.id === model.node);
    const a = state.nodes.find(n => n.id === "A"), b = state.nodes.find(n => n.id === "B");
    const blocks = chain.blocks ?? [];
    const allTx = blocks.flatMap(block => block.transactions.map(tx => ({tx, block})));
    const observedTransfer = model.tx?.signed?.txid;
    const eligible = t => params ? assessmentPayment(t, users) : t.type === "transfer"
      && users.some(w => w.address === t.sender_address) && users.some(w => w.address === t.receiver_address);
    const pending = mempool.find(t => eligible(t) && t.txid === (transferId || observedTransfer))
      ?? ((!transferId || params) && mempool.find(eligible));
    const confirmed = chain.valid && (allTx.find(({tx}) => eligible(tx) && tx.txid === (transferId || observedTransfer))
      ?? ((!transferId || params) && allTx.find(({tx}) => eligible(tx))));
    const balance = t => {
      const [from,to] = [t.sender_address,t.receiver_address].map(id => users.find(w => w.address === id));
      return [from,to].every(w => w && Number.isFinite(w.balance) && w.balance_valid !== false)
        ? `${from.name}: ${from.balance}코인 · ${to.name}: ${to.balance}코인` : "";
    };
    const observing = !params || model.node === "A";
    // Follow the learner's click on the real navigation tab; never change the tab here.
    if (!params && mode === "task1" && confirmed && model.page === "chain") mode = "task2";
    const failedBlock = chain.valid === false && model.node === "B" ? blocks.find(b => b.valid === false) : null;
    const failureEvent = assessmentTamper && model.events.findLast(e => e.node === "B" && e.kind === "tamper");
    const isQuestionEvidence = Boolean(failedBlock && failureEvent?.assessment_payment);
    const reason = isQuestionEvidence ? document.querySelector(`#verified-block-${failedBlock.index} [data-failure-reasons]`) : null;
    if (!reason) seenFailure = false;
    if (reason !== observedReason) {
      failureObserver?.disconnect();
      observedReason = reason;
      if (reason && !seenFailure && typeof IntersectionObserver === "function") {
        failureObserver = new IntersectionObserver(entries => {
          if (observedReason !== reason || !entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= .35)) return;
          seenFailure = true;
          failureObserver.disconnect();
          render();
        }, {threshold:.35, rootMargin:"0px 0px -165px 0px"});
        failureObserver.observe(reason);
      }
    }
    note.hidden = !isQuestionEvidence;
    if (isQuestionEvidence)
      noteText.textContent = `블록 #${failedBlock.index}에서 × 표시가 붙은 검사와 그 아래의 실제 이유를 확인하세요. 이유는 설문에 본인 말로 적어 주세요.`;
    retryButton.hidden = true;
    if (params && mode === "task1" && observing && chain.valid && evidence.transferId
        && evidence.transferId !== pending?.txid && evidence.transferId !== confirmed?.tx.txid) {
      // Old tabs could have recorded a self-transfer. Never pin a corrected run to that ID.
      transferId = undefined;
      record({transferId, pending:"", confirmed:""});
    }
    if (mode === "task1" && observing && pending && chain.valid && balance(pending) && !evidence.pending) {
      transferId = pending.txid;
      record({transferId, pending:`Node ${model.node} 대기열: ${pending.amount}코인 송금 · ${balance(pending)}`});
    }
    if (mode === "task1" && observing && confirmed && balance(confirmed.tx) && !evidence.confirmed) {
      record({transferId:confirmed.tx.txid, confirmed:`Node ${model.node} 블록 #${confirmed.block.index}에 반영 · ${balance(confirmed.tx)}`});
    }
    if (mode === "task2" && model.node === "B" && chain.valid === false && (!params || isQuestionEvidence)) {
      if (retrying) retrySawFailure = true;
      const labels = {hash:"해시",merkle:"Merkle",pow:"작업증명",link:"연결",txs:"거래"};
      const checks = [...new Set(blocks.flatMap(block => Object.keys(labels).filter(k => block.checks?.[k] === false)))];
      if (checks.length) record({failure:"실패 검사: " + checks.map(k => labels[k]).join(", "),
        failureSeq:failureEvent?.seq, recovery:""});
    }
    const recoveredPayment = !params || (failureEvent?.assessment_payment && evidence.failureSeq === failureEvent.seq
      && model.events.some(e => e.node === "B" && e.kind === "sync" && e.seq > failureEvent.seq));
    const restored = model.node === "B" && chain.valid && a?.tip_hash && a.tip_hash === b?.tip_hash;
    if (mode === "task2" && evidence.failure && restored && recoveredPayment) {
      if (!retrying || retrySawFailure)
        record({recovery:"Node B 체인 유효 · Node A와 B의 끝 블록 해시가 일치합니다."});
      if (retrySawFailure) { repeated = true; retrying = retrySawFailure = false; }
    }
    const show = step => {
      if (assessmentTamper) {
        const anchor = model.page === "network" ? progressAnchors.network
          : model.page === "chain" ? progressAnchors[formSteps.has(step.key) ? "form" : "chain"] : null;
        progress.hidden = !anchor;
        if (anchor) {
          if (anchor.nextElementSibling !== progress) anchor.after(progress);
          const heading = step.title ?? "지금 할 일";
          if (progressHeading.textContent !== heading) progressHeading.textContent = heading;
          if (progressText.textContent !== step.text) progressText.textContent = step.text;
        }
      }
      return guide.update(step);
    };
    if (params && ["running", "paused"].includes(model.comparison?.status))
      return show(action("stop-previous-comparison", "mining", "#assessment-comparison-stop",
        "‘이전 채굴 비교 중지’를 누른 뒤 한 노드 채굴로 진행하세요.",
        {navHint:"이전 채굴 비교를 먼저 중지하세요."}));
    if (params && model.tamper?.status === "running")
      return show(action("stop-previous-tamper", "chain", "#tamper-cancel",
        "진행 중인 재채굴을 취소한 뒤 평가를 이어 가세요.",
        {navHint:"진행 중인 재채굴을 먼저 취소하세요."}));
    const offline = params && (node?.online === false ? node : state.nodes.find(n => !n.online));
    if (offline) {
      const reconnect = `Node ${offline.id}가 오프라인이에요. ‘온라인으로’를 눌러 다시 연결하세요.`;
      return show(action("reconnect-" + offline.id, "network", `[data-online="${offline.id}"]`, reconnect,
        {navHint:reconnect}));
    }
    const otherMiningNode = params && state.nodes.find(n => n.id !== model.node && jobIsActive(n.candidate));
    const miningNode = params && (jobIsActive(model.mining) ? node : otherMiningNode);
    if (miningNode && (mode === "task2" || miningNode.id !== "A" || otherMiningNode || users.length < 2)) {
      if (model.node !== miningNode.id)
        return show({key:"select-previous-mining-node",selector:"#node-select",intro:true,
          text:`진행 중인 채굴을 중지하려면 관찰 노드를 Node ${miningNode.id}로 바꾸세요.`});
      return show(action("stop-previous-mining", "mining", "#mining-stop",
        `Node ${miningNode.id}의 채굴을 중지한 뒤 평가를 이어 가세요.`,
        {navHint:"진행 중인 채굴을 먼저 중지하세요."}));
    }
    if (miningNode && model.mining?.status === "paused")
      return show(action("resume-mining", "mining", "#mining-fast",
        "계산이 일시정지됐어요. ‘연속 실행’으로 계속하거나 ‘작업 중지’를 누르세요.",
        {navHint:"멈춘 채굴을 계속하거나 중지하세요."}));
    if (miningNode && !model.looping)
      return show(action("resume-mining", "mining", "#mining-resume",
        "계산이 멈춰 있어요. ‘계속 계산’을 누르거나 ‘작업 중지’ 후 다시 시작하세요.",
        {navHint:"멈춘 채굴을 계속하거나 중지하세요."}));
    if (mode === "task2") {
      if (retryRequested && evidence.recovery && recoveredPayment && chain.valid !== false && !retrying && !repeated) {
        retryButton.hidden = false;
        return show(action("retry-ready","chain","#guide-retry-tamper",
          "앞서 본 실패 이유를 확인하려면 실습 화면의 ‘변조 다시 해보기’를 누르세요.",
          {navHint:"‘변조 다시 해보기’가 그 화면에 있어요."}));
      }
      if (!retrying && evidence.recovery && recoveredPayment && chain.valid !== false) {
        if (model.page !== "network") return show({
          key:"review-recovery", selector:nav("network"), hideIncomplete:true,
          title:assessmentTamper ? "복구 완료" : undefined,
          text:"동기화가 끝났어요. 상단 ‘노드·동기화’ 탭을 눌러 Node A와 B의 끝 블록 해시를 비교하세요.",
        });
        return show({key:"recovered", selector:'#network-list article:has([data-sync="B"]) dd.mono',
          title:assessmentTamper ? "복구 완료" : undefined,
          result:true, returnTo:back, text:evidence.recovery + (repeated
            ? " 재실습을 마쳤어요. 설문으로 돌아가 확인한 이유를 적어 주세요."
            : " 비교를 마쳤다면 설문으로 돌아가세요.")});
      }
      if (failedBlock) {
        if (assessmentTamper && !isQuestionEvidence)
          return show(action("reset-previous-tamper", "chain", "#chain-sync",
            "이전 변조 기록이 남아 있어요. ‘다른 노드와 동기화’로 복구한 뒤 20코인 송금을 변조하세요."));
        if (reason && !seenFailure)
          return show(action("failure-reason","chain",`#verified-block-${failedBlock.index} [data-failure-reasons]`,
            assessmentTamper
              ? "빨간 ×는 변조를 검출했다는 뜻이에요. ‘실패 이유’를 읽은 뒤 동기화하세요."
              : "‘실패 이유’ 아래에 표시된 검사 결과를 확인하세요. 이어서 동기화할 차례예요.",
            {title:assessmentTamper ? "변조 적용 완료" : undefined,
              result:true, navHint:"실패한 검사와 이유가 그 화면에 표시돼요."}));
        return show(action("invalid","chain","#chain-sync",
          assessmentTamper ? "Node B에서 변조를 검출했어요. ‘다른 노드와 동기화’를 눌러 복구하세요."
            : "실패한 검사와 그 아래 이유를 확인한 뒤 ‘다른 노드와 동기화’를 누르세요.",
          {title:assessmentTamper ? "변조 적용 완료" : undefined,
            navHint:"실패한 검사와 이유가 그 화면에 표시돼요."}));
      }
      if (model.node !== "B") return show({key:"pick-node",selector:"#node-select",text:"관찰 노드를 Node B로 바꾸세요.",intro:true});
      if (model.page !== "chain")
        return show(action("go-tamper","chain","#tamper-block","‘블록·변조’ 탭으로 가세요."));
      if (params && !allTx.some(({tx}) => eligible(tx) && tx.signature))
        return show(action("sync-payment", "chain", "#chain-sync",
          "Node B에 송금 기록이 아직 없어요. ‘다른 노드와 동기화’를 눌러 채굴된 기록을 가져오세요."));
      const blockControl = document.querySelector("#tamper-block");
      const target = blocks.find(x => x.index === Number(blockControl.value));
      const tx = target?.transactions[Number(document.querySelector("#tamper-tx").value)];
      if (!target?.transactions.some(t => t.type === "transfer"))
        return show(action("tamper-block","chain","#tamper-block","송금이 담긴 블록을 고르세요."));
      if (!tx || tx.type !== "transfer")
        return show(action("tamper-target","chain","#tamper-tx","‘서명된 송금’ 거래를 고르세요."));
      if (document.querySelector("#tamper-field").value !== "amount")
        return show(action("tamper-field","chain","#tamper-field","바꿀 항목을 ‘거래 금액’으로 고르세요."));
      if (document.querySelector("#tamper-mode").value !== "simple")
        return show(action("tamper-mode","chain","#tamper-mode","변경 방식을 ‘내용만 변경’으로 고르세요."));
      const nextAmount = document.querySelector("#tamper-value").value.trim();
      if (strictInteger(nextAmount) === null || Number(nextAmount) === tx.amount)
        return show(action("tamper-input","chain","#tamper-value",
          `현재 금액(${tx.amount}코인)과 다른 양의 정수를 입력하세요.${assessmentTamper ? " 예를 들어 20코인 송금은 ‘새 값’에 21을 입력하세요." : ""}`));
      return show(action("tamper","chain","#tamper-start",
        retrying ? "‘대상 확인 후 변조’를 눌러 실패한 검사를 다시 관찰하세요. 설문에 적은 답은 유지됩니다."
          : assessmentTamper ? "‘대상 확인 후 변조’를 누르고 확인 창에서 ‘실행’을 누르세요."
            : "‘대상 확인 후 변조’를 눌러 실패한 검사를 확인하세요."));
    }
    if (params && model.node !== "A")
      return show({key:"node-a",selector:"#node-select",text:"관찰 노드를 Node A로 돌려주세요."});
    if (params && !chain.valid)
      return show(action("restore-first-node", "chain", "#chain-sync",
        "Node A의 기록이 유효하지 않아요. ‘다른 노드와 동기화’를 눌러 복구한 뒤 진행하세요.",
        {navHint:"먼저 Node A의 기록을 복구하세요."}));
    if (users.length < 2) {
      const hasName = Boolean(document.querySelector("#wallet-name").value.trim());
      return show(action("wallet-" + users.length + (hasName ? "-create" : "-name"), "wallet",
        hasName ? "#wallet-create" : "#wallet-name",
        hasName ? "‘지갑 생성’을 누르세요." : users.length ? "받을 지갑의 이름을 입력하세요." : "첫 지갑의 이름을 입력하세요.",
        {intro:!users.length && model.page === "wallet",navHint:"송금할 지갑 두 개를 만들어요."}));
    }
    if (model.looping || (model.mining?.status === "running" && model.mining?.node === model.node))
      return show(action("mining-active","mining","#mining-status",`Node ${model.node}의 계산 상태를 확인하세요.`,{result:true}));
    if (confirmed) {
      highlightedPayment = confirmed.tx.receiver_address;
      if (model.page === "wallet") viewedBalances = true;
      const row = [...document.querySelectorAll("#wallet-list [data-wallet-address]")]
        .find(x => x.dataset.walletAddress === highlightedPayment);
      if (row) row.id = "guide-receiving-wallet";
      const resultText = repairing
        ? "송금이 블록에 기록됐어요. 두 지갑의 확정 잔액을 확인한 뒤 설문으로 돌아가면 변조 실습을 열 수 있어요."
        : params ? "송금이 블록에 기록됐어요. 설문에 기록할 두 지갑의 확정 잔액을 확인하세요."
        : "송금이 블록에 기록됐어요. 지갑에서 확정 잔액을 확인하고, 변조도 해보려면 ‘블록·변조’ 탭을 누르세요.";
      return show(action("transfer-confirmed","wallet",row ? "#guide-receiving-wallet [data-confirmed-balance]" : "#wallet-list", resultText,
        {result:true,returnTo:viewedBalances ? back : undefined,navHint:params ? "실습 결과로 지갑의 확정 잔액을 확인하세요." : "확정 잔액을 확인할 수 있어요."}));
    }
    if (pending) {
      if (model.page === "mempool") lastResult = pending.txid;
      if (lastResult !== pending.txid)
        return show(action("pool-result","mempool","#mempool-list",
          params ? "설문에 기록할 송금과 채굴 전 잔액을 확인하세요." : "송금은 대기 중이라 확정 잔액에 아직 반영되지 않았어요.",
          {result:true,navHint: params ? "여기서 설문에 기록할 채굴 전 송금을 확인하세요." : "제출한 송금을 확인할 수 있어요."}));
      if (model.page === "mempool") return show({key:"pool-seen",selector:nav("mining"),
        text:params ? "설문에 기록할 채굴 전 대기열을 확인했으면 상단 ‘채굴’ 탭을 누르세요."
          : "대기열을 확인했으면 상단 ‘채굴’ 탭을 누르세요."});
    }
    const hasFunds = w => (w.balance ?? 0) > 0;
    const grants = params && confirmedGrants(chain);
    const funds = params ? users.filter(w => grants.has(w.address)).length >= 2 : users.some(hasFunds);
    if (!funds || pending) {
      if (model.page !== "mining")
        return show(action(pending ? "go-mine-transfer" : "go-mine-funding","mining","#mining-fast",
          pending ? "‘채굴’ 탭으로 가서 송금을 블록에 기록하세요."
            : "‘채굴’ 탭으로 가세요. 새 지갑에 자동 지급된 50코인을 첫 채굴로 확정합니다.",
          {navHint:pending ? "송금을 블록에 기록할 차례예요." : "자동 지급된 시작 코인을 첫 채굴로 확정하세요."}));
      if (model.page === "mining" && model.miningView !== "single")
        return show(action("mine-mode","mining","#mining-view-single","‘한 노드 채굴’을 선택하세요."));
      if (params && node?.wallet && document.querySelector("#mining-wallet").value !== node.wallet)
        return show(action("mine-reward","mining","#mining-wallet","‘보상을 받을 지갑’을 ‘Node A 채굴자’로 선택하세요."));
      if (params && state.difficulty !== 2) {
        const setToTwo = document.querySelector("#difficulty").value === "2";
        return show(action(setToTwo ? "confirm-difficulty" : "set-difficulty","mining",
          setToTwo ? "#difficulty-apply" : "#difficulty",
          setToTwo ? "‘적용’을 눌러 난이도 2를 확정하세요." : "목표 난이도를 2로 바꾸세요."));
      }
      return show(action(pending ? "mine-transfer" : "mine-funding","mining","#mining-fast",
        pending ? "‘연속 실행’으로 대기 중인 송금이 반영되는지 관찰하세요."
          : params ? "보상 지갑을 ‘Node A 채굴자’, 난이도를 2로 두고 ‘연속 실행’을 누르세요."
            : "두 지갑에 아직 확정 코인이 없어요. 첫 채굴에서 지급 요청을 블록에 넣어 보세요.",
        {navHint:pending ? "송금을 블록에 기록할 차례예요." : "자동 지급된 시작 코인을 첫 채굴로 확정하세요."}));
    }
    const tx = model.txStage;
    if (model.page === "transaction" && tx !== "prepared" && tx !== "signed") {
      if (!document.querySelector("#tx-from").value)
        return show(action("pick-sender","transaction","#tx-from","보내는 지갑을 고르세요."));
      if (!document.querySelector("#tx-to").value ||
          document.querySelector("#tx-from").value === document.querySelector("#tx-to").value)
        return show(action("pick-recipient","transaction","#tx-to","받는 지갑은 보내는 지갑과 다르게 선택하세요."));
      if (params && document.querySelector("#tx-amount").value !== "20")
        return show(action("amount","transaction","#tx-amount","송금액을 20코인으로 맞춰 주세요."));
    }
    const id = tx === "prepared" ? "#tx-sign" : tx === "signed" ? "#tx-submit" : "#tx-prepare";
    return show(action("transaction-" + tx,"transaction",id,
      tx === "prepared" ? "작성됐어요. ‘개인키로 서명’을 누르세요."
        : tx === "signed" ? "서명됐어요. ‘검증·제출’을 누르세요."
        : params ? "보내는 지갑과 받는 지갑을 골라 20코인 거래를 작성하세요."
          : "보내는 지갑과 받는 지갑, 금액을 정한 뒤 거래를 작성하세요.",
      {result:tx === "prepared" || tx === "signed"}));
  }
  return {render,reset() { evidence = {}; transferId = undefined; lastResult = ""; retrying = retrySawFailure = repeated = seenFailure = viewedBalances = false; if (!params) mode = "task1"; }};
}
