"""Participant and facilitator endpoints for the learning assessment."""

import hashlib
import hmac
import os
from pathlib import Path
import re
import secrets
import time

from flask import Blueprint, current_app, jsonify, make_response, render_template, request
from itsdangerous import BadSignature, URLSafeTimedSerializer

from assessment_questions import (QUESTION_ADVANCED, QUESTION_COUNT, QUESTION_CURRENT, QUESTION_LEGACY, REASON_INDICES,
                                  correct_choices, grading_criteria, questions_for, review_for)
from assessment_store import AssessmentStore, AssessmentStoreError
from assessment_nonce import (NONCE_STUDY_MESSAGE, RunError, execution_summary,
                              finalize_runs, latest_results, record_run)

PHASES = ("pre", "task1", "task2", "nonce", "post", "submitted")
OUTCOMES = ("independent", "assisted", "incomplete")
EXPERIENCE = ("none", "some")
NONCE_MAX = 2 ** 64 - 1
TEST_PREFIX = "test-"
TEST_CODE_LENGTH = len(TEST_PREFIX) + 32
TEST_ROUND_TTL_MS = 8 * 60 * 60 * 1000
PARTICIPANT_COOKIE = "mb_assessment_owner"
ADMIN_COOKIE = "mb_assessment_admin"
ADMIN_MAX_AGE = 8 * 60 * 60
PARTICIPANT_MAX_AGE = 90 * 24 * 60 * 60
TOKEN = re.compile(r"[a-zA-Z0-9_-]{40,64}\Z", re.ASCII)
CODE = re.compile(r"[a-zA-Z0-9_-]{8,64}\Z", re.ASCII)
NONCE = re.compile(r"(?:0|[1-9][0-9]{0,19})\Z", re.ASCII)
DIGEST = re.compile(r"[0-9a-f]{64}\Z", re.ASCII)


class AssessmentError(RuntimeError):
    def __init__(self, code, message, status=400, **details):
        super().__init__(message)
        self.code, self.status, self.details = code, status, details


def now_ms():
    return time.time_ns() // 1_000_000


def configured_secret(app):
    return (app.config.get("ASSESSMENT_ADMIN_SECRET") or os.environ.get("ASSESSMENT_ADMIN_SECRET")
            or app.config.get("TEAM_TEACHER_SECRET") or os.environ.get("TEAM_TEACHER_SECRET") or "")


def verified_owner():
    token = request.cookies.get(PARTICIPANT_COOKIE, "")
    return hashlib.sha256(token.encode()).hexdigest() if TOKEN.fullmatch(token) else None


def cookie(response, name, token, max_age):
    response.set_cookie(name, token, max_age=max_age, httponly=True, secure=request.is_secure,
                        samesite="Lax", path="/assessment")
    return response


def admin_signer(app):
    secret = configured_secret(app)
    if not secret:
        raise AssessmentError("ASSESSMENT_ADMIN_DISABLED", "진행자 접근 코드가 설정되지 않았습니다.", 503)
    return URLSafeTimedSerializer(secret, salt="mini-bitcoin-assessment-admin-v1")


def require_admin(app):
    signer = admin_signer(app)
    token = request.cookies.get(ADMIN_COOKIE)
    if token:
        try:
            if signer.loads(token, max_age=ADMIN_MAX_AGE).get("role") == "assessment-admin":
                return
        except BadSignature:
            pass
    raise AssessmentError("ADMIN_REQUIRED", "진행자 로그인이 필요합니다.", 401)


def json_body():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        raise AssessmentError("INVALID_BODY", "JSON 응답 형식을 확인해 주세요.")
    return body


def text(value, limit, *, required=False):
    if not isinstance(value, str) or len(value) > limit or "\x00" in value:
        raise AssessmentError("INVALID_TEXT", f"{limit}자 이내의 문장을 입력해 주세요.")
    try:
        value.encode("utf-8")
    except UnicodeError:
        raise AssessmentError("INVALID_TEXT", "입력 문자 형식을 확인해 주세요.") from None
    if required:
        value = value.strip()
        if not value:
            raise AssessmentError("INVALID_TEXT", "빈 값은 사용할 수 없습니다.")
    return value


