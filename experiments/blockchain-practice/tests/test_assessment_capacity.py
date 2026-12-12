"""The assessment limit counts lab ledgers, not responses or ordinary practice."""
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

with patch.dict(os.environ, TEAM_DATABASE_URL="", KAKAO_PRACTICE_DB=":memory:", TEAM_EDUCATION_DB=":memory:",
                TEAM_EDUCATION_RUNNER="0", ASSESSMENT_DATABASE=":memory:"):
    from app import create_app


class LabCapacityTests(unittest.TestCase):
    def test_only_new_ledgers_are_blocked_at_capacity(self):
        settings = {"TESTING": True, "ASSESSMENT_ADMIN_SECRET": "operator-test", "EDUCATION_ENABLED": False,
                    "TEAM_DATABASE_URL": "", "ASSESSMENT_DATABASE": ":memory:"}
        with patch.dict(os.environ, ASSESSMENT_MAX_LABS="1"):
            app = create_app(settings, database_path=":memory:")
        self.addCleanup(app.extensions["practice_store"].close)
        self.addCleanup(app.extensions["assessment_store"].close)
        self.addCleanup(app.extensions["assessment_lab_manager"].store.close)
        admin, first, second = (app.test_client() for _ in range(3))
        path = "/assessment/api/admin/lab-capacity"

        def post(client, endpoint, status=200, **body):
            response = client.post("/assessment/" + endpoint, json=body, headers={"Origin": "http://localhost"})
            self.assertEqual(response.status_code, status, response.get_json())
            return response.get_json()

        post(admin, "api/admin/login", password="operator-test")
        code = post(admin, "api/admin/rounds", title="보존 확인")["round"]["code"]
        self.assertEqual(admin.get(path).get_json(), {"ok": True, "used": 0, "limit": 1, "remaining": 1})
        for client, nickname in ((first, "기존 참여자"), (second, "추가 참여자")):
            session = post(client, "api/join", code=code, nickname=nickname, experience="none")["session"]
            post(client, "api/advance", code=code, phase="pre", revision=session["revision"], data={})
            self.assertEqual(client.get(path).status_code, 401)
        url = post(first, "lab/open", code=code)["url"]
        error = post(second, "lab/open", status=503, code=code)
        self.assertEqual(error["code"], "ASSESSMENT_LAB_CAPACITY")
        self.assertIn("운영자", error["error"])
        self.assertEqual(post(first, "lab/open", code=code)["url"], url)
        post(first, "lab/api/wallets?code=" + code, name="기존 지갑")
        self.assertEqual(second.get("/assessment/api/session?code=" + code).get_json()["session"]["phase"], "task1")
        response = admin.get(path)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.get_json(), {"ok": True, "used": 1, "limit": 1, "remaining": 0})
        app.extensions["assessment_lab_manager"].store.max_practices = 2
        self.assertNotEqual(post(second, "lab/open", code=code)["url"], url)
        self.assertEqual(admin.get(path).get_json()["used"], 2)
        post(admin, "api/admin/logout")
        self.assertEqual(admin.get(path).status_code, 401)
