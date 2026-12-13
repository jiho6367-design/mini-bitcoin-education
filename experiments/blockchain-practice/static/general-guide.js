import { makeGuide } from "./interactive-guide.js";
import { jobIsActive, strictInteger } from "./ui-state.js";

const $ = (selector) => document.querySelector(selector);
const tab = (page) => '#primary-nav [data-page="' + page + '"]';
const field = (id) => $(id).value;
const nodeCard = (node) => '.network-card[data-node="' + CSS.escape(node) + '"]';
const walletRow = (address) => '#wallet-list [data-wallet-address="' + CSS.escape(address) + '"]';
const poolRow = (txid) => '#mempool-list [data-txid="' + CSS.escape(txid) + '"]';
const action = (page, selector, text) => ({ page, selector, text });
const read = (page, selector, text, title = "확인할 곳") =>
  ({ page, selector, text, title, result: true, point: false });
const message = (text) => ({ text });

export function mountGeneralGuide(model) {
  const workspace = $(".app-shell");
  const controls = document.createElement("div");
  controls.className = "general-guide-controls";
  controls.innerHTML = `
    <button type="button" class="secondary" data-tour>정석 따라가기</button>
    <button type="button" class="secondary" data-read hidden>확인 위치 보기</button>
    <button type="button" class="secondary" data-reviewed hidden>확인했어요</button>
    <button type="button" class="secondary" data-stay hidden>현재 실습 계속 보기</button>
    <button type="button" class="secondary" data-new-practice hidden>새 실습 시작하기</button>
    <details><summary>다른 도움 보기</summary><div class="general-guide-choices"></div></details>`;
  const detail = controls.querySelector("details");
  const choiceList = detail.querySelector(".general-guide-choices");
  const tourButton = controls.querySelector("[data-tour]");
  const readButton = controls.querySelector("[data-read]");
  const reviewed = controls.querySelector("[data-reviewed]");
  const stay = controls.querySelector("[data-stay]");
  const newPractice = controls.querySelector("[data-new-practice]");
  const display = makeGuide("basic:general", $("#interactive-guide-toggle"), undefined, {
    controls, manual: true, workspace,
  });

  let practice, lastPage, previousStep, nextTourPage;
  let chosen, failure, networkResult;
  let tour = "off", tourFailure, tourRecovery, blockReview;
  let displayedChoices = [];

  const blocks = () => model.chain?.blocks ?? [];
  const users = () => model.wallets.filter((wallet) => !wallet.is_node_wallet);
  const nodes = () => model.state?.nodes ?? [];
  const current = () => nodes().find((node) => node.id === model.node);
  const wallet = (address) => model.wallets.find((item) => item.address === address);
  const available = (item) => (item?.balance ?? 0) + (item?.pending_in ?? 0) - (item?.pending_out ?? 0);
  const label = (address) => {
    if (!address) return "시스템";
    const name = wallet(address)?.name;
    if (!name) return address.slice(-6);
    return model.wallets.some((item) => item.name === name && item.address !== address)
      ? name + " (" + address.slice(-6) + ")" : name;
  };
  const transferLabel = (tx) => label(tx.sender_address) + " → " + label(tx.receiver_address) + " · " + tx.amount + "코인";
  const poolLabel = (tx) => tx.type === "faucet"
    ? label(tx.receiver_address) + " · 연습 코인 " + tx.amount + "개 지급" : transferLabel(tx);
  const transfers = () => model.mempool.filter((tx) => tx.type === "transfer");
  const hasWork = () => jobIsActive(model.mining) || model.tamper?.status === "running" ||
    ["running", "paused"].includes(model.comparison?.status);
  const minableBlocks = () => blocks().filter((block) => block.index > 0 && block.transactions.length);
  const selectedBlock = () => minableBlocks().find((block) => String(block.index) === field("#tamper-block"));
  const failedBlock = () => blocks().find((block) => !block.valid &&
    model.tamperTouched && String(block.index) === field("#tamper-block")) ?? blocks().find((block) => !block.valid);

  function go(page, text) {
    return action(page, tab(page), text);
  }

  function walletStep() {
    if (!current()?.online) return recoverConnection(model.node);
    return field("#wallet-name").trim()
      ? action("wallet", "#wallet-create", "지갑을 만들면 시작 코인 50개가 지급 대기열에 들어가요.")
      : action("wallet", "#wallet-name", "새 지갑의 이름을 입력하세요.");
  }

  function walletResult(item) {
    if (item.balance_valid === false)
      return read("wallet", walletRow(item.address), label(item.address) + " 지갑의 잔액을 확인하려면 이 노드의 체인을 먼저 복구해야 해요.");
    return read("wallet", walletRow(item.address), label(item.address) + "의 확정 잔액은 " + item.balance +
      "코인이에요. 대기 입금 " + item.pending_in + "코인, 대기 출금 " + item.pending_out + "코인이 있어요.");
  }

  function poolResult(tx) {
    return read("mempool", poolRow(tx.txid), poolLabel(tx) + " · Node " + model.node + "에서 블록 반영을 기다리고 있어요.");
  }

  function txStep() {
    if (model.chain?.valid === false) return go("chain", "이 노드의 체인이 검증에 실패했어요. 블록·변조에서 실패 이유를 확인하세요.");
    const signed = model.tx?.signed;
    if (model.txStage === "confirmed" && signed)
      return read("transaction", "#tx-result", transferLabel(signed) + " 송금이 Node " + model.node + "의 블록에 기록됐어요.");
    if (model.txStage === "submitted" && signed)
      return go("mempool", transferLabel(signed) + " 송금이 등록됐어요. 대기열에서 확인할 수 있어요.");
    if (model.txStage === "unconfirmed")
      return go("mempool", "현재 노드에서 이 거래의 확정 상태가 바뀌었어요. 대기열을 확인하세요.");
    if (model.txStage === "signed" && model.txFeedback.startsWith("거부"))
      return action("transaction", "#tx-tamper", model.txFeedback + " 원래 거래를 보내려면 금액 변조 체크를 해제하세요.");
    if (model.txStage === "signed")
      return current()?.online ? action("transaction", "#tx-submit", "서명한 거래를 현재 노드에 검증·제출하세요.") : recoverConnection(model.node);
    if (model.txStage === "prepared")
      return action("transaction", "#tx-sign", "거래 내용을 확인하고 ‘개인키로 서명’을 누르세요.");
    if (!model.wallets.some((item) => available(item) > 0))
      return !users().length
        ? go("wallet", "보낼 수 있는 코인이 없어요. 지갑을 만들면 시작 코인이 지급 대기열에 들어가요.")
        : go("mining", "보낼 수 있는 코인이 없어요. 채굴 탭에서 시작 코인을 확정하거나 채굴 보상을 받을 수 있어요.");
    const from = field("#tx-from"), to = field("#tx-to");
    if (!from || !to || (from === to && !model.formTouched))
      return action("transaction", from ? "#tx-to" : "#tx-from", "보내는 지갑과 받는 지갑을 골라 주세요.");
    if (strictInteger(field("#tx-amount")) === null)
      return action("transaction", "#tx-amount", "송금액은 1 이상의 정수로 입력하세요.");
    if (from === to)
      return action("transaction", "#tx-to", "같은 지갑으로 보내면 순잔액은 그대로예요. 지갑 간 이동을 보려면 다른 받는 지갑을 고르세요.");
    const sender = wallet(from);
    if (sender?.balance === 0 && sender.pending_in > 0 && !model.formTouched)
      return go("mining", label(from) + "의 입금이 대기 중이에요. 채굴하면 확정 잔액에서 확인할 수 있어요.");
    if (sender && available(sender) <= 0)
      return action("transaction", "#tx-from", label(from) + "에 보낼 수 있는 코인이 없어요. 잔액이 있는 보내는 지갑을 골라 보세요.");
    return action("transaction", "#tx-prepare", label(from) + " → " + label(to) + " · 금액을 확인하고 거래를 작성하세요.");
  }

  function miningStep(fromTour = false) {
    if (model.miningView === "compare") {
      if (fromTour && !hasWork())
        return action("mining", "#mining-view-single", "정석 따라가기에서는 한 노드에서 블록을 채굴해 볼게요.");
      if (model.comparison?.status === "found")
        return read("mining", "#comparison-result", "Node " + model.comparison.winner + "가 먼저 찾았어요. 각 노드에 블록이 전달됐는지 확인하세요.");
      if (model.comparisonLooping)
        return read("mining", "#comparison-status", "세 노드에서 계산 중이에요. 각 노드의 시도 횟수를 비교할 수 있어요.");
      if (["running", "paused"].includes(model.comparison?.status))
        return action("mining", "#comparison-resume", "계산을 이어가려면 ‘계속 비교’를 누르세요.");
      if (nodes().some((node) => !node.online || !node.valid) || new Set(nodes().map((node) => node.tip_hash)).size > 1)
        return go("network", "세 노드가 온라인이고 같은 유효한 장부를 가질 때 비교를 시작할 수 있어요.");
      return action("mining", "#comparison-start", "A·B·C가 각자 해시를 계산해 어느 노드가 먼저 찾는지 비교할 수 있어요.");
    }
    if (model.chain?.valid === false) return go("chain", "현재 노드의 체인을 먼저 복구하면 채굴을 시작할 수 있어요.");
    if (model.tamper?.status === "running") return go("chain", "변조 실험의 재채굴이 진행 중이에요. 진행 상태를 확인하세요.");
    const job = model.mining;
    if (jobIsActive(job)) {
      if (job.status === "paused" || !model.looping)
        return action("mining", "#mining-resume", "현재 후보의 해시 계산을 이어가려면 ‘계속 계산’을 누르세요.");
      return read("mining", "#mining-status", "Node " + model.node + "에서 해시를 계산 중이에요. 조건을 만족하는 해시를 찾으면 블록이 추가돼요.");
    }
    if (!model.mempool.length && job?.status === "found" && blocks().some((block) => block.index === job.index && block.hash === job.hash))
      return action("chain", "#mining-chain-jump", "블록 #" + job.index + "을 찾았어요. 블록에 기록된 거래와 검증 결과를 확인하세요.");
    if (job?.status === "error") return read("mining", "#mining-result", $("#mining-result").textContent);
    return action("mining", "#mining-fast", model.mempool.length
      ? "대기 거래 " + model.mempool.length + "건이 있어요. ‘연속 실행’으로 후보 블록의 해시를 계산하세요."
      : "대기 거래가 없어도 채굴할 수 있어요. 채굴하면 보상 거래가 들어 있는 블록을 만들어요.");
  }

  function chainStep() {
    if (model.tamper?.status === "running")
      return model.tamperLooping ? read("chain", "#tamper-result", "복사본에서 재채굴 중이에요. 진행 상태를 확인하세요.")
        : action("chain", "#tamper-start", "재채굴을 이어가려면 ‘재채굴 계속’을 누르세요.");
    const failed = failedBlock();
    if (failed)
      return { ...read("chain", "#verified-block-" + failed.index + " [data-failure-reasons]",
        "블록 #" + failed.index + "에서 실패한 검사를 확인하세요." + (tour === "active"
          ? " 이유를 읽은 뒤 ‘확인했어요’를 누르면 복구를 안내해요."
          : " 복구하려면 ‘다른 도움 보기’에서 ‘체인 복구하기’를 고르세요."), "실패 이유"), reviewFailure: tour === "active" };
    if (model.chain?.valid === false) return recoverChain();
    if (networkResult?.restored && networkResult.node === model.node && current()?.valid)
      return go("network", "Node " + model.node + "의 체인이 다시 유효해졌어요. 노드·동기화에서 끝 블록 해시를 비교해 보세요.");
    const block = selectedBlock();
    if (!block) {
      const other = nodes().find((node) => node.id !== model.node && node.height > 0);
      if (other && !model.mempool.length)
        return action("chain", "#node-select", "지금 보는 노드에는 변조할 블록이 없어요. Node " + other.id + "에는 채굴된 블록이 있어요.");
      return go("mining", "지금 보는 노드에는 변조할 블록이 없어요. " +
        (transfers().length ? "대기 중인 송금 " + transfers().length + "건을 채굴하면 블록에 기록된 송금을 변조해 볼 수 있어요."
          : "먼저 블록을 채굴해 보세요."));
    }
    if (hasWork()) return go("mining", "채굴이 진행 중이에요. 채굴이 끝나면 이 블록을 변조해 볼 수 있어요.");
    if (!model.tamperTouched && minableBlocks().length > 1)
      return action("chain", "#tamper-block", "변조할 블록을 고르세요. 이 목록에서 송금이나 채굴 보상이 든 블록을 볼 수 있어요.");
    const tx = block.transactions[Number(field("#tamper-tx"))];
    if (!tx) return action("chain", "#tamper-tx", "블록에서 바꿔 볼 거래를 고르세요.");
    const isAmount = field("#tamper-field") === "amount";
    const value = field("#tamper-value").trim();
    if (isAmount ? strictInteger(value, 0) === null || Number(value) === tx.amount
      : !/^[a-f0-9]{64}$/i.test(value) || value === tx.receiver_address)
      return action("chain", "#tamper-value", isAmount
        ? "현재 금액 " + tx.amount + "코인과 다른 0 이상의 정수를 입력하세요."
        : "현재 주소와 다른 64자리 16진수 주소를 입력하세요.");
    return action("chain", "#tamper-start", "Node " + model.node + "의 블록 #" + block.index + "에서 선택한 거래를 확인하고 변조해 보세요.");
  }

  function recoverConnection(node) {
    return action("network", nodeCard(node) + " [data-online]", "Node " + node + "가 오프라인이에요. 연결을 다시 켜려면 ‘온라인으로’를 누르세요.");
  }

  function recoverChain() {
    const selected = current();
    if (!selected) return message("현재 노드의 장부를 불러오는 중이에요.");
    if (!selected.online) return recoverConnection(selected.id);
    const peers = nodes().filter((node) => selected.peers.includes(node.id) && node.valid);
    if (peers.some((node) => node.online))
      return action("chain", "#chain-sync", "연결된 정상 노드의 장부를 가져오려면 ‘다른 노드와 동기화’를 누르세요.");
    if (peers.length) return recoverConnection(peers[0].id);
    return read("chain", "#chain-status", "인접 노드 중 복구에 쓸 유효한 장부가 없어요. 각 노드의 검증 상태를 확인해 보세요.");
  }

  function hashHelp(node) {
    return read("network", nodeCard(node) + " dd.mono", "이 값은 Node " + node + "가 가진 마지막 블록의 해시예요. 다른 노드와 끝 블록이 같은지 비교할 수 있어요.", "끝 블록 해시");
  }

  function networkStep() {
    const result = networkResult;
    if (result) {
      const node = nodes().find((item) => item.id === result.node);
      if (node && result.kind === "sync" && result.changed) {
        const matching = nodes().filter((item) => item.id !== node.id && item.valid && item.tip_hash === node.tip_hash).map((item) => "Node " + item.id);
        return read("network", nodeCard(node.id) + " dd.mono",
          (result.restored && node.valid ? "Node " + node.id + "의 체인이 다시 유효해졌어요." : "Node " + node.id + "가 장부를 동기화했어요.") +
          (matching.length ? " " + matching.join(", ") + "와 끝 블록 해시가 같아요." : " 현재 끝 블록 해시를 확인하세요."), "동기화 결과");
      }
      if (node && result.kind === "sync")
        return read("network", nodeCard(node.id), nodes().every((item) => item.tip_hash === node.tip_hash) && node.valid
          ? "노드들의 끝 블록 해시가 이미 같아서 장부가 그대로예요."
          : "이 노드가 채택할 새 유효 체인이 없어 장부가 그대로예요.", "동기화 결과");
      if (node && result.kind === "connection")
        return read("network", nodeCard(node.id) + " .connection", node.online
          ? "Node " + node.id + "가 다시 연결됐어요. 장부를 비교한 뒤 필요하면 동기화를 누르세요."
          : "Node " + node.id + "가 오프라인이에요. 기존 장부는 그대로 볼 수 있고 로컬 채굴도 할 수 있어요.", "연결 상태");
    }
    const node = current();
    if (!node) return message("노드 정보를 불러오는 중이에요.");
    if (!node.online) return recoverConnection(node.id);
    if (!node.valid) {
      if (nodes().some((peer) => node.peers.includes(peer.id) && peer.online && peer.valid))
        return action("network", nodeCard(node.id) + " [data-sync]", "Node " + node.id + "의 체인이 검증에 실패했어요. 정상 노드와 동기화해 보세요.");
      if (!nodes().some((peer) => node.peers.includes(peer.id) && peer.valid))
        return read("network", nodeCard(node.id), "지금은 장부를 복구할 정상 이웃이 없어요. 다른 노드의 검증 상태를 확인해 보세요.");
      return recoverChain();
    }
    return hashHelp(node.id);
  }

  function contextStep() {
    switch (model.page) {
      case "wallet": {
        if (current() && !current().online) return recoverConnection(model.node);
        if (!users().length || field("#wallet-name").trim()) return walletStep();
        if (model.chain?.valid === false) return go("chain", "잔액을 확인하려면 현재 노드의 체인을 먼저 복구해 주세요.");
        const pending = model.mempool.filter((tx) => tx.type === "faucet");
        if (pending.length) return go("mempool", "시작 코인 지급 " + pending.length + "건이 대기 중이에요. 지급 내역을 확인할 수 있어요.");
        if (users().length === 1) return walletResult(users()[0]);
        return message("잔액을 확인할 지갑을 ‘다른 도움 보기’에서 고르거나, 거래·서명에서 보낼 지갑과 받을 지갑을 골라 보세요.");
      }
      case "transaction": return txStep();
      case "mempool": {
        const pending = transfers();
        if (!model.mempool.length) return model.txStage === "signed" || model.txStage === "prepared"
          ? go("transaction", "작성 중인 거래는 아직 제출 전이라 대기열에 없어요.")
          : read("mempool", "#mempool-metrics", "Node " + model.node + "에는 대기 중인 거래가 없어요.");
        const payments = model.mempool.length - pending.length;
        const counts = [pending.length && "송금 " + pending.length + "건", payments && "지급 " + payments + "건"].filter(Boolean).join(", ");
        return go("mining", counts + "이 대기 중이에요. 채굴하면 후보 블록에 거래를 담을 수 있어요.");
      }
      case "mining": return miningStep();
      case "chain": return chainStep();
      case "network": return networkStep();
      case "events": return action("events", "#events-filter", "거래·채굴·검증 실패·동기화 중 보고 싶은 기록 유형을 고르세요.");
      default: return message("‘정석 따라가기’를 눌러 순서대로 진행하거나, ‘다른 도움 보기’에서 시작할 작업을 고를 수 있어요.");
    }
  }

  function choices() {
    switch (model.page) {
      case "wallet": return [
        ["create", "지갑 만들기", walletStep()],
        ["send", "송금할 지갑 고르기", go("transaction", "거래·서명에서 보낼 지갑과 받을 지갑을 고르세요.")],
        ...model.wallets.map((item) => [item.address, label(item.address) + " 잔액 보기", walletResult(item)]),
      ];
      case "transaction": return [
        ["form", "지금 입력한 거래 이어가기", txStep()],
        ["balance", "보내는 지갑의 확정 잔액과 대기 출금", read("transaction", "#tx-balance-hint", $("#tx-balance-hint").textContent)],
        ["pool", "등록된 거래 확인", go("mempool", "현재 노드에 등록된 거래는 거래 대기열에서 확인할 수 있어요.")],
      ];
      case "mempool": return model.mempool.map((tx) => [tx.txid, poolLabel(tx), poolResult(tx)]);
      case "mining": return [
        ["hash", "Nonce와 해시 보기", read("mining", "#mining-hash", "Nonce는 계산할 때 바꾸는 숫자예요. 해시가 목표 조건을 만족하면 블록을 찾은 거예요.")],
        ["step", "한 번씩 계산하기", action("mining", "#mining-step", "‘한 번 계산하기’를 누르면 한 개의 Nonce로 해시를 계산해요.")],
        ["compare", "세 노드 채굴 비교", action("mining", "#mining-view-compare", "‘세 노드 비교’에서 A·B·C가 계산한 해시와 블록 전달을 비교할 수 있어요.")],
      ];
      case "chain": return [
        ...(failedBlock() ? [["failure", "실패 이유 보기", chainStep()]] : []),
        ...(model.chain?.valid === false ? [["recover", "체인 복구하기", recoverChain()]] : []),
        ["tamper", "변조 대상 고르기", selectedBlock() && model.chain?.valid
          ? action("chain", "#tamper-block", "바꿔 볼 거래가 들어 있는 블록을 고르세요.") : chainStep()],
      ];
      case "network": return nodes().flatMap((node) => [
        ["hash-" + node.id, "Node " + node.id + " 끝 블록 해시", hashHelp(node.id)],
        ["connection-" + node.id, "Node " + node.id + " 연결 상태", node.online
          ? read("network", nodeCard(node.id) + " .connection", "Node " + node.id + "는 온라인이에요. 다른 온라인 노드와 기록을 주고받을 수 있어요.")
          : recoverConnection(node.id)],
        ["sync-" + node.id, "Node " + node.id + " 동기화", node.online
          ? action("network", nodeCard(node.id) + " [data-sync]", "동기화하면 Node " + node.id + "가 연결된 노드의 유효 체인과 작업량을 비교해요.")
          : recoverConnection(node.id)],
      ]);
      case "events": return [
        ["records", "기록 유형 고르기", contextStep()],
        ["export", "기록 내려받기", action("events", "#events-export", "현재 실습의 기록을 JSON 파일로 내려받을 수 있어요.")],
      ];
      default: return [
        ["wallet", "지갑과 송금 시작하기", go("wallet", "지갑 탭에서 지갑을 만들거나 가지고 있는 잔액을 확인해 보세요.")],
        ["mining", "채굴부터 보기", go("mining", "채굴 탭에서 Nonce와 해시가 어떻게 바뀌는지 볼 수 있어요.")],
        ["chain", "변조·복구부터 보기", go("chain", "블록·변조 탭에서 현재 장부와 변조할 수 있는 거래를 확인해 보세요.")],
      ];
    }
  }

  // Derive the next tour step from the current practice, including work done outside the guide.
  function tourStep() {
    if (model.tamper?.status === "running") return chainStep();
    if (hasWork())
      return model.page === "mining" ? miningStep(true)
        : go("mining", "채굴 탭에서 현재 계산 상태를 확인하세요.");
    if (tourRecovery && nodes().some((node) => node.id === tourRecovery && node.valid)) {
      return model.page === "network"
        ? { ...read("network", nodeCard(tourRecovery) + " dd.mono", "복구한 노드의 끝 블록 해시를 다른 노드와 비교해 보세요.", "정석 따라가기 · 결과 확인"), finishTour: true }
        : go("network", "복구를 마쳤어요. 노드·동기화에서 끝 블록 해시를 비교해 보세요.");
    }
    if (model.chain?.valid === false) return tourFailure ? recoverChain() : chainStep();
    if (model.page === "chain" && blockReview?.node === model.node) {
      const block = blocks().find((item) => item.hash === blockReview.hash);
      if (block) return { ...read("chain", "#verified-block-" + block.index,
        "블록 #" + block.index + "의 거래와 검증 결과를 읽고 ‘확인했어요’를 누르세요."), reviewBlock: true };
    }
    if (transfers().length) return model.page === "mining" ? miningStep(true)
      : go("mining", "송금이 대기 중이에요. 채굴 탭에서 블록에 기록해 보세요.");
    if (blocks().some((block) => block.transactions.some((tx) => tx.type === "transfer"))) return chainStep();
    if (users().length < 2) return model.page === "wallet" ? walletStep()
      : go("wallet", "송금할 지갑을 준비해 보세요. 지갑 탭에서 보낼 지갑과 받을 지갑을 만들 수 있어요.");
    if (!users().some((item) => item.balance > 0))
      return model.page === "mining" ? miningStep(true) : go("mining", "시작 코인을 블록에 기록하려면 채굴 탭을 열어 주세요.");
    return model.page === "transaction" ? txStep() : go("transaction", "확정 잔액이 있는 지갑에서 다른 지갑으로 송금해 보세요.");
  }

  function failureStep() {
    if (!failure || failure.page !== model.page || failure.node !== model.node || failure.practice !== practice) return null;
    if (failure.code === "NODE_OFFLINE" || /노드 오프라인/.test(failure.text)) return recoverConnection(model.node);
    if (failure.code === "MEMPOOL_LIMIT") return go("mining", failure.text);
    if (failure.code === "INVALID_CHAIN") return go("chain", failure.text);
    if (failure.code === "CHAIN_LIMIT") return action(model.page, "#practice-new", failure.text);
    const attempt = failure.attempt;
    const summary = attempt && attempt.from && attempt.to && strictInteger(attempt.amount) !== null
      ? transferLabel({ sender_address: attempt.from, receiver_address: attempt.to, amount: attempt.amount }) + " 송금이 등록되지 않았어요. " : "";
    const earlier = model.page === "transaction" && transfers().length ? " 앞서 등록된 송금 " + transfers().length + "건은 대기 중이에요." : "";
    return { ...action(model.page, failure.selector, summary + failure.text + earlier), title: "방금 막힌 이유" };
  }

  function reset() {
    chosen = failure = networkResult = previousStep = nextTourPage = undefined;
    tour = "off";
    tourFailure = tourRecovery = blockReview = undefined;
    detail.open = false;
  }

  function render() {
    if (practice !== model.practice?.id) {
      // The first load can finish after the user has already started the guide.
      if (practice !== undefined) reset();
      practice = model.practice?.id;
    }
    if (lastPage !== model.page) {
      // When the guide has its own lane the exercise scrolls independently.
      workspace.scrollTop = 0;
      if (model.page !== "chain") blockReview = undefined;
      if (tour === "active" && nextTourPage !== model.page) tour = "paused";
      if (tour === "complete" || tour === "new") tour = "off";
      chosen = undefined;
      detail.open = false;
      lastPage = model.page;
    }
    const finishing = tour === "complete" || tour === "new";
    displayedChoices = model.serverReady && !finishing ? choices() : [];
    const signature = JSON.stringify(displayedChoices.map(([key, name]) => [key, name]));
    if (choiceList.dataset.signature !== signature) {
      choiceList.dataset.signature = signature;
      choiceList.replaceChildren(...displayedChoices.map(([key, name]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary";
        button.dataset.choice = key;
        button.textContent = name;
        return button;
      }));
    }
    detail.hidden = !displayedChoices.length;
    const picked = displayedChoices.find(([key]) => key === chosen)?.[2];
    if (!picked) chosen = undefined;
    let step;
    if (!model.serverReady || !model.state)
      step = message(navigator.onLine ? "실습 상태를 불러오는 중이에요." : "인터넷 연결을 기다리는 중이에요.");
    else if (picked) step = picked;
    else if (model.pending && !hasWork()) step = message("요청을 처리하고 있어요. 완료되면 현재 상태를 보여드릴게요.");
    else if (tour === "complete")
      step = { title: "정석 따라가기 완료", text: "지금 만든 기록을 더 살펴보거나, 빈 실습에서 다시 시작할 수 있어요." };
    else if (tour === "new")
      step = { ...action(model.page, "#practice-new", "상단 ‘새 실습’을 누르고 확인하면 ‘시작하기’ 화면에서 새 실습을 시작해요."), title: "정석 따라가기 완료" };
    else step = failureStep() ?? (tour === "active" ? tourStep() : contextStep());
    if (step.selector && !$(step.selector)?.getClientRects().length && step.page && step.page !== model.page) {
      step = { ...step, selector: tab(step.page), point: true };
    }
    if (step.point !== false && step.selector && $(step.selector)?.matches(":disabled") && hasWork()) {
      const workPage = model.tamper?.status === "running" ? "chain" : "mining";
      step = model.page === workPage
        ? read(workPage, "#task-message", "진행 중인 계산 때문에 지금은 이 작업이 잠겨 있어요.")
        : go(workPage, "진행 중인 계산 때문에 지금은 이 작업이 잠겨 있어요. 계산 상태를 확인해 보세요.");
    }
    tourButton.hidden = finishing;
    if (!finishing)
      tourButton.textContent = step.finishTour ? "정석 따라가기 마치기" : { off: "정석 따라가기", active: "상황별 도움", paused: "정석 따라가기 이어서" }[tour];
    stay.hidden = !finishing;
    newPractice.hidden = tour !== "complete";
    newPractice.disabled = !model.serverReady || Boolean(model.pending);
    readButton.hidden = step.point !== false || !step.selector || !$(step.selector)?.getClientRects().length;
    reviewed.hidden = !step.reviewFailure && !step.reviewBlock;
    if (tour === "active" && step.page) nextTourPage = step.page;
    previousStep = step;
    display.update({ ...step, key: model.page + ":" + model.node + ":" + step.selector + ":" + step.title,
      title: step.title ?? (tour === "active" ? "정석 따라가기" : "실습 가이드") });
  }

  tourButton.addEventListener("click", () => {
    tour = previousStep?.finishTour ? "complete" : tour === "active" ? "paused" : "active";
    chosen = undefined;
    detail.open = false;
    render();
    if (tour === "complete") stay.focus({ preventScroll: true });
  });
  stay.addEventListener("click", () => {
    tour = "off";
    render();
    tourButton.focus({ preventScroll: true });
  });
  newPractice.addEventListener("click", () => {
    tour = "new";
    render();
    $("#practice-new").focus();
  });
  readButton.addEventListener("click", () => {
    if (previousStep?.selector) {
      const target = $(previousStep.selector);
      // Include the changing nonce and hash, not just the status chip.
      (target?.closest(".mining-console") ?? target)?.scrollIntoView({ block: "center", inline: "nearest" });
    }
  });
  reviewed.addEventListener("click", () => {
    if (previousStep?.reviewBlock) blockReview = undefined;
    else if (previousStep?.reviewFailure) tourFailure = model.node;
    render();
    tourButton.focus({ preventScroll: true });
  });
  controls.addEventListener("click", (event) => {
    const choice = event.target.closest("[data-choice]");
    if (!choice) return;
    chosen = choice.dataset.choice;
    if (tour === "active") tour = "paused";
    detail.open = false;
    detail.querySelector("summary").focus({ preventScroll: true });
    render();
  });
  document.addEventListener("click", (event) => {
    if (chosen && previousStep?.point !== false && previousStep?.selector &&
      event.target.closest("button,a")?.matches(previousStep.selector)) chosen = undefined;
  }, true);
  detail.addEventListener("toggle", display.position);

  return {
    render, reset, close: display.close,
    reviewMinedBlock() {
      if (tour !== "active" || model.mining?.status !== "found") return;
      blockReview = { node: model.node, hash: model.mining.hash };
      nextTourPage = "chain";
    },
    feedback(item) { failure = item; },
    clearFailure() { failure = undefined; },
    networkResult(result) {
      networkResult = result;
      if (result.restored) tourRecovery = result.node;
    },
    clearNetworkResult() { networkResult = undefined; },
    markTamper() { networkResult = tourFailure = tourRecovery = undefined; },
  };
}