def obj(value):
    if not isinstance(value, dict):
        raise AssessmentError("INVALID_DATA", "설문 응답 형식을 확인해 주세요.")
    return value


def rubric_scores(values, version):
    if (not isinstance(values, list) or len(values) != QUESTION_COUNT
            or any(value is not None and (type(value) is not int or not 0 <= value <= 2) for value in values)):
        raise AssessmentError("INVALID_SCORE", "문항별 점수에 0~2점 또는 미채점을 입력해 주세요.")
    if version != QUESTION_LEGACY and any(
            value is not None and (index not in REASON_INDICES or value > 1) for index, value in enumerate(values)):
        raise AssessmentError("INVALID_SCORE", "3번과 4번의 이유만 0~1점으로 채점할 수 있습니다.")
    return values


def answer_values(values, previous):
    if not isinstance(values, list) or len(values) > QUESTION_COUNT:
        raise AssessmentError("INVALID_ANSWERS", "응답은 문항 순서대로 입력해 주세요.")
    return [text(value, 1500) for value in values] + previous[len(values):]


def usability_values(values, previous):
    values = obj(values)
    result = {}
    for section in ("basic", "nonce"):
        prior = previous.get(section, {})
        supplied = obj(values.get(section, {}))
        default = prior.get("ratings", [None, None, None])
        ratings = supplied.get("ratings", default)
        if not isinstance(ratings, list) or len(ratings) > 3:
            raise AssessmentError("INVALID_RATINGS", "사용성 점수는 세 문항에 맞춰 입력해 주세요.")
        for index, grade in enumerate(ratings):
            if grade is not None and (type(grade) is not int or not (0 if index == 1 else 1) <= grade <= 5):
                raise AssessmentError("INVALID_RATINGS", "사용성 점수는 1~5점이고, 두 번째 문항만 보지 않음을 선택할 수 있습니다.")
        result[section] = {"ratings": ratings + default[len(ratings):],
                           "stuck": text(supplied.get("stuck", prior.get("stuck", "")), 1500),
                           "help": text(supplied.get("help", prior.get("help", "")), 1500)}
    return result


def clean_data(phase, values, previous=None, *, prepared=False, questions=None):
    values = obj(values)
    previous = previous or {}
    if phase in ("pre", "post"):
        saved = {"answers": answer_values(values.get("answers", []), previous.get("answers", [""] * QUESTION_COUNT))}
        if questions is not None:
            choices = values.get("choices", [])
            if not isinstance(choices, list) or len(choices) > QUESTION_COUNT:
                raise AssessmentError("INVALID_CHOICES", "문항에 있는 선택지를 골라 주세요.")
            for value, question in zip(choices, questions):
                if value != "" and all(value != item["id"] for item in question["choices"]):
                    raise AssessmentError("INVALID_CHOICES", "문항에 있는 선택지를 골라 주세요.")
            saved["choices"] = choices + previous.get("choices", [""] * QUESTION_COUNT)[len(choices):]
            for index, question in enumerate(questions):
                if not question.get("reason"):
                    saved["answers"][index] = ""
        if phase == "post":
            saved["usability"] = usability_values(values.get("usability", {}), previous.get("usability", {}))
        return saved

    outcome = values.get("outcome", previous.get("outcome", ""))
    if outcome != "" and outcome not in OUTCOMES:
        raise AssessmentError("INVALID_OUTCOME", "독립 완료, 도움 후 완료, 미완료 중 하나를 선택해 주세요.")
    saved = {"outcome": outcome, "help": text(values.get("help", previous.get("help", "")), 1500)}
    if phase == "nonce":
        for slot in ("d2", "d3"):
            proof = obj(values.get(slot, {}))
            prior = previous.get(slot, {})
            saved[slot] = {field: text(proof.get(field, prior.get(field, "")), limit)
                           for field, limit in (("nonce", 64), ("hash", 128), ("attempts", 64))}
    else:
        fields = ("pending", "confirmed") if phase == "task1" else ("failure", "recovery", "failure_reason")
        saved.update({field: text(values.get(field, previous.get(field, "")), 1500) for field in fields})
        if phase == "task2":
            saved["prepared"] = prepared
    return saved


