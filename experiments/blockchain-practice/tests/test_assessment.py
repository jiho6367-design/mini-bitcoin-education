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
from assessment_questions import QUESTION_ADVANCED, QUESTION_CURRENT, QUESTION_LEGACY, grading_criteria, questions_for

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

    def join(self, client=None, *, status=200, experience="none"):
        return self.request(client or self.learner, "POST", "/api/join",
                            {"code": self.round["code"], "nickname": "별명", "experience": experience},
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
        session = self.advance(session, {"choices": ["2"]})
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
        second = self.join(another)["session"]
        self.assertEqual(second["pre_form"], "B")
        self.assertEqual(second["question_version"], QUESTION_CURRENT)
        self.assertEqual(second["questions"], questions_for("B", QUESTION_CURRENT))
        experienced = self.join(self.app.test_client(), experience="some")["session"]
        self.assertEqual(experienced["question_version"], QUESTION_ADVANCED)
        self.assertEqual(experienced["questions"], questions_for("A", QUESTION_ADVANCED))
        self.assertEqual(self.join(self.app.test_client(), experience="some")["session"]["pre_form"], "B")
        self.assertEqual(self.join(experience="some")["session"], first)
        self.assertEqual(first["pre_form"], "A")
        self.assertEqual(first["question_version"], QUESTION_CURRENT)
        self.assertEqual(first["questions"], questions_for("A", QUESTION_CURRENT))
        for question in first["questions"] + second["questions"]:
            self.assertLessEqual(set(question), {"id", "text", "choices", "reason"})
            self.assertEqual(question["choices"][-1]["text"], "잘 모르겠음")
        self.assertEqual([question["id"] for question in first["questions"] if question.get("reason")], ["q3", "q4"])
        self.assertNotIn("round_id", first)
        self.assertEqual(self.admin_responses()["round"]["id"], self.round["id"])

    def test_advanced_uses_its_own_keys_and_reason_rubric(self):
        session = self.join(experience="some")["session"]
        self.assertEqual([q["id"] for q in session["questions"] if q.get("reason")], ["q3", "q4"])
        session = self.advance(session, {"choices": ["1", "2", "1", "3", "2", "1"],
                                         "answers": ["", "", "이전 해시와 실제 해시가 다르다"]})
        for _ in range(3):
            session = self.advance(session, {"outcome": "incomplete"})
        self.assertEqual(session["questions"], questions_for("B", QUESTION_ADVANCED))
        done = self.advance(session, {"choices": ["2", "3", "2", "1", "3", "2"]})
        result = self.admin_responses()["responses"][0]
        self.assertEqual(result["rubric"], grading_criteria(QUESTION_ADVANCED))
        self.assertEqual(result["auto_scores"], {"pre": [2, 2, 1, 1, 2, 2], "post": [2, 2, 1, 1, 2, 2]})
        marks = {"pre": [None, None, 1, None, None, None], "post": [None] * 6}
        scored = self.request(self.admin, "POST", f"/api/admin/responses/{done['id']}/scores", marks)
        self.assertEqual(scored["response"]["score"]["pre"], [2, 2, 2, 1, 2, 2])

    def test_autosave_conflicts_and_idempotent_advance(self):
        first = self.join()["session"]
        old = self.payload(first, {"choices": ["2", "3"]})
        saved = self.request(self.learner, "PUT", "/api/draft", old)["session"]
        self.assertEqual(saved["data"]["choices"][:2], ["2", "3"])
        self.assertEqual(self.request(self.learner, "PUT", "/api/draft", old)["session"]["revision"], saved["revision"])
        lost = self.request(self.learner, "PUT", "/api/draft", self.payload(first, {"choices": ["1"]}), status=409)
        self.assertEqual(lost["code"], "STALE_REVISION")
        move = self.payload(saved, {"choices": ["3"]})
        next_session = self.request(self.learner, "POST", "/api/advance", move)["session"]
        self.assertEqual(next_session["phase"], "task1")
        repeated = self.request(self.learner, "POST", "/api/advance", move)["session"]
        self.assertEqual(repeated, next_session)
        move["data"]["choices"][0] = "1"
        self.assertEqual(self.request(self.learner, "POST", "/api/advance", move, status=409)["code"], "PHASE_CHANGED")
        self.assertNotIn("records", self.admin_responses()["responses"][0])

    def test_complete_submission_keeps_trusted_proof_and_usability(self):
        session = self.reach_nonce()
        task = {"outcome": "independent", "d2": proof(2), "d3": proof(3)}
        invalid = {**task, "d3": task["d2"]}
        rejected = self.advance(session, invalid, status=422)
        self.assertEqual(rejected["code"], "INVALID_PROOF")
        self.assertEqual(rejected["proof"], {"2": True, "3": False})
        post = self.advance(session, task)
        self.assertEqual(post["phase"], "post")
        self.assertEqual(post["questions"], questions_for("B", QUESTION_CURRENT))
        missing = {"answers": [""], "usability": {"basic": {"ratings": [4, 0, None]},
                                                  "nonce": {"ratings": [None, None, 5]}}}
        done = self.advance(post, missing)
        self.assertEqual(done["phase"], "submitted")
        self.assertEqual(self.advance(post, missing), done)
        self.assertGreaterEqual(done["submitted_at"], done["started_at"])
        summary = self.admin_responses()
        self.assertEqual(len(summary["rubric"]), 6)
        result = summary["responses"][0]
        self.assertEqual(result["questions"]["pre"], questions_for("A", QUESTION_CURRENT))
        self.assertEqual(result["questions"]["post"], questions_for("B", QUESTION_CURRENT))
        self.assertEqual(result["proof"], {"2": True, "3": True})
        self.assertTrue(result["records"]["task2"]["prepared"])
        self.assertTrue(result["prepared"])
        self.assertEqual(result["records"]["post"]["usability"]["basic"]["ratings"], [4, 0, None])
        self.assertFalse(any(value < 0 for value in result["durations"].values()))

    def test_intro_scoring_uses_correct_choices_and_only_grades_written_reasons(self):
        pre = self.join()["session"]
        invalid = self.advance(pre, {"choices": ["", "", "4"]}, status=400)
        self.assertEqual(invalid["code"], "INVALID_CHOICES")
        task1 = self.advance(pre, {
            "choices": ["2", "1", "2", "3", "4", ""],
            "answers": ["자동 채점 대상이 아닌 이유", "", "앞의 코드를 서로 비교했다"],
        })
        task2 = self.advance(task1, {"outcome": "independent"})
        nonce = self.advance(task2, {"outcome": "independent"})
        post = self.advance(nonce, {"outcome": "incomplete"})
        done = self.advance(post, {
            "choices": ["1", "2", "1", "2", "3", "1"],
            "answers": ["", "", "두 코드가 같다", "승인할 때의 받는 사람이 바뀌었다"],
        })
        self.assertNotIn("score", done)
        self.assertNotIn("auto_scores", done)
        result = self.admin_responses()["responses"][0]
        self.assertEqual(result["records"]["pre"]["choices"], ["2", "1", "2", "3", "4", ""])
        self.assertEqual(result["records"]["pre"]["answers"][0], "")
        self.assertEqual(result["auto_scores"], {"pre": [2, 0, 1, 1, 0, 0], "post": [2, 2, 1, 1, 2, 2]})
        self.assertEqual(result["reason_scores"]["pre"][2:4], [None, 0])
        self.assertEqual(result["reason_scores"]["post"][2:4], [None, None])
        self.assertEqual(result["score"], {"pre": [2, 0, None, 1, 0, 0], "post": [2, 2, None, None, 2, 2]})

        path = f"/api/admin/responses/{done['id']}/scores"
        marks = {"pre": [None, None, 0, None, None, None], "post": [None, None, 1, 1, None, None]}
        for index, invalid_score in ((0, 2), (2, True), (2, 2), (3, 1)):
            forged = {**marks, "pre": marks["pre"].copy()}
            forged["pre"][index] = invalid_score
            self.assertEqual(self.request(self.admin, "POST", path, forged, status=400)["code"], "INVALID_SCORE")
        self.assertEqual(self.admin_responses()["responses"][0]["score"], result["score"])

        scored = self.request(self.admin, "POST", path, marks)["response"]
        self.assertEqual(scored["auto_scores"], result["auto_scores"])
        self.assertEqual(scored["reason_scores"]["pre"][2:4], [0, 0])
        self.assertEqual(scored["reason_scores"]["post"][2:4], [1, 1])
        self.assertEqual(scored["score"]["pre"], [2, 0, 1, 1, 0, 0])
        self.assertEqual(scored["score"]["post"], [2] * 6)
        self.assertEqual(sum(scored["score"]["post"][:4]), 8)
        self.assertEqual(sum(scored["score"]["post"][4:]), 4)

    def test_legacy_session_without_a_version_keeps_questions_and_grades(self):
        joined = self.join()["session"]
        store = self.app.extensions["assessment_store"]
        with store.transaction(write=True) as connection:
            saved, _ = store.session_by_id(connection, joined["id"])
            saved.pop("question_version")
            saved["data"] = {"answers": ["저장된 예전 답안", "", "", "", "", ""]}
            store.save_session(connection, saved)
        legacy = self.request(self.learner, "GET", f"/api/session?code={self.round['code']}")["session"]
        self.assertEqual(legacy["question_version"], QUESTION_LEGACY)
        self.assertEqual(legacy["questions"], questions_for("A", QUESTION_LEGACY))
        self.assertEqual(legacy["data"]["answers"][0], "저장된 예전 답안")
        self.assertNotIn("choices", legacy["data"])

        task1 = self.advance(legacy, {})
        task2 = self.advance(task1, {"outcome": "independent"})
        nonce = self.advance(task2, {"outcome": "independent"})
        post = self.advance(nonce, {"outcome": "incomplete"})
        self.assertEqual(post["questions"], questions_for("B", QUESTION_LEGACY))
        done = self.advance(post, {"answers": ["예전 사후 답안"]})

        existing_marks = {"pre": [0, 1, 2, None, 0, 1], "post": [1, 1, 2, 2, 2, 2]}
        with store.transaction(write=True) as connection:
            saved, _ = store.session_by_id(connection, done["id"])
            saved["score"] = existing_marks
            store.save_session(connection, saved)
        self.assertEqual(self.admin_responses()["responses"][0]["score"], existing_marks)

        marks = {**existing_marks, "pre": [2, *existing_marks["pre"][1:]]}
        path = f"/api/admin/responses/{done['id']}/scores"
        result = self.request(self.admin, "POST", path, marks)["response"]
        self.assertEqual(result["rubric"], grading_criteria(QUESTION_LEGACY))
        self.assertEqual(result["score"], marks)
        self.assertNotIn("auto_scores", result)
        self.assertEqual(result["records"]["pre"]["answers"][0], "저장된 예전 답안")
        self.assertEqual(self.admin_responses()["responses"][0]["score"], marks)
        forged = {**marks, "pre": [True, *marks["pre"][1:]]}
        self.assertEqual(self.request(self.admin, "POST", path, forged, status=400)["code"], "INVALID_SCORE")

    def test_response_delete_and_restore_preserve_other_attempts_and_respect_rejoin(self):
        nonce = self.reach_nonce()
        post = self.advance(nonce, {"outcome": "incomplete"})
        done = self.advance(post, {})
        other_client = self.app.test_client()
        other = self.join(other_client)["session"]
        path = f"/api/admin/responses/{done['id']}"
        body = {"round_id": self.round["id"]}
        query = f"/api/session?code={self.round['code']}"
        self.assertEqual(self.request(
            self.learner, "POST", path + "/delete", body, status=401
        )["code"], "ADMIN_REQUIRED")
        self.assertEqual(self.request(
            self.admin, "POST", path + "/delete", {"round_id": "wrong-round"}, status=404
        )["code"], "RESPONSE_NOT_FOUND")
        self.assertEqual(self.request(
            self.admin, "POST", f"/api/admin/responses/{other['id']}/delete", body, status=409
        )["code"], "RESPONSE_INCOMPLETE")
        self.request(self.admin, "POST", path + "/delete", body)
        listing = self.admin_responses()
        self.assertEqual([row["id"] for row in listing["responses"]], [other["id"]])
        self.assertEqual([(row["id"], row["nickname"]) for row in listing["deleted"]], [(done["id"], done["nickname"])])
        self.assertIsNone(self.request(self.learner, "GET", query)["session"])
        self.assertEqual(self.request(other_client, "GET", query)["session"], other)

        self.request(self.admin, "POST", path + "/restore", body)
        self.assertEqual(self.request(self.learner, "GET", query)["session"], done)
        self.assertEqual(self.admin_responses()["deleted"], [])
        self.request(self.admin, "POST", path + "/delete", body)
        replacement = self.join()["session"]
        self.assertNotEqual(replacement["id"], done["id"])
        self.assertEqual(self.request(
            self.admin, "POST", path + "/restore", body, status=409
        )["code"], "RESPONSE_REJOINED")
        remaining = self.admin_responses()
        self.assertCountEqual([row["id"] for row in remaining["responses"]], [other["id"], replacement["id"]])
        self.assertEqual([row["id"] for row in remaining["deleted"]], [done["id"]])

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

    def test_admin_test_cleanup_never_removes_prefixed_public_round(self):
        store = self.app.extensions["assessment_store"]
        public_code, expired_test_code = "test-12345678901", "test-" + "a" * 32
        with store.transaction(write=True) as connection:
            store.add_round(connection, uuid4().hex, public_code, "실제 설문", 0)
            store.add_round(connection, uuid4().hex, expired_test_code, "지난 테스트", 0)
        self.request(self.learner, "POST", "/api/join",
                     {"code": public_code, "nickname": "기존 참가자", "experience": "none"})
        test_url = self.request(self.admin, "POST", "/api/admin/test-runs", {})["url"]
        self.assertEqual(self.learner.get(test_url).status_code, 401)
        with store.transaction() as connection:
            public_round = store.round_by_code(connection, public_code)
            self.assertIsNotNone(public_round)
            self.assertEqual(len(store.sessions(connection, public_round["id"])), 1)
            self.assertIsNone(store.round_by_code(connection, expired_test_code))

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
                body = {**self.payload(session, {"choices": ["2"]}), "code": round_["code"]}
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
                    session = client.post(PREFIX + "/api/join", json={
                        "code": created["code"], "nickname": "보존 확인", "experience": "none",
                    }).get_json()["session"]
                    for data in ({"choices": ["2", "3"]}, {"outcome": "incomplete"},
                                 {"outcome": "incomplete"}, {"outcome": "incomplete"}, {"choices": ["1", "2"]}):
                        saved = client.post(PREFIX + "/api/advance", json={
                            "code": created["code"], "phase": session["phase"],
                            "revision": session["revision"], "data": data,
                        })
                        self.assertEqual(saved.status_code, 200)
                        session = saved.get_json()["session"]
                    action = f"{PREFIX}/api/admin/responses/{session['id']}"
                    self.assertEqual(client.post(action + "/delete", json={"round_id": created["id"]}).status_code, 200)
                else:
                    listing = client.get(PREFIX + "/api/admin/rounds").get_json()
                    self.assertEqual(listing["rounds"], [created])
                    results = f"{PREFIX}/api/admin/rounds/{created['id']}/responses"
                    rows = client.get(results).get_json()
                    self.assertEqual(rows["responses"], [])
                    self.assertEqual([row["id"] for row in rows["deleted"]], [session["id"]])
                    self.assertEqual(client.post(action + "/restore", json={"round_id": created["id"]}).status_code, 200)
                    restored = client.get(results).get_json()["responses"][0]
                    self.assertEqual(restored["score"]["pre"], [2, 2, 0, 0, 0, 0])
                    self.assertEqual(restored["score"]["post"], [2, 2, 0, 0, 0, 0])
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
