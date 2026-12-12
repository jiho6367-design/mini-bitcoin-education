"""The assessment lab uses real basic operations and its own practice scope."""

import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app import COOKIE_NAME, create_app
from assessment import PARTICIPANT_COOKIE
from assessment_lab import assessment_lab_evidence


class AssessmentLabTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.database = str(Path(self.folder.name) / "practices.sqlite3")
        self.survey_database = str(Path(self.folder.name) / "assessment.sqlite3")
        self.app = self.start_app()
        self.client = self.app.test_client()
        admin = self.app.test_client()
        self.post("/assessment/api/admin/login", {"password": "test-only-admin"}, client=admin)
        self.admin = admin
        self.round = self.post("/assessment/api/admin/rounds", {"title": "격리 검사"}, client=admin)["round"]
        self.code = self.round["code"]
        self.session = self.join(self.client)

    def start_app(self):
        app = create_app({
            "TESTING": True,
            "ASSESSMENT_DATABASE": self.survey_database,
            "ASSESSMENT_ADMIN_SECRET": "test-only-admin",
        }, database_path=self.database)
        self.addCleanup(app.extensions["practice_store"].close)
        self.addCleanup(app.extensions["assessment_lab_manager"].store.close)
        self.addCleanup(app.extensions["assessment_store"].close)
        return app

    def join(self, client):
        return self.post("/assessment/api/join", {
            "code": self.code, "nickname": "테스트 참가자", "experience": "none",
        }, client=client)["session"]

    def advance(self, data):
        self.session = self.post("/assessment/api/advance", {
            "code": self.code, "phase": self.session["phase"],
            "revision": self.session["revision"], "data": data,
        })["session"]

    def lab(self, path, variant="original"):
        return f"/assessment/lab/api{path}?code={self.code}&variant={variant}"

    def get(self, path, *, status=200, client=None):
        response = (client or self.client).get(path)
        self.assertEqual(response.status_code, status, response.get_json())
        return response.get_json()

    def post(self, path, body, *, status=200, client=None, origin="http://localhost"):
        response = (client or self.client).post(path, json=body, headers={"Origin": origin})
        self.assertEqual(response.status_code, status, response.get_json())
        return response.get_json()

    def open_lab(self, variant="open", **kwargs):
        return self.post(f"/assessment/lab/{variant}", {"code": self.code}, **kwargs)["url"]

    def mine(self):
        job = self.post(self.lab("/nodes/A/mine/start"), {})["job_id"]
        for _ in range(5):
            result = self.post(self.lab("/nodes/A/mine/step"), {"job_id": job, "batch": 5000})
            if result["found"]:
                self.assertTrue(result["accepted"])
                return
        self.fail("no candidate found")

    def test_confirmed_grants_distinct_learner_transfer_and_targeted_tamper_recovery(self):
        self.advance({"answers": []})
        self.open_lab()
        sender, receiver = [self.post(self.lab("/wallets"), {"name": name})["address"]
                            for name in ("Alice", "Bob")]
        payment = {"from": sender, "to": receiver, "amount": 20}
        self.assertEqual(self.post(self.lab("/tx/prepare"), payment, status=409)["code"],
                         "ASSESSMENT_FUNDING_REQUIRED")
        self.mine()
        for invalid in ({"to": sender}, {"node": "B"}, {"amount": 10}):
            self.assertEqual(self.post(self.lab("/tx/prepare"), {**payment, **invalid}, status=409)["code"],
                             "ASSESSMENT_TRANSFER_REQUIRED")
        draft = self.post(self.lab("/tx/prepare"), payment)["tx"]
        bad = {**draft, "receiver_address": sender}
        for step in ("sign", "submit"):
            self.assertEqual(self.post(self.lab("/tx/" + step), {"tx": bad}, status=409)["code"],
                             "ASSESSMENT_TRANSFER_REQUIRED")
        signed = self.post(self.lab("/tx/sign"), {"tx": draft})["tx"]
        self.post(self.lab("/tx/submit"), {"tx": signed})
        self.assertFalse(assessment_lab_evidence(self.app, self.session)["task1"])
        self.assertEqual(self.post(self.lab("/tx/prepare"), payment, status=409)["code"],
                         "ASSESSMENT_PAYMENT_PENDING")
        self.mine()
        self.assertTrue(assessment_lab_evidence(self.app, self.session)["task1"])
        self.assertEqual(self.post(self.lab("/tx/submit"), {"tx": signed}, status=409)["code"],
                         "ASSESSMENT_PAYMENT_CONFIRMED")
        change = {"block_index": 2, "tx_index": 1, "field": "amount", "value": 21}
        self.post(self.lab("/nodes/B/tamper"), change, status=409)
        self.advance({"outcome": "independent"})
        self.open_lab()
        for nid, invalid in (("A", {}), ("B", {"tx_index": 0}), ("B", {"block_index": 1}),
                             ("B", {"value": 20}), ("B", {"value": 0}), ("B", {"mode": "remine"}),
                             ("B", {"field": "receiver_address", "value": sender})):
            result = self.post(self.lab(f"/nodes/{nid}/tamper"), {**change, **invalid}, status=409)
            self.assertEqual(result["code"], "ASSESSMENT_TAMPER_TARGET")
        self.post(self.lab("/nodes/B/sync"), {})
        self.assertFalse(assessment_lab_evidence(self.app, self.session)["task2"])
        self.assertFalse(self.post(self.lab("/nodes/B/tamper"), change)["valid"])
        self.assertFalse(assessment_lab_evidence(self.app, self.session)["task2"])
        self.assertTrue(self.post(self.lab("/nodes/B/sync"), {})["changed"])
        self.assertTrue(assessment_lab_evidence(self.start_app(), self.session)["task2"])
        self.advance({"outcome": "assisted"})
        rows = self.get(f"/assessment/api/admin/rounds/{self.round['id']}/responses", client=self.admin)
        self.assertEqual(rows["responses"][0]["verified"], {"task1": True, "task2": True})

    def test_reported_completion_without_ledger_remains_distinct_from_evidence(self):
        self.advance({"answers": []})
        self.advance({"outcome": "independent", "confirmed": "직접 입력"})
        self.advance({"outcome": "independent", "failure": "직접 입력", "recovery": "직접 입력"})
        rows = self.get(f"/assessment/api/admin/rounds/{self.round['id']}/responses", client=self.admin)
        self.assertEqual(rows["responses"][0]["verified"], {"task1": False, "task2": False})

    def test_fresh_lab_does_not_replace_the_basic_cookie_or_read_another_owner(self):
        old_id = self.get("/api/state")["practice"]["id"]
        self.get(self.lab("/state"), status=409)
        self.advance({"answers": ["", "", "", ""]})
        self.get(self.lab("/state"), status=404)
        url = self.open_lab()
        self.assertEqual(parse_qs(urlsplit(url).query)["variant"], ["original"])
        page = self.client.get(url)
        self.addCleanup(page.close)
        self.assertEqual(page.status_code, 200)
        self.assertEqual(page.headers["Cache-Control"], "no-store")
        self.assertIsNone(page.headers.get("Set-Cookie"))
        self.assertEqual(self.client.get_cookie(COOKIE_NAME).value, old_id)

        state = self.get(self.lab("/state"))
        self.assertNotEqual(state["practice"]["id"], old_id)
        self.assertEqual([node["height"] for node in state["nodes"]], [0, 0, 0])
        self.post(self.lab("/wallets"), {"name": "평가 지갑"})
        self.assertEqual(self.open_lab(), url)
        self.assertEqual(self.get("/api/state")["practice"]["revision"], 0)
        self.assertIn("평가 지갑", [item["name"] for item in self.get(self.lab("/wallets"))])
        self.assertNotIn("평가 지갑", [item["name"] for item in self.get("/api/wallets")])

        new_client = self.start_app().test_client()
        token = self.client.get_cookie(PARTICIPANT_COOKIE, path="/assessment").value
        new_client.set_cookie(PARTICIPANT_COOKIE, token, path="/assessment")
        reopened = self.get(self.lab("/state"), client=new_client)
        self.assertEqual(reopened["practice"]["id"], state["practice"]["id"])
        self.assertEqual(reopened["practice"]["revision"], 1)
        self.assertIsNone(new_client.get_cookie(COOKIE_NAME))

        other = self.app.test_client()
        self.get(self.lab("/state"), client=other, status=403)
        other_session = self.join(other)
        self.post("/assessment/api/advance", {
            "code": self.code, "phase": "pre", "revision": other_session["revision"],
            "data": {"answers": ["", "", "", ""]},
        }, client=other)
        self.get(self.lab("/state"), client=other, status=404)
        self.open_lab(client=other)
        self.assertNotEqual(self.get(self.lab("/state"), client=other)["practice"]["id"], state["practice"]["id"])
        self.assertNotIn("평가 지갑", [item["name"] for item in self.get(self.lab("/wallets"), client=other)])
        self.post(self.lab("/reset"), {}, status=404)
        self.get(self.lab("/education/health"), status=404)

    def test_assessment_allows_only_two_learner_wallets_across_concurrent_requests(self):
        self.advance({"answers": ["", "", "", ""]})
        self.open_lab()
        self.post(self.lab("/wallets"), {"name": "보낼 지갑"})
        token = self.client.get_cookie(PARTICIPANT_COOKIE, path="/assessment").value

        def create_parallel(name):
            client = self.app.test_client()
            client.set_cookie(PARTICIPANT_COOKIE, token, path="/assessment")
            response = client.post(self.lab("/wallets"), json={"name": name},
                                   headers={"Origin": "http://localhost"})
            return response.status_code, response.get_json()

        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = dict(pool.map(create_parallel, ["받을 지갑 1", "받을 지갑 2"]))
        self.assertEqual(set(replies), {200, 409})
        self.assertEqual(replies[409]["code"], "ASSESSMENT_WALLET_LIMIT")
        learners = [w for w in self.get(self.lab("/wallets")) if not w["is_node_wallet"]]
        self.assertEqual(len(learners), 2)
        for name in ("자유 지갑 1", "자유 지갑 2", "자유 지갑 3"):
            self.post("/api/wallets", {"name": name})
        self.assertEqual(len([w for w in self.get("/api/wallets") if not w["is_node_wallet"]]), 3)

    def test_assessment_single_node_and_online_routes_leave_free_practice_available(self):
        self.advance({"answers": ["", "", "", ""]})
        self.open_lab()
        for path, body in [
            ("/mining/comparison/start", {}),
            ("/mining/comparison/step", {"comparison_id": "old", "batch": 1}),
            ("/mining/comparison/resume", {"comparison_id": "old"}),
        ]:
            result = self.post(self.lab(path), body, status=409)
            self.assertEqual(result["code"], "ASSESSMENT_SINGLE_MINING_ONLY")
        job = self.post(self.lab("/nodes/A/mine/start"), {})["job_id"]
        result = self.post(self.lab("/nodes/B/mine/start"), {}, status=409)
        self.assertEqual(result["code"], "ASSESSMENT_SINGLE_MINING_ONLY")
        manager = self.app.extensions["assessment_lab_manager"]
        practice = manager.find(self.get(self.lab("/state"))["practice"]["id"])
        old_job = manager.mutate(practice, practice.revision, lambda p: p.network.nodes["B"].start_mining())["job_id"]
        result = self.post(self.lab("/nodes/A/mine/step"), {"job_id": job, "batch": 1}, status=409)
        self.assertEqual(result["code"], "ASSESSMENT_SINGLE_MINING_ONLY")
        self.post(self.lab("/nodes/B/mine/stop"), {"job_id": old_job})
        self.post(self.lab("/nodes/A/mine/step"), {"job_id": job, "batch": 1})
        self.assertEqual(self.post(self.lab("/nodes/B/online"), {"online": False}, status=409)["code"],
                         "ASSESSMENT_KEEP_NODES_ONLINE")
        self.assertTrue(self.get(self.lab("/state"))["nodes"][1]["online"])

        comparison = self.post("/api/mining/comparison/start", {})["comparison"]
        self.assertEqual(comparison["status"], "running")
        self.post("/api/mining/comparison/stop", {"comparison_id": comparison["comparison_id"]})
        self.assertFalse(self.post("/api/nodes/B/online", {"online": False})["online"])
        self.assertTrue(self.post("/api/nodes/B/online", {"online": True})["online"])

    def test_legacy_assessment_state_allows_reconnecting_and_stopping_comparison(self):
        self.advance({"answers": ["", "", "", ""]})
        self.open_lab()
        state = self.get(self.lab("/state"))
        manager = self.app.extensions["assessment_lab_manager"]
        practice = manager.find(state["practice"]["id"])

        def legacy_state(p):
            for name in ("보낼 지갑", "받을 지갑", "기존의 세 번째 지갑"):
                p.network.create_wallet(name)
            old_compare = p.network.start_mining_comparison()
            p.network.nodes["B"].online = False
            return old_compare

        comparison = manager.mutate(practice, practice.revision, legacy_state)
        result = self.post(self.lab("/wallets"), {"name": "네 번째 지갑"}, status=409)
        self.assertEqual(result["code"], "ASSESSMENT_WALLET_LIMIT")
        node_job = comparison["job_ids"]["A"]
        result = self.post(self.lab("/nodes/A/mine/step"), {"job_id": node_job, "batch": 1}, status=409)
        self.assertEqual(result["code"], "ASSESSMENT_SINGLE_MINING_ONLY")

        self.advance({"outcome": "incomplete"})
        self.assertFalse(self.get("/assessment/lab/readiness?code=" + self.code)["ready"])
        self.assertTrue(self.post(self.lab("/nodes/B/online"), {"online": True})["online"])
        result = self.post(self.lab("/mining/comparison/stop"), {"comparison_id": comparison["comparison_id"]})
        self.assertEqual(result["comparison"]["status"], "stopped")
        self.assertFalse(self.get("/assessment/lab/readiness?code=" + self.code)["ready"])
        learners = [w for w in self.get(self.lab("/wallets")) if not w["is_node_wallet"]]
        self.assertEqual([w["name"] for w in learners], ["보낼 지갑", "받을 지갑", "기존의 세 번째 지갑"])

    def test_missing_confirmed_payment_requires_own_repair_instead_of_a_prepared_chain(self):
        self.advance({"answers": ["", "", "", ""]})
        self.post("/assessment/lab/repair", {"code": self.code}, status=409)
        self.open_lab()
        self.post(self.lab("/wallets"), {"name": "과제 1 지갑"})
        self.advance({"outcome": "independent", "confirmed": "직접 입력한 잔액은 증거가 아님"})
        self.assertFalse(self.get("/assessment/lab/readiness?code=" + self.code)["ready"])
        blocked = self.post("/assessment/lab/open", {"code": self.code}, status=409)
        self.assertEqual(blocked["code"], "ASSESSMENT_MINING_REQUIRED")
        self.post("/assessment/lab/prepare", {"code": self.code}, status=409)
        self.post("/assessment/lab/repair", {"code": self.code}, status=403, origin="https://other.example")
        self.post("/assessment/lab/repair", {"code": self.code}, status=403, client=self.app.test_client())
        url = self.open_lab("repair")
        query = parse_qs(urlsplit(url).query)
        self.assertEqual(query["guide"], ["task1"])
        self.assertEqual(query["variant"], ["original"])
        self.assertEqual(query["repair"], ["1"])
        page = self.client.get(url)
        self.addCleanup(page.close)
        self.assertEqual(page.status_code, 200)
        self.post(self.lab("/wallets"), {"name": "직접 보완 주소"}, status=409)
        self.post(self.lab("/wallets") + "&repair=1", {"name": "보완 지갑"})
        users = [wallet["name"] for wallet in self.get(self.lab("/wallets") + "&repair=1")]
        self.assertIn("과제 1 지갑", users)
        self.assertIn("보완 지갑", users)
        self.post(self.lab("/nodes/B/tamper") + "&repair=1", {}, status=409)
        self.advance({"outcome": "incomplete"})
        self.post("/assessment/lab/repair", {"code": self.code}, status=409)


if __name__ == "__main__":
    unittest.main()
