"""Exercise a local, disposable PostgreSQL cluster with synthetic survey participants."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from hashlib import sha256
from http.cookiejar import CookieJar
import json
import logging
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
from threading import Barrier, Thread
from time import perf_counter
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPCookieProcessor, ProxyHandler, Request

import psycopg
from psycopg import sql
from werkzeug.serving import make_server

PARTICIPANTS = 30
HOST = "127.0.0.1"
HTTP_PORT = 5249
ORIGIN = f"http://{HOST}:{HTTP_PORT}"
PG_PORT = "55563"
ADMIN = secrets.token_hex(32)


@contextmanager
def isolated_cluster(bin_dir):
    password = secrets.token_hex(32)
    env = dict(os.environ, PGHOST=HOST, PGPORT=PG_PORT, PGUSER="drill", PGPASSWORD=password)

    def run(name, *args):
        binary = bin_dir / (name + ".exe" if os.name == "nt" else name)
        subprocess.run([binary, *args], check=True, env=env, stdout=subprocess.DEVNULL, timeout=90)

    with tempfile.TemporaryDirectory(prefix="assessment-drill-") as tmp:
        data = Path(tmp) / "data"
        password_file = Path(tmp) / "secret"
        password_file.write_text(password + "\n", encoding="ascii")
        run("initdb", "-D", data, "-U", "drill", "--pwfile", password_file,
            "--auth=scram-sha-256", "-E", "UTF8", "--locale=C")
        run("pg_ctl", "-D", data, "-l", Path(tmp) / "pg.log", "-o", f"-p {PG_PORT} -h {HOST}", "-w", "start")
        try:
            base = f"postgresql://drill:{password}@{HOST}:{PG_PORT}/"
            with psycopg.connect(base + "postgres", autocommit=True) as db:
                db.execute("CREATE DATABASE drill_source")
                db.execute("CREATE DATABASE drill_restore")

            def restore():
                dump = Path(tmp) / "local.dump"
                run("pg_dump", "-Fc", "--no-owner", "--no-acl", "-f", dump, "drill_source")
                run("pg_restore", "--no-owner", "--no-acl", "--exit-on-error", "-d", "drill_restore", dump)
                original = rows(base + "drill_source")
                assert original and original == rows(base + "drill_restore")
                return len(original), sum(len(values) for values in original.values())

            yield base + "drill_source", base + "drill_restore", restore
        finally:
            run("pg_ctl", "-D", data, "-m", "fast", "-w", "stop")


def rows(url):
    """Compare every application table before starting the replacement writer."""
    with psycopg.connect(url) as db:
        tables = db.execute("SELECT table_schema, table_name FROM information_schema.tables "
                            "WHERE left(table_schema, 6) = 'drill_' AND table_type = 'BASE TABLE'")
        return {(schema, table): db.execute(sql.SQL("SELECT * FROM {} ORDER BY 1").format(
            sql.Identifier(schema, table))).fetchall() for schema, table in tables.fetchall()}


@contextmanager
def server(url, limit=PARTICIPANTS):
    from app import create_app

    app = create_app({"TESTING": True, "TEAM_DATABASE_URL": url, "TEAM_DATABASE_PREFIX": "drill",
                      "ASSESSMENT_ADMIN_SECRET": ADMIN, "ASSESSMENT_MAX_LABS": limit,
                      "EDUCATION_ENABLED": True, "EDUCATION_RUNNER_ENABLED": False,
                      "DATABASE": ":memory:", "EDUCATION_DATABASE": ":memory:"})
    http = make_server(HOST, HTTP_PORT, app, threaded=True)
    thread = Thread(target=http.serve_forever, daemon=True)
    thread.start()
    try:
        yield app.extensions["assessment_lab_manager"].store
    finally:
        http.shutdown()
        thread.join()
        http.server_close()
        app.extensions["education"].close()
        app.extensions["postgres_backend"].close()


class Participant:
    def __init__(self, index, code):
        self.client = build_opener(ProxyHandler({}), HTTPCookieProcessor(CookieJar()))
        self.code = code
        self.query = "?code=" + code
        self.name = f"합성{index:02d}"

    def request(self, endpoint, data=None, *, method=None, status=200):
        body = json.dumps(data).encode() if data is not None else None
        req = Request(ORIGIN + "/assessment/" + endpoint, body, method=method,
                      headers={"Content-Type": "application/json", "Origin": ORIGIN})
        try:
            response = self.client.open(req, timeout=60)
        except HTTPError as error:
            response = error
        with response:
            result = json.load(response)
            if response.status != status:
                raise AssertionError((self.name, endpoint.split("?")[0], response.status, result.get("code")))
            return result

    def change(self, data, *, draft=False):
        body = {"code": self.code, "phase": self.session["phase"], "revision": self.session["revision"], "data": data}
        endpoint, method = ("api/draft", "PUT") if draft else ("api/advance", "POST")
        self.session = self.request(endpoint, body, method=method)["session"]
        return body

    def join(self):
        profile = {"code": self.code, "nickname": self.name, "experience": "none"}
        self.session = self.request("api/join", profile)["session"]
        self.change({"choices": ["2"]})

    def lab(self, path, data=None):
        return self.request("lab/api/" + path + self.query, data)

    def start_lab(self):
        self.join()
        self.request("lab/open", {"code": self.code})
        self.ledger = self.lab("state")["practice"]["id"]
        self.addresses = [self.lab("wallets", {"name": self.name + suffix})["address"] for suffix in ("가", "나")]
        self.change({"pending": self.name}, draft=True)

    def mine(self):
        job = self.lab("nodes/A/mine/start", {})["job_id"]
        for _ in range(5):
            step = self.lab("nodes/A/mine/step", {"job_id": job, "batch": 5000})
            if step["found"]:
                assert step["accepted"]
                return
        raise AssertionError("Difficulty-two mining exceeded the drill budget")

    def finish_lab(self):
        assert self.request("api/session" + self.query)["session"] == self.session
        self.request("lab/open", {"code": self.code})
        assert self.lab("state")["practice"]["id"] == self.ledger
        assert {w["address"] for w in self.lab("wallets") if w["name"].startswith("합성")} == set(self.addresses)
        self.mine()
        tx = self.lab("tx/prepare", {"from": self.addresses[0], "to": self.addresses[1], "amount": 20})["tx"]
        self.lab("tx/submit", {"tx": self.lab("tx/sign", {"tx": tx})["tx"]})
        self.mine()
        self.change({"outcome": "independent"})
        self.request("lab/open", {"code": self.code})
        original = self.lab("nodes/A/chain")["blocks"]
        idx = next(i for i, tx in enumerate(original[2]["transactions"]) if tx["type"] == "transfer")
        self.lab("nodes/B/tamper", {"block_index": 2, "tx_index": idx, "field": "amount", "value": 21, "mode": "simple"})
        assert not self.lab("nodes/B/chain")["valid"]
        assert self.lab("nodes/B/sync", {})["changed"]
        assert self.lab("nodes/B/chain")["blocks"] == original
        self.change({"outcome": "independent"})

    def search(self, difficulty):
        """Independent CPU client using the same 128-value batches as the web worker."""
        from assessment_nonce import NONCE_STUDY_MESSAGE as message

        common = {"code": self.code, "participant": self.session["id"], "difficulty": difficulty}
        ticket = self.request("api/nonce-runs/start", {
            **common, "message": message, "startNonce": "0", "mode": "cpu",
        })["ticket"]
        signature = [ticket, str(difficulty)]
        ranges = []
        start = 0
        began = perf_counter()
        for index in range(65536):
            digest = sha256((message + str(index)).encode("ascii")).hexdigest()
            found = digest.startswith("0" * difficulty)
            count = index + 1 - start
            if found or count == 128 or index + 1 == 10 ** len(str(start)):
                ranges.append(["cpu", start, count])
                signature.append(f"cpu,{start},{count},{digest}")
                start = index + 1
            if found:
                result = {"nonce": str(index), "hash": digest, "attempts": str(index + 1)}
                receipt = {**common, **result, "ticket": ticket, "ranges": ranges,
                           "elapsed_ms": (perf_counter() - began) * 1000,
                           "seal": sha256("|".join(signature).encode("ascii")).hexdigest()}
                assert self.request("api/nonce-runs/finish", receipt)["verified"]
                return result
        raise AssertionError("No CPU match within the drill budget")

    def save_searches(self):
        proof = {f"d{d}": self.search(d) for d in (2, 3)}
        self.change({"outcome": "independent", **proof}, draft=True)
        for d in ("2", "3"):
            run = self.session["nonce_execution"][d]
            assert self.session["proof"][d] and run["mode"] == "cpu" and run["gpu"] == 0
            assert run["cpu"] == int(proof["d" + d]["attempts"])

    def resume_searches(self):
        assert self.request("api/session" + self.query)["session"] == self.session
        self.change(self.session["data"])

    def submit(self):
        body = self.change({"choices": ["1"], "answers": ["", "", self.name]})
        assert self.session["phase"] == "submitted"
        assert self.request("api/advance", body)["session"] == self.session


def simultaneous(group, action):
    ready = Barrier(len(group), timeout=30)

    def run(person):
        ready.wait()
        action(person)

    start = perf_counter()
    with ThreadPoolExecutor(max_workers=len(group)) as workers:
        list(workers.map(run, group))
    print(f"{action.__name__} {len(group)}/{len(group)} in {perf_counter() - start:.2f}s", flush=True)


def rehearse(bin_dir):
    with isolated_cluster(bin_dir) as (source, target, restore):
        with server(source):
            admin = Participant(0, "")
            admin.request("api/admin/login", {"password": ADMIN})
            survey = admin.request("api/admin/rounds", {"title": "합성 부하 확인"})["round"]
            people = [Participant(i, survey["code"]) for i in range(1, PARTICIPANTS + 1)]
            simultaneous(people, Participant.start_lab)
            assert len({p.ledger for p in people}) == PARTICIPANTS
            assert len({address for p in people for address in p.addresses}) == 2 * PARTICIPANTS
            overflow = Participant(PARTICIPANTS + 1, survey["code"])
            overflow.join()
            result = overflow.request("lab/open", {"code": survey["code"]}, status=503)
            assert result["code"] == "ASSESSMENT_LAB_CAPACITY"
            assert admin.request("api/admin/lab-capacity")["remaining"] == 0

        with server(source):
            simultaneous(people, Participant.finish_lab)
            simultaneous(people, Participant.save_searches)
            executions = {p.name: p.session["nonce_execution"] for p in people}

        with server(source) as store:
            simultaneous(people, Participant.resume_searches)
            simultaneous(people, Participant.submit)
            endpoint = f"api/admin/rounds/{survey['id']}/responses"
            responses = admin.request(endpoint)["responses"]
            submitted = [r for r in responses if r.get("submitted_at")]
            assert len(submitted) == PARTICIPANTS
            for row in submitted:
                assert row["records"]["task1"]["pending"] == row["nickname"] == row["records"]["post"]["answers"][2]
                assert row["verified"]["task1"] and row["verified"]["task2"]
                assert row["nonce_execution"] == executions[row["nickname"]]
            snapshot = {p.ledger: store.read(p.ledger) for p in people}
            assert all(snapshot.values())

        start = perf_counter()
        tables, total = restore()
        print(f"Dump/restore and equality check: {tables} tables, {total} rows in {perf_counter() - start:.2f}s")
        with server(target, PARTICIPANTS + 1) as store:
            assert sorted(admin.request(endpoint)["responses"], key=lambda row: row["id"]) == sorted(
                responses, key=lambda row: row["id"])
            for p in people:
                assert p.request("api/session" + p.query)["session"] == p.session
                assert store.read(p.ledger) == snapshot[p.ledger]
            assert overflow.request("api/session" + overflow.query)["session"] == overflow.session
            overflow.request("lab/open", {"code": survey["code"]})
            assert admin.request("api/admin/lab-capacity")["used"] == PARTICIPANTS + 1
            print("Restored submissions, CPU nonce records, ledgers and pending participant verified.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin", type=Path, required=True)
    args = parser.parse_args()
    if not __debug__:
        parser.error("Run without -O so the verification checks stay enabled.")
    for key in list(os.environ):
        if key.startswith(("TEAM_", "PG", "ASSESSMENT_", "KAKAO_", "RENDER_")):
            del os.environ[key]
    os.environ.update(KAKAO_PRACTICE_DB=":memory:", TEAM_EDUCATION_DB=":memory:",
                      TEAM_EDUCATION_RUNNER="0", ASSESSMENT_DATABASE=":memory:")
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    rehearse(args.pg_bin.resolve())
