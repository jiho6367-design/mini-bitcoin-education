"""Participant-scoped copies of the basic lab for learning evaluation."""

from hashlib import sha256
import os
from pathlib import Path

from flask import g, request, send_from_directory, url_for

from assessment import AssessmentError, prune_expired_tests, require_admin, require_assessment_participant
from blockchain import FAUCET_AMOUNT
from node import Network
from operations import OperationError, PracticeManager
from storage import PracticeCapacityError, PracticeStore
from transaction import FAUCET, TRANSFER, Transaction


PREFIX = "/assessment/lab"
API_ENDPOINT_PREFIX = "assessment_lab_api_"
LAB_PHASES = ("task1", "task2")
LEARNER_WALLET_LIMIT = 2
PREREQUISITE_NOTICE = "먼저 거래·채굴에서 20코인 송금을 블록에 기록해 주세요."
LAB_API_ENDPOINTS = {
    "state", "wallets", "create_wallet", "faucet", "prepare", "sign", "submit",
    "mempool", "mine_start", "mine_step", "mine_control", "comparison_start",
    "comparison_step", "comparison_control", "chain", "tamper", "tamper_step",
    "tamper_cancel", "sync", "online", "difficulty", "events",
}


def _practice_id(participant_id, variant):
    return sha256(f"assessment-lab:{participant_id}:{variant}".encode()).hexdigest()


def _learner_wallets(network):
    return set(network.wallets) - {node.wallet.address for node in network.nodes.values()}


def _payment(tx, learners):
    return (tx.tx_type == TRANSFER and tx.amount == 20 and tx.signature
            and tx.sender_address in learners and tx.receiver_address in learners
            and tx.sender_address != tx.receiver_address)


def _grants(block):
    return {tx.receiver_address for tx in block.transactions
            if tx.tx_type == FAUCET and tx.amount == FAUCET_AMOUNT}


def _validate_transfer(network, operation, body):
    if operation == "prepare":
        sender, receiver, amount = body.get("from"), body.get("to"), body.get("amount")
    else:
        # The base handler already checked the payload shape. Recompute the
        # sender from the public key instead of trusting a display field.
        tx = Transaction.from_dict(body["tx"])
        sender, receiver, amount = tx.sender_address, tx.receiver_address, tx.amount
    learners = _learner_wallets(network)
    if (not isinstance(sender, str) or not isinstance(receiver, str)
            or sender not in learners or receiver not in learners
            or sender == receiver or amount != 20 or body.get("node", "A") != "A"):
        raise OperationError("ASSESSMENT_TRANSFER_REQUIRED",
                             "Node A에서 서로 다른 학습용 지갑을 선택해 20코인을 보내세요.", 409)
    node = network.nodes["A"]
    funds = set().union(*(_grants(block) for block in node.blockchain.chain))
    if not {sender, receiver} <= funds or not node.blockchain.is_valid():
        raise OperationError("ASSESSMENT_FUNDING_REQUIRED",
                             "먼저 ‘채굴’에서 두 지갑의 50코인 지급을 확정하세요.", 409)
    if any(_payment(tx, learners) for tx in node.mempool):
        raise OperationError("ASSESSMENT_PAYMENT_PENDING", "20코인 송금이 대기 중이에요. 채굴로 확정하세요.", 409)
    if any(_payment(tx, learners) for block in node.blockchain.chain for tx in block.transactions):
        raise OperationError("ASSESSMENT_PAYMENT_CONFIRMED", "이미 송금을 마쳤어요. 두 지갑의 확정 잔액을 확인하세요.", 409)


def validate_assessment_tamper(practice, node, tx, field, value, mode):
    """Return the unmodified transaction ID to bind the failure to its recovery."""
    if not getattr(g, "assessment_task", None):
        return None
    if (g.assessment_task != "task2" or node.id != "B" or field != "amount" or mode != "simple"
            or not _payment(tx, _learner_wallets(practice.network))
            or value <= 0 or value == tx.amount or not node.blockchain.is_valid()):
        raise OperationError("ASSESSMENT_TAMPER_TARGET",
                             "변조 실습에서 Node B의 서명된 20코인 송금을 고르고 다른 양의 정수로 금액만 바꾸세요.", 409)
    return tx.txid()


