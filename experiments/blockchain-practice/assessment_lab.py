"""Participant-scoped copies of the basic lab for learning evaluation."""

from hashlib import sha256
from pathlib import Path

from flask import g, request, send_from_directory, url_for

from assessment import mark_assessment_prepared, require_assessment_participant
from blockchain import FAUCET_AMOUNT
from node import Network
from operations import OperationError, PracticeManager
from storage import PracticeStore
from transaction import FAUCET, TRANSFER, Transaction


PREFIX = "/assessment/lab"
API_ENDPOINT_PREFIX = "assessment_lab_api_"
LAB_PHASES = ("task1", "task2")
FALLBACK_OUTCOME = "incomplete"
LAB_API_ENDPOINTS = {
    "state", "wallets", "create_wallet", "faucet", "prepare", "sign", "submit",
    "mempool", "mine_start", "mine_step", "mine_control", "comparison_start",
    "comparison_step", "comparison_control", "chain", "tamper", "tamper_step",
    "tamper_cancel", "sync", "online", "difficulty", "events",
}


def _practice_id(participant_id, variant):
    return sha256(f"assessment-lab:{participant_id}:{variant}".encode()).hexdigest()


def _prepared_network():
    network = Network(difficulty=2)
    miner = network.nodes["A"]
    alice = network.create_wallet("Alice")
    bob = network.create_wallet("Bob")

    def submit(tx):
        accepted, _ = miner.receive_transaction(tx)
        if not accepted:
            raise RuntimeError("평가 준비 체인의 거래 검증에 실패했습니다.")

    def mine():
        candidate = miner.start_mining()
        for _ in range(4):
            result = miner.mine_step(5000, job_id=candidate["job_id"])
            if result.get("found") and result.get("accepted"):
                return
            if not result.get("ok"):
                break
        raise RuntimeError("평가 준비 체인의 블록 생성에 실패했습니다.")

    submit(Transaction(FAUCET, "", alice.address, FAUCET_AMOUNT))
    submit(Transaction(FAUCET, "", bob.address, FAUCET_AMOUNT))
    mine()
    nonce = miner.pending_state().nonces.get(alice.address, 0)
    payment = Transaction(TRANSFER, alice.public_key, bob.address, 20, nonce)
    payment.sign(alice)
    submit(payment)
    mine()

    tip = miner.blockchain.tip
    for node in network.nodes.values():
        blockchain = node.blockchain
        balances = blockchain.state()
        if (tip.index != 2 or blockchain.tip.hash != tip.hash or not blockchain.is_valid()
                or balances.balance(alice.address) != 30 or balances.balance(bob.address) != 70):
            raise RuntimeError("평가 준비 체인의 노드별 장부가 일치하지 않습니다.")
    return network


def _require_prepared_access(participant):
    if participant["phase"] != "task2" or participant.get("prior_outcome") != FALLBACK_OUTCOME:
        raise OperationError("ASSESSMENT_PREPARED_UNAVAILABLE", "과제 1이 미완료일 때 준비된 체인을 열 수 있습니다.", 409)


def _lab_store(app):
    backend = app.extensions.get("postgres_backend")
    limit = app.config.get("ASSESSMENT_MAX_LABS", 500)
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

    def resolve():
        participant = require_assessment_participant(app, LAB_PHASES)
        variant = request.args.get("variant", "original")
        if variant == "prepared":
            _require_prepared_access(participant)
        elif variant != "original":
            raise OperationError("ASSESSMENT_BAD_LAB", "평가 실습 유형을 확인하세요.", 400)
        elif (request.method == "POST" and participant["phase"] == "task2"
              and participant.get("prior_outcome") == FALLBACK_OUTCOME):
            raise OperationError("ASSESSMENT_ORIGINAL_READ_ONLY", "과제 1 기록은 보존됩니다. 준비된 체인에서 과제 2를 진행하세요.", 409)
        practice = manager.find(_practice_id(participant["id"], variant))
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

    def open_lab(variant):
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or not isinstance(data.get("code"), str) or not data["code"]:
            raise OperationError("ASSESSMENT_BAD_CODE", "평가 참가 코드를 확인하세요.", 400)
        code = data["code"]
        participant = require_assessment_participant(app, LAB_PHASES, code=code)
        practice_id = _practice_id(participant["id"], variant)
        if variant == "prepared":
            _require_prepared_access(participant)
            manager.create_named(practice_id, _prepared_network)
            mark_assessment_prepared(app, participant["id"])
        elif participant["phase"] == "task1":
            manager.create_named(practice_id, lambda: Network(difficulty=2))
        elif manager.find(practice_id) is None:
            raise OperationError("ASSESSMENT_LAB_NOT_OPEN", "과제 1에서 시작한 실습이나 준비된 체인을 열어 주세요.", 404)
        anchor = "wallet" if participant["phase"] == "task1" else "chain"
        return {"ok": True, "url": url_for("assessment_lab_basic", code=code, variant=variant, guide=participant["phase"], participant=participant["id"], _anchor=anchor)}

    @app.post(PREFIX + "/open")
    def assessment_lab_open():
        return open_lab("original")

    @app.post(PREFIX + "/prepare")
    def assessment_lab_prepare():
        return open_lab("prepared")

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