def check_nonce_proof(data, difficulty):
    nonce, claimed = data.get("nonce", ""), data.get("hash", "")
    if not NONCE.fullmatch(nonce) or int(nonce) > NONCE_MAX or not DIGEST.fullmatch(claimed):
        return False
    computed = hashlib.sha256((NONCE_STUDY_MESSAGE + nonce).encode("ascii")).hexdigest()
    return hmac.compare_digest(claimed, computed) and computed.startswith("0" * difficulty)


def nonce_checks(data):
    return {str(d): check_nonce_proof(data.get(f"d{d}", {}), d) for d in (2, 3)}


def public_round(row):
    return {"id": row["id"], "title": row["title"], "code": row["code"],
            "open": bool(row["is_open"]), "created_at": row["created_at"]}


def is_test_code(code):
    return isinstance(code, str) and len(code) == TEST_CODE_LENGTH and code.startswith(TEST_PREFIX)


def is_test_round(row):
    return row is not None and is_test_code(row["code"])


def prune_expired_tests(app):
    """Expire operator test data together, without touching any ordinary round."""
    store = app.extensions["assessment_store"]
    manager = app.extensions.get("assessment_lab_manager")
    keys = []
    with store.transaction(write=True) as connection:
        expired = store.prune_test_rounds(TEST_PREFIX, TEST_CODE_LENGTH, now_ms() - TEST_ROUND_TTL_MS, connection)
        if manager and expired:
            from assessment_lab import _practice_id
            keys = [_practice_id(pid, variant) for pid in expired for variant in ("original", "prepared")]
            manager.store.remove_expired_test_labs(keys)
    # Do not take the manager lock while holding the shared PostgreSQL connection.
    if keys:
        with manager.lock:
            for key in keys:
                manager.practices.pop(key, None)


def active_round(store, connection, code):
    if is_test_code(code):
        require_admin(current_app)
    row = store.round_by_code(connection, code) if isinstance(code, str) and CODE.fullmatch(code) else None
    if row is None:
        raise AssessmentError("ROUND_NOT_FOUND", "평가 회차를 찾을 수 없습니다. 초대 링크를 확인해 주세요.", 404)
    if is_test_round(row) and now_ms() - row["created_at"] >= TEST_ROUND_TTL_MS:
        raise AssessmentError("ROUND_CLOSED", "테스트 시간이 지났습니다. 운영 화면에서 새 테스트를 시작하세요.", 409)
    return row


def require_open(round_row):
    if not round_row["is_open"]:
        raise AssessmentError("ROUND_CLOSED", "현재 평가 회차가 마감되었습니다.", 409)


def public_session(session):
    if session is None:
        return None
    visible = {field: session[field] for field in ("id", "nickname", "experience", "pre_form", "phase",
                                                   "revision", "started_at", "phase_started_at", "data")}
    phase = session["phase"]
    visible["question_version"] = question_version(session)
    if phase in ("pre", "post"):
        visible["questions"] = questions_for(session_form(session, phase), visible["question_version"])
    if phase == "nonce":
        visible["proof"] = nonce_checks(session["data"])
        visible["nonce_execution"] = execution_summary(session, session["data"])
        visible["nonce_results"] = latest_results(session)
    if phase == "task2":
        visible["can_prepare"] = (not session["prepared"]
                                  and session["records"].get("task1", {}).get("outcome") == "incomplete")
    if phase == "submitted":
        visible["submitted_at"] = session["submitted_at"]
        if visible["question_version"] in (QUESTION_CURRENT, QUESTION_ADVANCED):
            visible["review"] = {
                stage: review_for(session_form(session, stage), visible["question_version"],
                                  session["records"].get(stage, {}).get("choices", []))
                for stage in ("pre", "post")
            }
    return visible


def session_form(session, phase):
    before = session["pre_form"]
    return before if phase == "pre" else ("A" if before == "B" else "B")