def assessment_lab_evidence(app, participant):
    """Read committed ledger snapshots without taking a lab lock inside the survey transaction."""
    store = app.extensions["assessment_lab_manager"].store
    verified = {"task1": False, "task2": False}
    variants = ("original", "prepared") if participant["data"].get("prepared") else ("original",)
    for variant in variants:
        record = store.read(_practice_id(participant["id"], variant))
        if record is None:
            continue
        net = Network.from_dict(record["payload"]["network"], restore_jobs=True)
        chain, peer = net.nodes["A"].blockchain, net.nodes["B"].blockchain
        if not chain.is_valid():
            continue
        learners, funded, payments = _learner_wallets(net), set(), set()
        for block in chain.chain:
            for tx in block.transactions:
                if _payment(tx, learners):
                    payments.add(tx.txid())
                    if variant == "original" and {tx.sender_address, tx.receiver_address} <= funded:
                        verified["task1"] = True
            funded.update(_grants(block))
        # Only server-validated task 2 changes carry this marker. A detached
        # failure, a sync alone or a self-reported result cannot supply it.
        failure = next((event for event in reversed(net.events)
                        if event["node"] == "B" and event["kind"] == "tamper"), None)
        if (failure and failure.get("assessment_payment") in payments
                and any(event["node"] == "B" and event["kind"] == "sync"
                        and event["seq"] > failure["seq"] for event in net.events)
                and chain.tip.hash == peer.tip.hash and peer.is_valid()):
            verified["task2"] = True
    return verified


def validate_assessment_mutation(practice, body):
    """Check the current assessment ledger inside the normal mutation lock."""
    endpoint = request.endpoint or ""
    if not endpoint.startswith(API_ENDPOINT_PREFIX):
        return
    operation = endpoint.removeprefix(API_ENDPOINT_PREFIX)
    command = request.view_args.get("command")
    if operation == "faucet":
        raise OperationError("ASSESSMENT_AUTO_GRANT", "평가에서는 지갑을 만들 때 50코인이 자동으로 지급돼요.", 409)
    if (g.assessment_task == "task2" and operation in (
            "create_wallet", "prepare", "sign", "submit", "difficulty", "mine_start", "mine_step", "mine_control")
            and command != "stop"):
        raise OperationError("ASSESSMENT_TAMPER_PHASE", "지금은 Node B에서 변조와 복구를 실습하세요.", 409)
    if operation in ("prepare", "sign", "submit"):
        _validate_transfer(practice.network, operation, body)
    if operation == "difficulty" and body.get("difficulty") != 2:
        raise OperationError("ASSESSMENT_DIFFICULTY", "거래·채굴 평가의 난이도는 2로 유지하세요.", 409)
    if operation == "create_wallet" and len(_learner_wallets(practice.network)) >= LEARNER_WALLET_LIMIT:
        raise OperationError("ASSESSMENT_WALLET_LIMIT", "평가에서는 송금할 지갑과 받을 지갑, 두 개만 만드세요.", 409)
    if operation == "online" and body.get("online") is False:
        raise OperationError("ASSESSMENT_KEEP_NODES_ONLINE", "평가에서는 노드를 온라인으로 유지하세요.", 409)
    if (operation in ("comparison_start", "comparison_step") or
            operation == "comparison_control" and command != "stop"):
        raise OperationError("ASSESSMENT_SINGLE_MINING_ONLY", "평가에서는 한 노드 채굴을 사용하세요.", 409)
    if operation in ("mine_start", "mine_step", "mine_control") and command != "stop":
        comparison = practice.network.mining_comparison
        if comparison and comparison["status"] in ("running", "paused"):
            raise OperationError("ASSESSMENT_SINGLE_MINING_ONLY", "기존 채굴 비교를 중지한 뒤 한 노드에서 시작하세요.", 409)
        if any(n.candidate is not None and n.id != request.view_args["nid"] for n in practice.network.nodes.values()):
            raise OperationError("ASSESSMENT_SINGLE_MINING_ONLY", "다른 노드의 채굴을 중지한 뒤 한 노드에서 진행하세요.", 409)
        if operation == "mine_start" and (request.view_args["nid"] != "A" or practice.network.difficulty != 2
                                         or body.get("miner") not in (None, practice.network.nodes["A"].wallet.address)):
            raise OperationError("ASSESSMENT_MINING_TARGET", "Node A에서 ‘Node A 채굴자’와 난이도 2로 진행하세요.", 409)


