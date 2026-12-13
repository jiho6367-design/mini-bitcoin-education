"""Versioned JSON checkpoints. Only explicitly allowlisted educational objects are decoded."""

import time
import uuid
from collections import deque
from dataclasses import fields, is_dataclass

from ..core import types
from ..core.block import genesis_utxos, validate_block
from ..core.crypto import create_wallet
from ..core.lab import Lab
from ..core.mining import MiningJob, MiningSample
from ..core.transaction import apply_transaction, reserved_inputs, validate_transaction
from .race import MiningRace

RECORDS = {
    cls.__name__: cls
    for cls in (
        types.Wallet,
        types.TxInput,
        types.TxOutput,
        types.UnsignedTransaction,
        types.Transaction,
        types.UTXO,
        types.Block,
        types.Check,
        types.ValidationResult,
        types.NodeState,
        types.NetworkMessage,
        types.Delivery,
        types.LabEvent,
        MiningSample,
    )
}
OBJECTS = {"Lab": Lab, "MiningJob": MiningJob, "MiningRace": MiningRace}
OMIT = {"_clock", "_waiting_since", "_event_sink"}


def encode(value):
    if value is None or type(value) in (str, int, float, bool):
        return value
    if is_dataclass(value):
        return {
            "record": type(value).__name__,
            "fields": {f.name: encode(getattr(value, f.name)) for f in fields(value)},
        }
    if isinstance(value, dict):
        return {"map": {k: encode(v) for k, v in value.items()}}
    if isinstance(value, (list, tuple, set, deque)):
        return {"sequence": type(value).__name__, "items": [encode(v) for v in value]}
    if type(value).__name__ in OBJECTS and type(value) in OBJECTS.values():
        return {
            "object": type(value).__name__,
            "fields": {
                k: encode(v)
                for k, v in vars(value).items()
                if k not in OMIT and not (isinstance(value, MiningRace) and k == "lab")
            },
        }
    raise ValueError(f"Unsupported checkpoint value: {type(value).__name__}")


def decode(value):
    if not isinstance(value, dict):
        return value
    if "map" in value:
        return {k: decode(v) for k, v in value["map"].items()}
    if "sequence" in value:
        items = [decode(v) for v in value["items"]]
        return {"list": list, "tuple": tuple, "set": set, "deque": lambda x: deque(x, maxlen=12)}[
            value["sequence"]
        ](items)
    attrs = {k: decode(v) for k, v in value["fields"].items()}
    if "record" in value:
        return RECORDS[value["record"]](**attrs)
    cls = OBJECTS[value["object"]]
    # Reject arbitrary attributes, even for known classes.
    allowed = {
        Lab: {
            "session_id",
            "wallets",
            "genesis",
            "nodes",
            "miners",
            "queue",
            "events",
            "last_validation",
            "last_delivery",
            "_sequence",
        },
        MiningJob: {
            "job_id",
            "node",
            "candidate",
            "mode",
            "status",
            "attempts",
            "elapsed_ms",
            "observation_ms",
            "samples",
            "latest",
            "message",
            "seq",
        },
        MiningRace: {
            "id",
            "guided",
            "mode",
            "status",
            "seq",
            "rotation",
            "enabled",
            "single_node",
            "jobs",
            "completed",
            "message",
            "target_reward",
            "advance_node",
            "advance_start",
        },
    }[cls]
    # Existing stored competitions predate the explicit single-node scope.
    if cls is MiningRace and "single_node" not in attrs:
        attrs["single_node"] = None
    if set(attrs) != allowed:
        raise ValueError("Invalid checkpoint fields")
    if cls is MiningRace and attrs["single_node"] is not None and attrs["single_node"] not in types.NODE_IDS:
        raise ValueError("Invalid single mining node")
    obj = cls.__new__(cls)
    obj.__dict__.update(attrs)
    if cls is MiningJob:
        obj._clock = time.perf_counter
        obj._waiting_since = None
    return obj


def capture(session):
    return {
        "version": 1,
        "wallets": encode(session.wallets),
        "lab": encode(session.lab),
        "mining": encode(session.mining),
        "race": encode(session.race),
        "revision": session.revision,
    }


def _validate_branches(node: types.NodeState, genesis: types.Block) -> None:
    """Validate each edge once, keeping a separate spend set at every fork."""
    if not node.chain or node.chain[0] != genesis or node.blocks.get(genesis.hash) != genesis:
        raise ValueError("저장된 시작 블록이 다릅니다.")
    for height, block in enumerate(node.chain):
        if (node.blocks.get(block.hash) != block or block.height != height
                or (height and block.previous_hash != node.chain[height - 1].hash)):
            raise ValueError("활성 체인과 블록 목록이 다릅니다.")

    children: dict[str, list[types.Block]] = {}
    for key, block in node.blocks.items():
        if key != block.hash:
            raise ValueError("저장된 블록 식별자가 다릅니다.")
        if key != genesis.hash:
            children.setdefault(block.previous_hash, []).append(block)

    stack = [(genesis, genesis_utxos(genesis))]
    visited = 0
    while stack:
        parent, outputs = stack.pop()
        visited += 1
        if parent.hash == node.chain[-1].hash and outputs != node.utxos:
            raise ValueError("저장된 UTXO가 체인과 다릅니다.")
        siblings = children.get(parent.hash, ())
        for index, block in enumerate(siblings):
            # UTXOs are immutable. Only the last child can reuse this mapping.
            branch = outputs if index == len(siblings) - 1 else outputs.copy()
            if not validate_block(block, parent, branch).valid:
                raise ValueError("저장된 블록 검증에 실패했습니다.")
            for tx in block.transactions:
                apply_transaction(tx, branch, block.height)
            stack.append((block, branch))
    # Every non-genesis block has exactly one parent reference. Cycles and
    # disconnected branches cannot be reached from genesis.
    if visited != len(node.blocks):
        raise ValueError("저장된 분기 연결이 올바르지 않습니다.")


def restore(session, data, *, fresh=True, validate=True):
    if data.get("version") != 1:
        raise ValueError("지원하지 않는 저장 형식입니다.")
    wallets, lab = decode(data["wallets"]), decode(data["lab"])
    mining, race = decode(data["mining"]), decode(data["race"])
    if validate:
        for wallet in wallets + (list(lab.miners.values()) if lab else []):
            if create_wallet(wallet.name, wallet.private_key) != wallet:
                raise ValueError("지갑 키 검증에 실패했습니다.")
    if lab and validate:
        if wallets != lab.wallets or lab.session_id != lab.genesis.session_id:
            raise ValueError("실습 식별자 또는 지갑이 다릅니다.")
        if set(lab.nodes) != set(types.NODE_IDS):
            raise ValueError("노드가 누락됐습니다.")
        for node in lab.nodes.values():
            _validate_branches(node, lab.genesis)
            pending = []
            for tx in node.mempool:
                if not validate_transaction(
                    tx,
                    node.utxos,
                    lab.session_id,
                    reserved_inputs(pending),
                    node.chain[-1].height + 1,
                ).valid:
                    raise ValueError("저장된 멤풀 검증에 실패했습니다.")
                pending.append(tx)
    session.lab = lab
    session.wallets = lab.wallets if lab else wallets
    session.mining, session.race = mining, race
    session.revision = data["revision"]
    if race:
        race.lab = lab
    if fresh:
        for job in ([mining] if mining else []) + (list(race.jobs.values()) if race else []):
            job.job_id = str(uuid.uuid4())
            if job.status == "running":
                job.status = "paused"
        if race:
            race.id = str(uuid.uuid4())
            if race.status == "running":
                race.status = "paused"