def question_version(session):
    return session.get("question_version", QUESTION_LEGACY)


def choice_questions(session, phase):
    version = question_version(session)
    if version != QUESTION_LEGACY and phase in ("pre", "post"):
        return questions_for(session_form(session, phase), version)
    return None


def new_session(round_id, nickname, experience, pre_form, version):
    stamp = now_ms()
    return {"id": secrets.token_hex(16), "round_id": round_id, "nickname": nickname, "experience": experience,
            "pre_form": pre_form, "question_version": version,
            "revision": 0, "phase": "pre", "started_at": stamp, "phase_started_at": stamp,
            "data": clean_data("pre", {}, questions=questions_for(pre_form, version)),
            "records": {}, "transition_revisions": {}, "durations": {},
            "prepared": False, "score": {"pre": [None] * QUESTION_COUNT, "post": [None] * QUESTION_COUNT}}


def participant_state_error(code, message, session):
    return AssessmentError(code, message, 409, session=public_session(session))


def assess_change(store, owner, body, *, advance):
    phase, revision, supplied = body.get("phase"), body.get("revision"), body.get("data")
    if phase not in PHASES[:-1] or type(revision) is not int or revision < 0:
        raise AssessmentError("INVALID_STAGE", "평가 단계와 개정 번호를 확인해 주세요.")
    with store.transaction(write=True) as connection:
        round_row = active_round(store, connection, body.get("code"))
        session = store.session_for_owner(connection, round_row["id"], owner)
        if session is None:
            raise AssessmentError("PARTICIPANT_REQUIRED", "이 브라우저에서 평가에 먼저 참여해 주세요.", 403)
        questions = choice_questions(session, phase)
        saved = session["records"].get(phase)
        if advance and saved is not None and revision == session["transition_revisions"].get(phase):
            repeated = clean_data(phase, supplied, saved, prepared=saved.get("prepared", False), questions=questions)
            if repeated == saved:
                return session
        require_open(round_row)
        if phase != session["phase"]:
            raise participant_state_error("PHASE_CHANGED", "현재 평가 단계가 바뀌었습니다. 진행 상태를 확인해 주세요.", session)
        values = clean_data(phase, supplied, session["data"], prepared=session["prepared"], questions=questions)
        if revision != session["revision"]:
            if not advance and revision < session["revision"] and values == session["data"]:
                return session
            raise participant_state_error("STALE_REVISION", "다른 저장 요청이 먼저 반영됐습니다. 현재 상태를 확인해 주세요.", session)
        if advance:
            if phase in ("task1", "task2", "nonce") and not values["outcome"]:
                raise AssessmentError("OUTCOME_REQUIRED", "과제 수행 결과를 하나 선택해 주세요.", 422)
            if phase == "nonce" and values["outcome"] != "incomplete":
                checks = nonce_checks(values)
                if not all(checks.values()):
                    raise AssessmentError("INVALID_PROOF", "두 난이도의 넌스와 해시를 다시 확인하거나 미완료를 선택해 주세요.", 422, proof=checks)
            if phase == "nonce":
                finalize_runs(session, values)
            if phase in ("task1", "task2") and "assessment_lab_manager" in current_app.extensions:
                # Keep the participant's own answer and the ledger check distinct.
                # Snapshot at advance time; a subsequent repair cannot rewrite task 1.
                from assessment_lab import assessment_lab_evidence
                verified = assessment_lab_evidence(current_app, session)
                session.setdefault("verified", {})[phase] = verified[phase]
            stamp = now_ms()
            session["durations"][phase] = max(0, stamp - session["phase_started_at"]) / 1000
            session["records"][phase] = values
            session["transition_revisions"][phase] = revision
            session["phase"] = next_phase = PHASES[PHASES.index(phase) + 1]
            session["phase_started_at"] = stamp
            if next_phase == "submitted":
                session["submitted_at"] = stamp
                session["data"] = {}
            else:
                session["data"] = clean_data(next_phase, {}, prepared=session["prepared"],
                                             questions=choice_questions(session, next_phase))
        elif values == session["data"]:
            return session
        else:
            session["data"] = values
        session["revision"] += 1
        store.save_session(connection, session)
        return session


