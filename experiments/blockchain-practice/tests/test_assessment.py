"""Assessment contract, role boundaries and durable draft/proof behavior."""

import hashlib
from itertools import count
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from uuid import uuid4

from flask import Flask
from jinja2 import DictLoader

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from assessment import (NONCE_STUDY_MESSAGE, PARTICIPANT_COOKIE,
                        mark_assessment_prepared, register_assessment, require_assessment_participant)

PREFIX = "/assessment"
SECRET = "test-assessment-secret-" + "z" * 32


def build_app(backend=None, **config):
    app = Flask(__name__)
    app.config.from_mapping(TESTING=True, ASSESSMENT_ADMIN_SECRET=SECRET)
    app.config.update(config)
    app.jinja_loader = DictLoader({"assessment.html": "Invite: {{ invite_code }}",
                                   "assessment_admin.html": "Admin shell"})
    if backend is not None:
        app.extensions["postgres_backend"] = backend
    register_assessment(app)

    @app.post(PREFIX + "/test/mark-prepared")
    def mark_prepared():
        session = require_assessment_participant(app, {"task2"})
        return mark_assessment_prepared(app, session["id"])

    return app


def proof(difficulty):
    for nonce in count():
        digest = hashlib.sha256((NONCE_STUDY_MESSAGE + str(nonce)).encode()).hexdigest()
        if digest.startswith("0" * difficulty):
            return {"nonce": str(nonce), "hash": digest, "attempts": str(nonce + 1)}


