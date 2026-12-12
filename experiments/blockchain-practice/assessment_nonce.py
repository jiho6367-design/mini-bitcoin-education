"""Per-search receipts for the fixed classroom Hashcash exercise.

The challenge binds a worker's transcript to one start. This is reproducible
execution evidence, not device attestation or evidence of unaided work.
"""
import hashlib
import hmac
import math
import secrets

NONCE_STUDY_MESSAGE = "mini-bitcoin-nonce-study-01"
TTL_MS = 30 * 60 * 1000
MODES = ("auto", "cpu", "gpu", "hybrid")


class RunError(ValueError):
    pass


def _require(condition):
    if not condition:
        raise RunError("실행 기록이 일치하지 않습니다. 평가 탭에서 다시 열고 해당 난이도를 탐색하세요.")


def _digest(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def _hash(index):
    return _digest(NONCE_STUDY_MESSAGE + str(index))


def _validate(run, body):
    d = run["difficulty"]
    ranges = body.get("ranges")
    # Fixed exercise only. Limit both input size and server replay work.
    _require(isinstance(ranges, list) and 1 <= len(ranges) <= 256)
    signature = [run["id"], str(d)]
    counts = {"cpu": 0, "gpu": 0}
    intervals = []
    winner = None
    for batch in ranges:
        _require(isinstance(batch, list) and len(batch) == 3)
        device, start, count = batch
        _require(device in ("cpu", "gpu") and type(start) is int and type(count) is int)
        end = start + count
        _require(0 <= start < end <= 65536 and count <= 4096 and len(str(start)) == len(str(end - 1)))
        _require(run["mode"] != "cpu" or device == "cpu")
        if device == "gpu":
            _require(count == min(4096, 10 ** len(str(start)) - start))
        intervals.append((start, end))
        counts[device] += count
        _require(sum(counts.values()) <= 65536)
        signature.append(f"{device},{start},{count},{_hash(end - 1)}")
    seal = body.get("seal")
    _require(isinstance(seal, str) and seal.isascii() and hmac.compare_digest(seal, _digest("|".join(signature))))
    cursor = 0
    skipped = False
    for start, end in sorted(intervals):
        # When a parallel queue wins, the other CPU range can stop early.
        if start != cursor:
            _require(run["mode"] == "hybrid" and not skipped and 0 < cursor < start <= cursor + 128)
            skipped = True
        cursor = end
    for position, (device, start, count) in enumerate(ranges):
        # At most one already-dispatched batch can finish after the winner.
        if winner:
            _require(run["mode"] == "hybrid" and position == len(ranges) - 1
                     and ranges[position - 1][0] != device)
        for index in range(start, start + count):
            digest = _hash(index)
            if digest.startswith("0" * d):
                _require(device != "cpu" or index == start + count - 1)
                if winner is None:
                    winner = (str(index), digest)
                break
        else:
            if device == "cpu" and not winner:
                # CPU normally reserves 128, or retries a failed GPU range.
                size = 10 ** len(str(start)) - start
                _require(count == min(128, size) or (run["mode"] != "cpu" and count == min(4096, size)))
    _require(winner is not None and winner == (body.get("nonce"), body.get("hash")))
    attempts = str(sum(counts.values()))
    _require(body.get("attempts") == attempts)
    duration = body.get("elapsed_ms")
    _require(type(duration) in (float, int) and 0 <= duration <= TTL_MS and math.isfinite(duration))
    return {"nonce": winner[0], "hash": winner[1], "attempts": attempts,
            "cpu": counts["cpu"], "gpu": counts["gpu"], "elapsed_ms": round(duration, 2),
            "seal": seal, "ranges": ranges}


def record_run(session, action, body, now):
    d = body.get("difficulty")
    _require(type(d) is int and d in (2, 3))
    runs = session.setdefault("nonce_runs", {}).setdefault(str(d), [])
    if action == "start":
        _require(body.get("mode") in MODES and body.get("message") == NONCE_STUDY_MESSAGE
                 and body.get("startNonce") == "0")
        ticket = {"id": secrets.token_hex(24), "difficulty": d, "mode": body["mode"], "started": now}
        completed = [r for r in runs if "result" in r]
        pending = [r for r in runs if "result" not in r and now - r["started"] <= TTL_MS]
        runs[:] = completed[-4:] + pending[-3:] + [ticket]
        return {"ticket": ticket["id"]}
    ticket = next((r for r in runs if r["id"] == body.get("ticket")), None)
    if not ticket or not 0 <= now - ticket["started"] <= TTL_MS:
        raise RunError("실행 기록이 만료됐습니다. 해당 난이도를 다시 탐색하세요.")
    result = _validate(ticket, body)
    _require("result" not in ticket or ticket["result"] == result)
    ticket.setdefault("finished", now)
    ticket["result"] = result
    return {"verified": True}


def matching_runs(session, data):
    matches = {}
    for d in ("2", "3"):
        fields = data.get("d" + d, {})
        for run in reversed(session.get("nonce_runs", {}).get(d, [])):
            result = run.get("result")
            if result and all(fields.get(k) == result[k] for k in ("nonce", "hash", "attempts")):
                matches[d] = run
                break
    return matches


def latest_results(session):
    """Only export the three answer fields from the participant's last finished runs."""
    results = {}
    for d in ("2", "3"):
        completed = [r for r in session.get("nonce_runs", {}).get(d, []) if "result" in r]
        if completed:
            last = max(reversed(completed), key=lambda r: r["finished"])
            results[d] = {k: last["result"][k] for k in ("nonce", "hash", "attempts")}
    return results


def finalize_runs(session, data):
    # Drop abandoned starts and superseded trials at the phase boundary.
    runs = matching_runs(session, data)
    session["nonce_runs"] = {d: [run] for d, run in runs.items()}


def execution_summary(session, data):
    result = {}
    for d, run in matching_runs(session, data).items():
        result[d] = {k: run["result"][k] for k in ("cpu", "gpu", "elapsed_ms")}
        result[d]["mode"] = run["mode"]
    return result