def require_assessment_participant(app, allowed_phases, code=None):
    store = app.extensions["assessment_store"]
    owner = verified_owner()
    if owner is None:
        raise AssessmentError("PARTICIPANT_REQUIRED", "이 브라우저에서 평가에 먼저 참여해 주세요.", 403)
    if code is None:
        code = request.args.get("code")
    with store.transaction() as connection:
        if code is None:
            candidates = store.owned_active_sessions(connection, owner)
            session = next((item for item in candidates if item["phase"] != "submitted"
                            and not is_test_round(store.round_by_id(connection, item["round_id"]))), None)
        else:
            round_row = active_round(store, connection, code)
            session = store.session_for_owner(connection, round_row["id"], owner)
            require_open(round_row)
        if session is None:
            raise AssessmentError("PARTICIPANT_REQUIRED", "이 브라우저에서 평가에 먼저 참여해 주세요.", 403)
        if session["phase"] not in allowed_phases:
            raise participant_state_error("PHASE_CHANGED", "이 실습을 열 수 있는 평가 단계가 아닙니다.", session)
        return {**public_session(session), "prior_outcome": session["records"].get("task1", {}).get("outcome")}


def mark_assessment_prepared(app, participant_id):
    store = app.extensions["assessment_store"]
    with store.transaction(write=True) as connection:
        session, owner = store.session_by_id(connection, participant_id)
        if session is None or owner != verified_owner():
            raise AssessmentError("PARTICIPANT_REQUIRED", "이 브라우저에서 평가에 먼저 참여해 주세요.", 403)
        round_row = store.round_by_id(connection, session["round_id"])
        require_open(active_round(store, connection, round_row["code"]))
        if session["phase"] != "task2" or session["records"].get("task1", {}).get("outcome") != "incomplete":
            raise participant_state_error("PHASE_CHANGED", "준비된 원장을 열 수 있는 평가 단계가 아닙니다.", session)
        if not session["prepared"]:
            session["prepared"] = session["data"]["prepared"] = True
            store.save_session(connection, session)
        return public_session(session)


def choice_scores(session, summary, version):
    summary["auto_scores"] = {}
    summary["reason_scores"] = {}
    summary["score"] = {}
    for phase in ("pre", "post"):
        record = session["records"][phase]
        expected = correct_choices(session_form(session, phase), version)
        auto = [(1 if index in REASON_INDICES else 2) if value == expected[index] else 0
                for index, value in enumerate(record["choices"])]
        reasons = [None] * QUESTION_COUNT
        for index in REASON_INDICES:
            reasons[index] = session["score"][phase][index] if record["answers"][index].strip() else 0
        summary["auto_scores"][phase] = auto
        summary["reason_scores"][phase] = reasons
        summary["score"][phase] = [auto[index] if index not in REASON_INDICES else
                                   None if reasons[index] is None else auto[index] + reasons[index]
                                   for index in range(QUESTION_COUNT)]


def admin_response(session):
    summary = {key: session[key] for key in ("id", "nickname", "experience", "pre_form", "phase",
                                             "durations", "score", "prepared")}
    # Grading has its own revision. It must never invalidate participant drafts.
    summary["score_revision"] = session.get("score_revision", 0)
    summary["submitted_at"] = session.get("submitted_at")
    summary["proof"] = nonce_checks(session["records"].get("nonce", {}))
    summary["verified"] = session.get("verified", {})
    version = summary["question_version"] = question_version(session)
    if session["phase"] == "submitted":
        summary["records"] = session["records"]
        if "nonce_runs" in session:
            summary["nonce_execution"] = execution_summary(session, session["records"].get("nonce", {}))
        summary["questions"] = {phase: questions_for(session_form(session, phase), version) for phase in ("pre", "post")}
        summary["rubric"] = grading_criteria(version)
        if version != QUESTION_LEGACY:
            choice_scores(session, summary, version)
    return summary