class AssessmentContractTests(unittest.TestCase):
    def setUp(self):
        self.app = build_app()
        self.addCleanup(self.app.extensions["assessment_store"].close)
        self.admin = self.app.test_client()
        self.learner = self.app.test_client()
        self.request(self.admin, "POST", "/api/admin/login", {"password": SECRET})
        self.round = self.request(self.admin, "POST", "/api/admin/rounds", {"title": "입문 실습"})["round"]

    def request(self, client, method, path, data=None, *, status=200, headers=None):
        response = client.open(PREFIX + path, method=method, json=data, headers=headers)
        self.assertEqual(response.status_code, status, response.get_data(as_text=True))
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        return response.get_json()

    def join(self, client=None, *, status=200):
        return self.request(client or self.learner, "POST", "/api/join",
                            {"code": self.round["code"], "nickname": "별명", "experience": "none"},
                            status=status)

    def payload(self, session, data):
        return {"code": self.round["code"], "phase": session["phase"], "revision": session["revision"], "data": data}

    def advance(self, session, data, *, status=200):
        result = self.request(self.learner, "POST", "/api/advance", self.payload(session, data), status=status)
        return result["session"] if status == 200 else result

    def admin_responses(self):
        return self.request(self.admin, "GET", f"/api/admin/rounds/{self.round['id']}/responses")

    def reach_nonce(self):
        session = self.join()["session"]
        session = self.advance(session, {"answers": ["서명과 검증"]})
        session = self.advance(session, {"outcome": "incomplete"})
        self.assertTrue(session["can_prepare"])
        # A submitted client flag cannot impersonate the separate prepared lab action.
        changed = self.request(self.learner, "PUT", "/api/draft", self.payload(session, {"prepared": True}))
        self.assertFalse(changed["session"]["data"]["prepared"])
        marked = self.learner.post(f"{PREFIX}/test/mark-prepared?code={self.round['code']}")
        self.assertEqual(marked.status_code, 200)
        self.assertTrue(marked.get_json()["data"]["prepared"])
        self.assertEqual(marked.get_json()["revision"], session["revision"])
        return self.advance(session, {"outcome": "assisted", "failure": "서명 실패", "prepared": False})

    def test_join_sets_private_cookie_isolates_owners_and_balances_forms(self):
        page = self.learner.get(f"{PREFIX}/join/{self.round['code']}", base_url="https://localhost")
        self.assertEqual(page.status_code, 200)
        header = page.headers["Set-Cookie"]
        for value in (PARTICIPANT_COOKIE, "HttpOnly", "Secure", "Path=/assessment", "SameSite=Lax"):
            self.assertIn(value, header)
        first = self.join()["session"]
        another = self.app.test_client()
        query = f"/api/session?code={self.round['code']}"
        self.assertIsNone(self.request(another, "GET", query)["session"])
        self.assertEqual(self.join(another)["session"]["pre_form"], "B")
        self.assertEqual(self.join()["session"]["id"], first["id"])
        self.assertEqual(first["pre_form"], "A")
        self.assertEqual([item["id"] for item in first["questions"]], [f"q{i}" for i in range(1, 7)])
        self.assertNotIn("round_id", first)
        self.assertEqual(self.admin_responses()["round"]["id"], self.round["id"])

    def test_autosave_conflicts_and_idempotent_advance(self):
        first = self.join()["session"]
        old = self.payload(first, {"answers": ["first", "saved second"]})
        saved = self.request(self.learner, "PUT", "/api/draft", old)["session"]
        self.assertEqual(saved["data"]["answers"][:2], ["first", "saved second"])
        self.assertEqual(self.request(self.learner, "PUT", "/api/draft", old)["session"]["revision"], saved["revision"])
        lost = self.request(self.learner, "PUT", "/api/draft", self.payload(first, {"answers": ["stale"]}), status=409)
        self.assertEqual(lost["code"], "STALE_REVISION")
        move = self.payload(saved, {"answers": ["final"]})
        next_session = self.request(self.learner, "POST", "/api/advance", move)["session"]
        self.assertEqual(next_session["phase"], "task1")
        repeated = self.request(self.learner, "POST", "/api/advance", move)["session"]
        self.assertEqual(repeated, next_session)
        move["data"]["answers"][0] = "different"
        self.assertEqual(self.request(self.learner, "POST", "/api/advance", move, status=409)["code"], "PHASE_CHANGED")
        self.assertNotIn("records", self.admin_responses()["responses"][0])

    def test_complete_submission_keeps_trusted_proof_and_allows_manual_scores(self):
        session = self.reach_nonce()
        task = {"outcome": "independent", "d2": proof(2), "d3": proof(3)}
        invalid = {**task, "d3": task["d2"]}
        rejected = self.advance(session, invalid, status=422)
        self.assertEqual(rejected["code"], "INVALID_PROOF")
        self.assertEqual(rejected["proof"], {"2": True, "3": False})
        post = self.advance(session, task)
        self.assertEqual(post["phase"], "post")
        self.assertIn("Bob", post["questions"][0]["text"])
        missing = {"answers": [""], "usability": {"basic": {"ratings": [4, 0, None]},
                                                  "nonce": {"ratings": [None, None, 5]}}}
        done = self.advance(post, missing)
        self.assertEqual(done["phase"], "submitted")
        self.assertEqual(self.advance(post, missing), done)
        self.assertGreaterEqual(done["submitted_at"], done["started_at"])
        summary = self.admin_responses()
        self.assertEqual(len(summary["rubric"]), 6)
        result = summary["responses"][0]
        self.assertIn("Alice", result["questions"]["pre"][0]["text"])
        self.assertIn("Bob", result["questions"]["post"][0]["text"])
        self.assertEqual(result["proof"], {"2": True, "3": True})
        self.assertTrue(result["records"]["task2"]["prepared"])
        self.assertTrue(result["prepared"])
        self.assertEqual(result["records"]["post"]["usability"]["basic"]["ratings"], [4, 0, None])
        self.assertFalse(any(value < 0 for value in result["durations"].values()))
        scores = {"pre": [0, 1, 2, None, 0, 1], "post": [1, 1, 2, 2, 2, 2]}
        saved = self.request(self.admin, "POST", f"/api/admin/responses/{done['id']}/scores", scores)
        self.assertEqual(saved["response"]["score"], scores)
        scores["pre"][0] = True
        self.assertEqual(self.request(self.admin, "POST", f"/api/admin/responses/{done['id']}/scores", scores,
                                      status=400)["code"], "INVALID_SCORE")

    def test_incomplete_proof_can_advance_but_fake_completion_cannot(self):
        nonce = self.reach_nonce()
        with_leading_zeros = proof(2)
        with_leading_zeros["nonce"] = "0" + with_leading_zeros["nonce"]
        bad = {"outcome": "assisted", "d2": with_leading_zeros,
               "d3": {"nonce": str(2 ** 64), "hash": "0" * 64}}
        self.assertEqual(self.advance(nonce, bad, status=422)["proof"], {"2": False, "3": False})
        post = self.advance(nonce, {**bad, "outcome": "incomplete"})
        invalid = {"answers": [], "usability": {"nonce": {"ratings": [0, 1, 3]}}}
        self.assertEqual(self.advance(post, invalid, status=400)["code"], "INVALID_RATINGS")
        self.advance(post, {})
        self.assertEqual(self.admin_responses()["responses"][0]["proof"], {"2": False, "3": False})

    def test_closed_round_blocks_join_and_changes_and_admin_sessions_are_private(self):
        session = self.join()["session"]
        path = f"/api/admin/rounds/{self.round['id']}"
        self.assertEqual(self.request(self.learner, "PATCH", path, {"open": False}, status=401)["code"], "ADMIN_REQUIRED")
        self.assertEqual(self.request(self.admin, "PATCH", path, {"open": False}, status=403,
                                      headers={"Origin": "https://another.invalid"})["code"], "ORIGIN_REJECTED")
        self.assertFalse(self.request(self.admin, "PATCH", path, {"open": False})["round"]["open"])
        self.assertEqual(self.join(self.app.test_client(), status=409)["code"], "ROUND_CLOSED")
        self.assertEqual(self.advance(session, {}, status=409)["code"], "ROUND_CLOSED")
        self.assertEqual(self.request(self.learner, "GET", f"/api/session?code={self.round['code']}")["session"], session)
        self.request(self.admin, "POST", "/api/admin/logout", {})
        self.assertEqual(self.request(self.admin, "GET", "/api/admin/rounds", status=401)["code"], "ADMIN_REQUIRED")

    def test_sqlite_draft_survives_new_app(self):
        with TemporaryDirectory() as folder:
            path = str(Path(folder) / "survey.sqlite3")
            app = build_app(ASSESSMENT_DATABASE=path)
            try:
                client = app.test_client()
                self.request(client, "POST", "/api/admin/login", {"password": SECRET})
                round_ = self.request(client, "POST", "/api/admin/rounds", {"title": "저장"})["round"]
                session = self.request(client, "POST", "/api/join",
                                       {"code": round_["code"], "nickname": "이어쓰기", "experience": "some"})["session"]
                owner = client.get_cookie(PARTICIPANT_COOKIE, path=PREFIX).value
                body = {**self.payload(session, {"answers": ["저장된 답변"]}), "code": round_["code"]}
                saved = self.request(client, "PUT", "/api/draft", body)["session"]
            finally:
                app.extensions["assessment_store"].close()
            restarted = build_app(ASSESSMENT_DATABASE=path)
            try:
                restored = restarted.test_client()
                restored.set_cookie(PARTICIPANT_COOKIE, owner, path=PREFIX)
                self.assertEqual(self.request(restored, "GET", f"/api/session?code={round_['code']}")["session"], saved)
            finally:
                restarted.extensions["assessment_store"].close()

    def test_default_sqlite_path_is_separate_and_lazy_beside_basic_storage(self):
        with TemporaryDirectory() as folder, patch.dict(os.environ, {"ASSESSMENT_DATABASE": "", "TEAM_EDUCATION_DB": ""}):
            basic = Path(folder, "basic.sqlite3")
            separate = Path(folder, "assessment.sqlite3")
            app = build_app(TESTING=False, DATABASE=str(basic))
            try:
                self.assertFalse(separate.exists())
                client = app.test_client()
                self.request(client, "POST", "/api/admin/login", {"password": SECRET})
                self.request(client, "POST", "/api/admin/rounds", {"title": "별도 DB"})
                self.assertTrue(separate.is_file())
                self.assertFalse(basic.exists())
            finally:
                app.extensions["assessment_store"].close()
            with self.assertRaises(ValueError):
                build_app(DATABASE=str(basic), ASSESSMENT_DATABASE=str(basic))
            with self.assertRaises(ValueError):
                build_app(DATABASE=str(basic), ASSESSMENT_DATABASE=str(basic.with_name("education.sqlite3")))
            other = basic.with_name("configured-education.sqlite3")
            with patch.dict(os.environ, {"TEAM_EDUCATION_DB": str(other)}), self.assertRaises(ValueError):
                build_app(DATABASE=str(basic), ASSESSMENT_DATABASE=str(other))

    def test_facilitator_secret_prefers_dedicated_setting_then_teacher_setting(self):
        with patch.dict(os.environ, {"ASSESSMENT_ADMIN_SECRET": ""}):
            teacher = SECRET + "-teacher"
            for dedicated in (SECRET, ""):
                app = build_app(ASSESSMENT_ADMIN_SECRET=dedicated, TEAM_TEACHER_SECRET=teacher)
                self.addCleanup(app.extensions["assessment_store"].close)
                client = app.test_client()
                expected, rejected = (dedicated, teacher) if dedicated else (teacher, SECRET)
                wrong = self.request(client, "POST", "/api/admin/login", {"password": rejected}, status=401)
                self.assertEqual(wrong["code"], "INVALID_PASSWORD")
                self.assertNotIn(teacher, str(wrong))
                self.request(client, "POST", "/api/admin/login", {"password": expected})


