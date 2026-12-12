"""Only the owner of a completed choice assessment can see its explanations."""

from copy import deepcopy
import unittest

from test_assessment import PREFIX, SECRET, build_app
from assessment import new_session, public_session
from assessment_questions import (QUESTION_ADVANCED, QUESTION_CURRENT, QUESTION_LEGACY,
                                  correct_choices, questions_for, review_for)


class AssessmentReviewTests(unittest.TestCase):
    def test_every_form_and_level_uses_the_grading_key(self):
        for level in (QUESTION_CURRENT, QUESTION_ADVANCED):
            for form, after in (("A", "B"), ("B", "A")):
                with self.subTest(level=level, form=form):
                    row = new_session("round", "participant", "none", form, level)
                    row.update(phase="submitted", submitted_at=42)
                    for stage, key in (("pre", form), ("post", after)):
                        row["records"][stage] = {"choices": list(correct_choices(key, level))}
                    before = deepcopy(row)
                    review = public_session(row)["review"]
                    self.assertEqual(before, row)
                    for stage, key in (("pre", form), ("post", after)):
                        items = review[stage]
                        self.assertEqual(len(items), 6)
                        for item, question, correct in zip(items, questions_for(key, level), correct_choices(key, level)):
                            self.assertEqual(item["question"], question["text"])
                            self.assertEqual(item["status"], "correct")
                            self.assertEqual(item["selected"], item["answer"])
                            self.assertEqual(item["answer"], question["choices"][int(correct) - 1]["text"])
                            self.assertTrue(item["explanation"])

    def test_unknown_option_is_identified_by_question_and_legacy_is_left_alone(self):
        items = review_for("A", QUESTION_CURRENT, ["1", "4", "3", "", "1"])
        self.assertEqual([item["status"] for item in items],
                         ["incorrect", "unknown", "unknown", "blank", "correct", "blank"])
        self.assertIsNone(items[-1]["selected"])
        row = new_session("round", "participant", "none", "A", QUESTION_LEGACY)
        row.update(phase="submitted", submitted_at=42)
        self.assertNotIn("review", public_session(row))
        del row["question_version"]
        self.assertNotIn("review", public_session(row))

    def test_no_answers_before_submission_and_no_written_responses_or_grades_in_review(self):
        app = build_app()
        self.addCleanup(app.extensions["assessment_store"].close)
        admin, participant, other = app.test_client(), app.test_client(), app.test_client()
        api = PREFIX + "/api"
        admin.post(api + "/admin/login", json={"password": SECRET})
        code = admin.post(api + "/admin/rounds", json={"title": "복습"}).get_json()["round"]["code"]
        url = api + "/session?code=" + code
        session = participant.post(api + "/join", json={
            "code": code, "nickname": "first", "experience": "none",
        }).get_json()["session"]
        for data in [{"choices": ["2"], "answers": ["", "", "private"]},
                     *[{"outcome": "incomplete"}] * 3, {"choices": ["1"]}]:
            self.assertNotIn("review", session)
            self.assertNotIn("explanation", str(session))
            self.assertNotIn("review", participant.get(url).get_json()["session"])
            session = participant.post(api + "/advance", json={
                "code": code, "phase": session["phase"], "revision": session["revision"], "data": data,
            }).get_json()["session"]
        self.assertEqual(session["phase"], "submitted")
        self.assertTrue(session["review"]["post"][0]["explanation"])
        self.assertNotIn("private", str(session))
        self.assertNotIn("records", session)
        self.assertNotIn("score", session)
        self.assertEqual(participant.get(url).get_json()["session"], session)
        self.assertIsNone(other.get(url).get_json()["session"])