def register_assessment(app):
    basic_database = app.config.get("DATABASE", str(Path(app.instance_path) / "practices.sqlite3"))
    folder = Path(basic_database).parent
    database = app.config.get("ASSESSMENT_DATABASE") or os.environ.get("ASSESSMENT_DATABASE")
    if not database:
        database = ":memory:" if app.testing or basic_database == ":memory:" else str(folder / "assessment.sqlite3")
    backend = app.extensions.get("postgres_backend")
    if backend is None and database != ":memory:":
        path = Path(database).resolve()
        education_database = (app.config.get("EDUCATION_DATABASE") or os.environ.get("TEAM_EDUCATION_DB")
                              or (":memory:" if basic_database == ":memory:" else str(folder / "education.sqlite3")))
        for other in (basic_database, education_database):
            if other and other != ":memory:" and (path == Path(other).resolve() or
                                                     (path.exists() and Path(other).exists() and path.samefile(other))):
                raise ValueError("학습 평가 저장소에는 별도의 SQLite 파일을 지정해 주세요")
    store = AssessmentStore(database, backend=backend)
    app.extensions["assessment_store"] = store
    routes = Blueprint("assessment", __name__, url_prefix="/assessment")

    @app.errorhandler(AssessmentError)
    def assessment_error(error):
        return jsonify(ok=False, code=error.code, error=str(error), **error.details), error.status

    @app.errorhandler(AssessmentStoreError)
    def assessment_storage_error(_error):
        return jsonify(ok=False, code="ASSESSMENT_STORAGE_ERROR", error="평가 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요."), 503

    @routes.before_request
    def verify_session_origin():
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            origin = request.headers.get("Origin")
            if origin is not None and origin.rstrip("/") != request.host_url.rstrip("/"):
                raise AssessmentError("ORIGIN_REJECTED", "다른 출처에서 평가 내용을 바꿀 수 없습니다.", 403)

    @routes.after_request
    def private_response(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @routes.get("/join/<code>")
    def landing(code):
        with store.transaction() as connection:
            active_round(store, connection, code)
        response = make_response(render_template("assessment.html", invite_code=code))
        if verified_owner() is None:
            cookie(response, PARTICIPANT_COOKIE, secrets.token_urlsafe(32), PARTICIPANT_MAX_AGE)
        return response

    @routes.get("/api/session")
    def read_session():
        with store.transaction() as connection:
            round_row = active_round(store, connection, request.args.get("code"))
            session = store.session_for_owner(connection, round_row["id"], verified_owner())
        return jsonify(ok=True, round=public_round(round_row), session=public_session(session))

    @routes.post("/api/nonce-runs/start", defaults={"action": "start"})
    @routes.post("/api/nonce-runs/finish", defaults={"action": "finish"})
    def nonce_run(action):
        body = json_body()
        with store.transaction(write=True) as connection:
            row = active_round(store, connection, body.get("code"))
            require_open(row)
            session = store.session_for_owner(connection, row["id"], verified_owner())
            if not session or session["id"] != body.get("participant"):
                raise AssessmentError("PARTICIPANT_REQUIRED", "참여한 평가 탭에서 다시 열어 주세요.", 403)
            if session["phase"] != "nonce":
                raise AssessmentError("PHASE_CHANGED", "평가의 넌스 찾기 단계에서만 기록할 수 있습니다.", 409)
            try:
                reply = record_run(session, action, body, now_ms())
            except RunError as error:
                raise AssessmentError("RUN_INVALID", str(error), 422) from error
            # The worker tab must never invalidate the survey tab's draft revision.
            store.save_session(connection, session)
        return jsonify(ok=True, **reply)

    @routes.post("/api/join")
    def join():
        body = json_body()
        nickname = text(body.get("nickname"), 60, required=True)
        experience = body.get("experience")
        if experience not in EXPERIENCE:
            raise AssessmentError("INVALID_EXPERIENCE", "기존 실습 경험 여부를 선택해 주세요.")
        owner, issued = verified_owner(), None
        if owner is None:
            issued = secrets.token_urlsafe(32)
            owner = hashlib.sha256(issued.encode()).hexdigest()
        with store.transaction(write=True) as connection:
            round_row = active_round(store, connection, body.get("code"))
            session = store.session_for_owner(connection, round_row["id"], owner)
            if session is None:
                require_open(round_row)
                version = QUESTION_ADVANCED if experience == "some" else QUESTION_CURRENT
                counts = {"A": 0, "B": 0}
                for previous in store.sessions(connection, round_row["id"]):
                    if not previous.get("deleted_at") and question_version(previous) == version:
                        counts[previous["pre_form"]] += 1
                session = new_session(round_row["id"], nickname, experience,
                                      "A" if counts["A"] <= counts["B"] else "B", version)
                store.add_session(connection, session, owner)
        response = jsonify(ok=True, round=public_round(round_row), session=public_session(session))
        return cookie(response, PARTICIPANT_COOKIE, issued, PARTICIPANT_MAX_AGE) if issued else response

    @routes.put("/api/draft")
    @routes.post("/api/advance")
    def update_session():
        owner = verified_owner()
        if owner is None:
            raise AssessmentError("PARTICIPANT_REQUIRED", "이 브라우저에서 평가에 먼저 참여해 주세요.", 403)
        updated = assess_change(store, owner, json_body(), advance=request.method == "POST")
        return jsonify(ok=True, session=public_session(updated))

    @routes.get("/admin")
    def admin_page():
        return render_template("assessment_admin.html")

    @routes.post("/api/admin/login")
    def login():
        signer = admin_signer(app)
        password = text(json_body().get("password"), 256)
        if not hmac.compare_digest(password.encode(), configured_secret(app).encode()):
            raise AssessmentError("INVALID_PASSWORD", "진행자 접근 코드를 확인해 주세요.", 401)
        signed = signer.dumps({"role": "assessment-admin", "nonce": secrets.token_urlsafe(16)})
        return cookie(jsonify(ok=True), ADMIN_COOKIE, signed, ADMIN_MAX_AGE)

    @routes.post("/api/admin/logout")
    def logout():
        response = jsonify(ok=True)
        response.delete_cookie(ADMIN_COOKIE, path="/assessment", httponly=True, samesite="Lax", secure=request.is_secure)
        return response

    @routes.post("/api/admin/test-runs")
    def start_test_run():
        require_admin(app)
        prune_expired_tests(app)
        with store.transaction(write=True) as connection:
            stamp = now_ms()
            row = store.add_round(connection, secrets.token_hex(16),
                                  TEST_PREFIX + secrets.token_urlsafe(24), "운영자 테스트 · 집계 제외", stamp)
        return jsonify(ok=True, url="/assessment/join/" + row["code"])

    @routes.get("/api/admin/rounds")
    @routes.post("/api/admin/rounds")
    def manage_rounds():
        require_admin(app)
        if request.method == "GET":
            with store.transaction() as connection:
                rows = store.rounds(connection)
            return jsonify(ok=True, rounds=[public_round(row) for row in rows if not is_test_round(row)])
        title = text(json_body().get("title"), 120, required=True)
        with store.transaction(write=True) as connection:
            row = store.add_round(connection, secrets.token_hex(16), secrets.token_urlsafe(12), title, now_ms())
        return jsonify(ok=True, round=public_round(row))

    @routes.patch("/api/admin/rounds/<round_id>")
    def update_round(round_id):
        require_admin(app)
        body = json_body()
        enabled = body.get("open")
        # A legacy tab may close an open round, but must not silently reopen it.
        expected = body.get("expected_open", True)
        if type(enabled) is not bool or type(expected) is not bool:
            raise AssessmentError("INVALID_ROUND_STATUS", "평가 회차 상태를 확인해 주세요.")
        with store.transaction(write=True) as connection:
            current = store.round_by_id(connection, round_id)
            if current is None or is_test_round(current):
                raise AssessmentError("ROUND_NOT_FOUND", "평가 회차를 찾을 수 없습니다.", 404)
            if expected != bool(current["is_open"]) or expected == enabled:
                raise AssessmentError("STALE_ROUND", "회차 상태가 변경됐습니다. 현재 상태를 확인해 주세요.",
                                      409, round=public_round(current))
            row = store.set_open(connection, round_id, enabled)
        return jsonify(ok=True, round=public_round(row))

    @routes.get("/api/admin/rounds/<round_id>/responses")
    def responses(round_id):
        require_admin(app)
        with store.transaction() as connection:
            row = store.round_by_id(connection, round_id)
            if row is None or is_test_round(row):
                raise AssessmentError("ROUND_NOT_FOUND", "평가 회차를 찾을 수 없습니다.", 404)
            sessions = store.sessions(connection, round_id)
        deleted = [{key: item[key] for key in ("id", "nickname", "submitted_at", "deleted_at")}
                   for item in sessions if item.get("deleted_at")]
        return jsonify(ok=True, round=public_round(row), deleted=deleted,
                       responses=[admin_response(item) for item in sessions if not item.get("deleted_at")],
                       rubric=grading_criteria())

    @routes.post("/api/admin/responses/<session_id>/scores")
    def score(session_id):
        require_admin(app)
        body = json_body()
        with store.transaction(write=True) as connection:
            session, _ = store.session_by_id(connection, session_id)
            if session is None or session.get("deleted_at"):
                raise AssessmentError("RESPONSE_NOT_FOUND", "해당 응답을 찾을 수 없습니다.", 404)
            if session["phase"] != "submitted":
                raise AssessmentError("RESPONSE_INCOMPLETE", "제출된 응답만 채점할 수 있습니다.", 409)
            version = question_version(session)
            marks = {phase: rubric_scores(body.get(phase), version) for phase in ("pre", "post")}
            if version != QUESTION_LEGACY:
                for phase, values in marks.items():
                    for index in REASON_INDICES:
                        if values[index] == 1 and not session["records"][phase]["answers"][index].strip():
                            raise AssessmentError("INVALID_SCORE", "이유를 적지 않은 문항은 이유 점수 0점입니다.")
            # Old records and clients start at zero. Check and write inside the
            # same transaction, including on the shared PostgreSQL backend.
            revision = body.get("score_revision", 0)
            if type(revision) is not int or revision != session.get("score_revision", 0):
                raise AssessmentError("STALE_SCORE", "다른 화면에서 먼저 채점해 저장되지 않았습니다. "
                                      "‘변경 되돌리기’로 최신 점수를 확인한 뒤 다시 채점해 주세요.",
                                      409, response=admin_response(session))
            session["score"] = marks
            session["score_revision"] = revision + 1
            store.save_session(connection, session)
        return jsonify(ok=True, response=admin_response(session))

    @routes.post("/api/admin/responses/<session_id>/delete")
    @routes.post("/api/admin/responses/<session_id>/restore")
    def update_deleted_response(session_id):
        require_admin(app)
        round_id = json_body().get("round_id")
        deleting = request.path.endswith("/delete")
        with store.transaction(write=True) as connection:
            session, owner = store.session_by_id(connection, session_id)
            if session is None or session["round_id"] != round_id:
                raise AssessmentError("RESPONSE_NOT_FOUND", "이 회차에서 해당 응답을 찾을 수 없습니다.", 404)
            if session["phase"] != "submitted":
                raise AssessmentError("RESPONSE_INCOMPLETE", "제출된 응답만 삭제할 수 있습니다.", 409)
            if deleting and not session.get("deleted_at"):
                session["deleted_at"] = now_ms()
                session["deleted_owner"] = owner
                store.replace_session_owner(connection, session, "deleted:" + session["id"])
            elif not deleting and session.get("deleted_at"):
                former_owner = session["deleted_owner"]
                if store.session_for_owner(connection, round_id, former_owner) is not None:
                    raise AssessmentError("RESPONSE_REJOINED", "같은 브라우저에서 새 평가를 시작해 이 응답을 복원할 수 없습니다.", 409)
                del session["deleted_at"], session["deleted_owner"]
                store.replace_session_owner(connection, session, former_owner)
        return jsonify(ok=True)

    app.register_blueprint(routes)
