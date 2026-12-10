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
