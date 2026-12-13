"""Measure validation and decoding of generated lab checkpoints. No DB or network."""

import argparse
import json
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from education_engine.core.block import calculate_nonce, valid_pow
from education_engine.core.crypto import sign_transaction
from education_engine.core.transaction import build_transaction
from education_engine.service.checkpoint import capture, restore
from education_engine.service.session import LabSession


def advance(lab, height):
    # Alternate the same 100 coins between two educational wallets.
    source, target = lab.wallets if height % 2 else reversed(lab.wallets)
    node = lab.nodes["A"]
    draft = build_transaction(source, target.address, 100, node.utxos, node.mempool,
                              lab.session_id, spend_height=height)
    if not lab.submit("A", sign_transaction(draft, source.private_key)).valid:
        raise AssertionError("unexpected payment rejection")
    candidate = lab.candidate("A", timestamp=node.chain[-1].timestamp + 1)
    for nonce in range(100000):
        block = calculate_nonce(candidate, nonce)
        if valid_pow(block.hash, block.difficulty):
            if not lab.accept_mined("A", block).valid:
                raise AssertionError("unexpected block rejection")
            break
    else:
        raise RuntimeError("difficulty-one mining budget exceeded")
    while lab.queue:
        lab.deliver_next()
    if not all(n.chain[-1].hash == block.hash for n in lab.nodes.values()):
        raise AssertionError("incomplete propagation")


def run(heights, repeats):
    live = LabSession("synthetic")
    live.start(1, example=True)
    for height in range(1, max(heights) + 1):
        advance(live.lab, height)
        if height not in heights:
            continue
        checkpoint = json.loads(json.dumps(capture(live)))
        times = []
        for _ in range(repeats):
            restored = LabSession("copy")
            start = time.perf_counter()
            restore(restored, checkpoint)
            times.append(round((time.perf_counter() - start) * 1000, 2))
            if restored.lab.nodes != live.lab.nodes:
                raise AssertionError("restored node data changed")
        print(json.dumps({"blocks": height, "nodes": 3, "ms": times,
                          "median_ms": statistics.median(times)}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--heights", type=int, nargs="+", default=[10, 30, 60])
    parser.add_argument("--repeats", type=int, default=5)
    args = parser.parse_args()
    if min(args.heights) < 1 or max(args.heights) > 500 or args.repeats < 1:
        parser.error("use heights 1–500 and a positive repeat count")
    run(set(args.heights), args.repeats)
