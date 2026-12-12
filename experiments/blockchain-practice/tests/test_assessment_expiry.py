"""Bounded operator test sessions must not consume capacity for real learners."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import create_app
from assessment import TEST_ROUND_TTL_MS


def check_lab_expiry(test, app, password):
    admin = app.test_client()
    manager = app.extensions["assessment_lab_manager"]
    manager.store.max_practices = 2

    def post(client, path, body):
        response = client.post("/assessment/" + path, json=body, headers={"Origin": "http://localhost"})
        test.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def enter(client, code):
        session = post(client, "api/join", {"code": code, "nickname": "실습", "experience": "none"})["session"]
        post(client, "api/advance", {"code": code, "phase": "pre", "revision": session["revision"], "data": {}})
        url = post(client, "lab/open", {"code": code})["url"]
        page = client.get(url)
        page.close()
        test.assertEqual(page.status_code, 200)
        return client.get("/assessment/lab/api/state?code=" + code).get_json()["practice"]["id"]

    with patch("assessment.now_ms", return_value=1000):
        post(admin, "api/admin/login", {"password": password})
        public = post(admin, "api/admin/rounds", {"title": "참여자"})["round"]["code"]
        real_id = enter(app.test_client(), public)
        temporary = post(admin, "api/admin/test-runs", {})["url"].split("/")[-1]
        test_id = enter(admin, temporary)
        test.assertIn(test_id, manager.practices)
        original = manager.store.read(real_id)
        test.assertIsNotNone(original)

    with patch("assessment.now_ms", return_value=1000 + TEST_ROUND_TTL_MS):
        new_id = enter(app.test_client(), public)
        test.assertIsNotNone(manager.store.read(new_id))
        test.assertIsNone(manager.store.read(test_id))
        test.assertNotIn(test_id, manager.practices)
        test.assertEqual(manager.store.read(real_id), original)
        store = app.extensions["assessment_store"]
        with store.transaction() as connection:
            test.assertIsNone(store.round_by_code(connection, temporary))
            test.assertEqual(len(store.sessions(connection, store.round_by_code(connection, public)["id"])), 2)


class LabExpiryTests(unittest.TestCase):
    def test_expired_labs_release_only_operator_slots(self):
        app = create_app({"TESTING": True, "ASSESSMENT_ADMIN_SECRET": "operator-test",
                          "EDUCATION_ENABLED": False}, database_path=":memory:")
        for name in ("assessment_store", "practice_store"):
            self.addCleanup(app.extensions[name].close)
        self.addCleanup(app.extensions["assessment_lab_manager"].store.close)
        check_lab_expiry(self, app, "operator-test")
