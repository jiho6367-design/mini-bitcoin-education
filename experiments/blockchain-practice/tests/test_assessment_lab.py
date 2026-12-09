"""The assessment lab uses real basic operations and its own practice scope."""

import os
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app import COOKIE_NAME, create_app
from assessment import PARTICIPANT_COOKIE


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
        self.code = self.post("/assessment/api/admin/rounds", {"title": "격리 검사"}, client=admin)["round"]["code"]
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

    def test_prepare_is_phase_gated_idempotent_and_isolated_from_original(self):
        self.advance({"answers": ["", "", "", ""]})
        self.open_lab()
        self.assertEqual(self.post(
            "/assessment/lab/prepare", {"code": self.code}, status=409
        )["code"], "ASSESSMENT_PREPARED_UNAVAILABLE")
        self.post("/assessment/lab/prepare", {"code": self.code}, status=403,
                  origin="https://other.example")
        self.get(self.lab("/state", "prepared"), status=409)
        self.post(self.lab("/wallets"), {"name": "과제 1 기록"})
        self.advance({"outcome": "incomplete"})
        self.assertTrue(self.session["can_prepare"])

        prepared_url = self.open_lab("prepare")
        self.assertEqual(prepared_url, self.open_lab("prepare"))
        current = self.get(f"/assessment/api/session?code={self.code}")["session"]
        self.assertTrue(current["data"]["prepared"])
        self.assertEqual(current["revision"], self.session["revision"])
        prepared = self.get(self.lab("/state", "prepared"))
        original = self.get(self.lab("/state"))
        self.assertNotEqual(prepared["practice"]["id"], original["practice"]["id"])
        self.assertEqual([node["height"] for node in prepared["nodes"]], [2, 2, 2])
        self.assertEqual(len({node["tip_hash"] for node in prepared["nodes"]}), 1)
        self.assertEqual([node["height"] for node in original["nodes"]], [0, 0, 0])
        self.assertIn("과제 1 기록", [item["name"] for item in self.get(self.lab("/wallets"))])
        self.post(self.lab("/wallets"), {"name": "사후 변경"}, status=409)

        wallets = self.get(self.lab("/wallets", "prepared"))
        balances = {item["name"]: item["balance"] for item in wallets}
        self.assertEqual((balances["Alice"], balances["Bob"], balances["Node A 채굴자"]), (30, 70, 20))
        chain_a = self.get(self.lab("/nodes/A/chain", "prepared"))
        payment = chain_a["blocks"][2]["transactions"][1]
        self.assertEqual((payment["type"], payment["amount"]), ("transfer", 20))
        self.assertTrue(payment["signature"])

        result = self.post(self.lab("/nodes/B/tamper", "prepared"), {
            "block_index": 2, "tx_index": 1, "field": "amount", "value": 21, "mode": "simple",
        })
        self.assertFalse(result["valid"])
        self.assertFalse(result["results"][2]["checks"]["merkle"])
        self.assertFalse(result["results"][2]["checks"]["txs"])
        self.assertTrue(self.post(self.lab("/nodes/B/sync", "prepared"), {})["changed"])
        chain_b = self.get(self.lab("/nodes/B/chain", "prepared"))
        self.assertTrue(chain_b["valid"])
        self.assertEqual(chain_a["blocks"][2]["hash"], chain_b["blocks"][2]["hash"])

        self.advance({"outcome": "assisted"})
        self.get(self.lab("/state", "prepared"), status=409)


if __name__ == "__main__":
    unittest.main()