def _restoring_lab_controls():
    if request.endpoint == API_ENDPOINT_PREFIX + "online":
        body = request.get_json(silent=True)
        return isinstance(body, dict) and body.get("online") is True
    if request.endpoint == API_ENDPOINT_PREFIX + "tamper_cancel":
        return True
    return (request.endpoint in (API_ENDPOINT_PREFIX + "comparison_control", API_ENDPOINT_PREFIX + "mine_control") and
            request.view_args.get("command") == "stop")


def _has_confirmed_payment(practice):
    if practice is None:
        return False
    with practice.lock:
        net = practice.network
        learners = _learner_wallets(net)
        for node in net.nodes.values():
            chain = node.blockchain
            if any(_payment(tx, learners)
                   for block in chain.chain for tx in block.transactions) and chain.is_valid():
                return True
        return False


def _require_prepared_access(participant):
    if participant["phase"] != "task2" or not participant["data"].get("prepared"):
        raise OperationError("ASSESSMENT_PREPARED_UNAVAILABLE", PREREQUISITE_NOTICE, 409)


def _lab_store(app):
    backend = app.extensions.get("postgres_backend")
    limit = app.config.get("ASSESSMENT_MAX_LABS", os.environ.get("ASSESSMENT_MAX_LABS", "500"))
    if not str(limit).isdecimal() or int(limit) < 1:
        raise ValueError("ASSESSMENT_MAX_LABS는 양의 정수로 지정하세요.")
    limit = int(limit)
    if backend is not None:
        from postgres_basic_store import PostgresBasicStore
        return PostgresBasicStore(backend, max_practices=limit, table_name="assessment_practices")
    practice_database = app.config["DATABASE"]
    if str(practice_database) == ":memory:":
        return PracticeStore(":memory:", max_practices=limit)
    path = Path(practice_database)
    path = path.with_name(f"{path.stem}-assessment-lab.sqlite3")
    return PracticeStore(path, max_practices=limit)