@unittest.skipUnless(os.environ.get("TEST_POSTGRES_URL"), "TEST_POSTGRES_URL is not configured")
class AssessmentPostgresTests(unittest.TestCase):
    def test_survey_persists_and_previous_writer_is_fenced(self):
        import psycopg
        from psycopg import sql
        from postgres_backend import PostgresBackend

        url = os.environ["TEST_POSTGRES_URL"]
        prefix = "test_assessment_" + uuid4().hex[:12]
        backends = []
        try:
            for _ in range(2):
                backend = PostgresBackend(url, prefix, defer_claim=True)
                backends.append(backend)
                app = build_app(backend)
                backend.activate()
                client = app.test_client()
                self.assertEqual(client.post(PREFIX + "/api/admin/login", json={"password": SECRET}).status_code, 200)
                if len(backends) == 1:
                    previous = client
                    created = client.post(PREFIX + "/api/admin/rounds", json={"title": "평가"}).get_json()["round"]
                else:
                    listing = client.get(PREFIX + "/api/admin/rounds").get_json()
                    self.assertEqual(listing["rounds"], [created])
                    stale = previous.post(PREFIX + "/api/admin/rounds", json={"title": "이전 쓰기"})
                    self.assertEqual(stale.status_code, 503)
                    self.assertEqual(stale.get_json()["code"], "ASSESSMENT_STORAGE_ERROR")
        finally:
            for backend in backends:
                backend.close()
            with psycopg.connect(url, autocommit=True) as admin:
                for kind in ("survey", "education", "basic", "control"):
                    admin.execute(sql.SQL("DROP SCHEMA IF EXISTS {} CASCADE").format(sql.Identifier(f"{prefix}_{kind}")))


if __name__ == "__main__":
    unittest.main()
