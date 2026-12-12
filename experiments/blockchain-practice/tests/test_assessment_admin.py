"""Competing administrator tabs must never undo one another's work."""

import unittest

from test_assessment import PREFIX, SECRET, build_app


class AdminConcurrencyTests(unittest.TestCase):
    def setUp(self):
        self.app = build_app()
        self.addCleanup(self.app.extensions["assessment_store"].close)
        self.first, self.second = self.app.test_client(), self.app.test_client()
        for tab in (self.first, self.second):
            self.assertEqual(tab.post(PREFIX + "/api/admin/login", json={"password": SECRET}).status_code, 200)
        self.round = self.first.post(PREFIX + "/api/admin/rounds", json={"title": "공동 채점"}).get_json()["round"]
        self.path = PREFIX + "/api/admin/rounds/" + self.round["id"]

    def submit(self):
        learner = self.app.test_client()
        code = self.round["code"]
        session = learner.post(PREFIX + "/api/join", json={
            "code": code, "nickname": "두 탭", "experience": "none",
        }).get_json()["session"]
        for data in [{"answers": ["", "", "연결", "서명"]}, *[{"outcome": "incomplete"}] * 3, {}]:
            result = learner.post(PREFIX + "/api/advance", json={
                "code": code, "revision": session["revision"], "phase": session["phase"], "data": data,
            })
            self.assertEqual(result.status_code, 200)
            session = result.get_json()["session"]
        self.assertNotIn("score_revision", session)
        return PREFIX + "/api/admin/responses/" + session["id"] + "/scores"

    def test_dirty_second_tab_cannot_reset_or_replace_first_tabs_mark(self):
        scores = self.submit()
        row = self.second.get(self.path + "/responses").get_json()["responses"][0]
        self.assertEqual(row["score_revision"], 0)
        first = {"score_revision": 0, "pre": [None, None, 1, None, None, None], "post": [None] * 6}
        saved = self.first.post(scores, json=first).get_json()["response"]
        self.assertEqual(saved["score_revision"], 1)
        other = {"pre": [None, None, None, 1, None, None], "post": [None] * 6}
        for stale in (other, dict(other, score_revision=0), dict(other, score_revision=True)):
            result = self.second.post(scores, json=stale)
            self.assertEqual(result.status_code, 409)
            self.assertEqual(result.get_json()["code"], "STALE_SCORE")
            self.assertEqual(result.get_json()["response"], saved)
        self.assertEqual(self.first.get(self.path + "/responses").get_json()["responses"][0], saved)
        other["pre"][2] = 1
        merged = self.second.post(scores, json=dict(other, score_revision=1)).get_json()["response"]
        self.assertEqual(merged["score_revision"], 2)
        self.assertEqual(merged["reason_scores"]["pre"][2:4], [1, 1])

    def test_polls_and_old_tabs_cannot_reverse_round_action(self):
        close = {"open": False, "expected_open": True}
        self.assertFalse(self.first.patch(self.path, json=close).get_json()["round"]["open"])
        for stale in (close, {"open": True}, {"open": True, "expected_open": True}):
            result = self.second.patch(self.path, json=stale)
            self.assertEqual(result.status_code, 409)
            self.assertEqual(result.get_json()["code"], "STALE_ROUND")
            self.assertFalse(result.get_json()["round"]["open"])
        reopen = {"open": True, "expected_open": False}
        self.assertTrue(self.first.patch(self.path, json=reopen).get_json()["round"]["open"])
        self.assertEqual(self.second.patch(self.path, json=reopen).status_code, 409)
        self.assertTrue(self.second.get(self.path + "/responses").get_json()["round"]["open"])