def register_assessment_lab(app):
    manager = PracticeManager(_lab_store(app))
    app.extensions["assessment_lab_manager"] = manager

    @app.get("/assessment/api/admin/lab-capacity")
    def assessment_lab_capacity():
        require_admin(app)
        used = manager.store.count_practices()
        limit = manager.store.max_practices
        response = app.json.response(ok=True, used=used, limit=limit, remaining=max(0, limit - used))
        response.headers["Cache-Control"] = "no-store"
        return response

    def get_practice(participant, variant="original"):
        return manager.find(_practice_id(participant["id"], variant))

    def ready_variant(participant):
        if _has_confirmed_payment(get_practice(participant)):
            return "original"
        # Previously opened fallback labs remain usable, but new ones are no longer created.
        if participant["data"].get("prepared") and _has_confirmed_payment(get_practice(participant, "prepared")):
            return "prepared"
        return None

    def require_prerequisite(practice):
        if not _has_confirmed_payment(practice):
            raise OperationError("ASSESSMENT_MINING_REQUIRED", PREREQUISITE_NOTICE, 409)

    def resolve():
        participant = require_assessment_participant(app, LAB_PHASES)
        variant = request.args.get("variant", "original")
        repair = request.args.get("repair") == "1"
        g.assessment_task = "task1" if repair else participant["phase"]
        if variant == "prepared":
            _require_prepared_access(participant)
        elif variant != "original":
            raise OperationError("ASSESSMENT_BAD_LAB", "평가 실습 유형을 확인하세요.", 400)
        if repair and (participant["phase"] != "task2" or variant != "original"):
            raise OperationError("ASSESSMENT_BAD_LAB", "거래·채굴 보완은 변조 단계에서 열 수 있습니다.", 409)
        practice = get_practice(participant, variant)
        mutation = request.endpoint in {API_ENDPOINT_PREFIX + action for action in
                                       ("tamper", "tamper_step", "tamper_cancel", "sync")}
        if repair and mutation and request.endpoint != API_ENDPOINT_PREFIX + "sync":
            raise OperationError("ASSESSMENT_MINING_REQUIRED", "보완 실습에서는 송금을 채굴한 뒤 설문으로 돌아가세요.", 409)
        if participant["phase"] == "task2" and not repair and (
                request.endpoint == "assessment_lab_basic" or
                request.method == "POST" and not _restoring_lab_controls()):
            require_prerequisite(practice)
        if practice is None:
            raise OperationError("ASSESSMENT_LAB_NOT_OPEN", "평가 화면에서 실습을 먼저 열어 주세요.", 404)
        return practice

    @app.before_request
    def attach_assessment_practice():
        if not request.path.startswith(PREFIX + "/"):
            return
        if request.method == "POST" and request.headers.get("Origin") != request.host_url.rstrip("/"):
            raise OperationError("ORIGIN_REJECTED", "같은 실습 사이트에서 다시 시도하세요.", 403)
        if request.endpoint and request.endpoint.startswith(API_ENDPOINT_PREFIX):
            g.practice = resolve()
            g.practice_manager = manager

    def open_lab(kind):
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or not isinstance(data.get("code"), str) or not data["code"]:
            raise OperationError("ASSESSMENT_BAD_CODE", "평가 참가 코드를 확인하세요.", 400)
        code = data["code"]
        participant = require_assessment_participant(app, LAB_PHASES, code=code)
        phase = participant["phase"]
        repair = kind == "repair"
        if repair and phase != "task2":
            raise OperationError("ASSESSMENT_BAD_LAB", "변조 단계에서 거래·채굴 보완을 열 수 있습니다.", 409)
        if kind == "prepare":
            _require_prepared_access(participant)
        variant = "original"
        if repair or phase == "task1":
            prune_expired_tests(app)
            try:
                manager.create_named(_practice_id(participant["id"], variant), lambda: Network(difficulty=2))
            except PracticeCapacityError:
                raise AssessmentError(
                    "ASSESSMENT_LAB_CAPACITY",
                    "평가용 장부가 가득 찼습니다. 운영자에게 알려 주세요. 용량을 확보한 뒤 이 화면에서 다시 열 수 있습니다.",
                    503,
                ) from None
        else:
            variant = "prepared" if kind == "prepare" else ready_variant(participant)
            if variant is None:
                raise OperationError("ASSESSMENT_MINING_REQUIRED", PREREQUISITE_NOTICE, 409)
            require_prerequisite(get_practice(participant, variant))
        guide = "task1" if repair else phase
        return {"ok": True, "url": url_for("assessment_lab_basic", code=code, variant=variant,
                                          guide=guide, participant=participant["id"], repair="1" if repair else None,
                                          _anchor="wallet" if guide == "task1" else "chain")}

    @app.post(PREFIX + "/open")
    def assessment_lab_open():
        return open_lab("open")

    @app.post(PREFIX + "/repair")
    def assessment_lab_repair():
        return open_lab("repair")

    @app.get(PREFIX + "/readiness")
    def assessment_lab_readiness():
        if not request.args.get("code"):
            raise OperationError("ASSESSMENT_BAD_CODE", "평가 참가 코드를 확인하세요.", 400)
        participant = require_assessment_participant(app, ("task2",))
        result = app.json.response(ok=True, ready=ready_variant(participant) is not None)
        result.headers["Cache-Control"] = "no-store"
        return result

    @app.post(PREFIX + "/prepare")
    def assessment_lab_prepare():
        return open_lab("prepare")

    @app.get(PREFIX + "/basic")
    def assessment_lab_basic():
        resolve()
        return send_from_directory(app.static_folder, "index.html")

    # Share the established basic handlers and validation with assessment runs.
    # Reset, practice creation, and private-key export stay outside this mode.
    for rule in tuple(app.url_map.iter_rules()):
        if rule.rule.startswith("/api/") and rule.endpoint in LAB_API_ENDPOINTS:
            app.add_url_rule(PREFIX + rule.rule, API_ENDPOINT_PREFIX + rule.endpoint,
                             app.view_functions[rule.endpoint], methods=rule.methods - {"OPTIONS", "HEAD"})
