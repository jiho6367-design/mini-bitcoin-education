"""Round-trip evidence is independent of the self-report and valid proof."""
import hashlib
import unittest
from unittest.mock import patch

import test_assessment as base
from assessment_nonce import TTL_MS


def sha(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def transcript(ticket, difficulty, device="cpu"):
    proof = base.proof(difficulty)
    answer = int(proof["nonce"])
    ranges, signature = [], [ticket, str(difficulty)]
    cursor = 0
    while cursor <= answer:
        end = min(cursor + (128 if device == "cpu" else 4096), 10 ** len(str(cursor)))
        if device == "cpu":
            end = min(answer + 1, end)
        ranges.append([device, cursor, end - cursor])
        signature.append(f"{device},{cursor},{end - cursor}," + sha(base.NONCE_STUDY_MESSAGE + str(end - 1)))
        cursor = end
    return {**proof, "attempts": str(cursor), "ticket": ticket, "ranges": ranges,
            "seal": sha("|".join(signature)), "elapsed_ms": 35.75}


class ExecutionTests(unittest.TestCase):
    setUp = base.AssessmentContractTests.setUp
    request = base.AssessmentContractTests.request
    join = base.AssessmentContractTests.join
    payload = base.AssessmentContractTests.payload
    advance = base.AssessmentContractTests.advance
    reach_nonce = base.AssessmentContractTests.reach_nonce
    admin_responses = base.AssessmentContractTests.admin_responses

    def send(self, action, d, *, status=200, client=None, **data):
        return self.request(client or self.learner, "POST", "/api/nonce-runs/" + action,
                            {"code": self.round["code"], "participant": self.session["id"],
                             "difficulty": d, **data}, status=status)

    def start(self, d, mode="auto", **extra):
        return self.send("start", d, message=base.NONCE_STUDY_MESSAGE, startNonce="0", mode=mode, **extra)

    def test_independent_receipts_equal_gpu_counts_and_retry(self):
        self.session = self.reach_nonce()
        task = {"outcome": "independent"}
        for d in (2, 3):
            run = transcript(self.start(d)["ticket"], d, "gpu")
            self.assertEqual(run["attempts"], "5096")
            for _ in range(2):
                self.assertTrue(self.send("finish", d, **run)["verified"])
            self.send("finish", d, status=422, **{**run, "elapsed_ms": 1})
            task["d" + str(d)] = {key: run[key] for key in ("hash", "nonce", "attempts")}
        post = self.advance(self.session, task)
        self.start(2, status=409)
        self.advance(post, {})
        row = self.admin_responses()["responses"][0]
        for d in ("2", "3"):
            self.assertEqual(row["nonce_execution"][d]["gpu"], 5096)
            self.assertTrue(row["proof"][d])
        self.assertNotIn(run["ticket"], str(row))

    def test_no_receipt_for_reused_answer_or_manually_changed_attempts(self):
        self.session = self.reach_nonce()
        run = transcript(self.start(3, "cpu")["ticket"], 3)
        self.send("finish", 3, **run)
        self.send("finish", 2, status=422, **run)
        task = {"outcome": "assisted", "d2": base.proof(3), "d3": base.proof(3)}
        draft = self.request(self.learner, "PUT", "/api/draft", self.payload(self.session, task))["session"]
        self.assertEqual(set(draft["nonce_execution"]), {"3"})
        self.assertEqual(draft["nonce_results"], {"3": {k: run[k] for k in ("nonce", "hash", "attempts")}})
        self.assertNotIn(run["ticket"], str(draft))
        task["d3"]["attempts"] = "999"
        post = self.advance(draft, task)
        self.assertNotIn("nonce_results", post)
        self.advance(post, {})
        row = self.admin_responses()["responses"][0]
        self.assertTrue(all(row["proof"].values()))
        self.assertEqual(row["nonce_execution"], {})

    def test_owner_phase_expiry_bad_telemetry_and_stale_tickets(self):
        self.session = self.join()["session"]
        self.start(2, status=409)
        self.session = self.reach_nonce()
        self.start(2, client=self.app.test_client(), status=403)
        self.start(True, status=422)
        self.start(2, mode="unknown", status=422)
        run = transcript(self.start(2, "cpu")["ticket"], 2)
        self.send("finish", 2, status=403, client=self.app.test_client(), **run)
        for key, value in (("ranges", [["cpu", 0, 999999]]), ("ranges", []), ("seal", "x"),
                           ("attempts", "1"), ("nonce", "0"), ("hash", "0" * 64),
                           ("elapsed_ms", -1), ("ticket", self.start(2)["ticket"])):
            self.send("finish", 2, status=422, **{**run, key: value})
        with patch("assessment.now_ms", return_value=self.session["phase_started_at"] + TTL_MS + 60_000):
            self.send("finish", 2, status=422, **run)
        for _ in range(4):
            self.start(2)
        self.send("finish", 2, status=422, **run)
