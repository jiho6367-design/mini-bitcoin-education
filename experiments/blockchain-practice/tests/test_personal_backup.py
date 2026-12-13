"""Personal archive drills. Only generated SQLite files and Flask test clients are used."""
from contextlib import closing, contextmanager, redirect_stdout
from hashlib import sha256
from io import StringIO
import os
import secrets
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from flask import Flask

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from education_api import OWNER_COOKIE, PREFIX, register_education
from education_engine.service.backup import main as archive_cli


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


class PersonalBackupTests(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory(prefix="personal-archive-", dir=ROOT / "tests")
        self.addCleanup(work.cleanup)
        self.folder = Path(work.name)
        self.original = self.folder / "generated.sqlite3"
        self.backup = self.folder / "pending.sqlite3"
        self.candidate = self.folder / "candidate.sqlite3"
        self.enterContext(patch.dict(os.environ, {
            "TEAM_DATABASE_URL": "", "TEAM_EDUCATION_DB": str(self.folder / "unused.sqlite3"),
            "TEAM_SHARED_ROOM_CODE": "", "TEAM_TEACHER_SECRET": "fixture-only",
        }))

    @contextmanager
    def application(self, filename, **settings):
        self.assertEqual(filename.parent, self.folder)
        app = Flask(__name__)
        app.config.update(TESTING=True, TEAM_DATABASE_URL="", MAX_CONTENT_LENGTH=65536, **settings)
        runtime = register_education(app, filename, start_runner=False, classroom_enabled=False)
        try:
            self.assertEqual(Path(runtime.store.path), filename)
            yield app, runtime.store
        finally:
            runtime.close()

    @staticmethod
    def run_cli(*args):
        with patch.object(sys, "argv", ["backup", *args]), redirect_stdout(StringIO()):
            archive_cli()

    def restore_offline(self, source, target):
        self.assertEqual(source.parent, self.folder)
        self.assertEqual(target.parent, self.folder)
        self.assertNotIn(target, (self.original, self.backup, source))
        self.assertTrue(source.is_file())
        previous = set(self.folder.glob("before-restore-*.sqlite3"))
        self.run_cli("restore", str(source), "--db", str(target), "--confirm-server-stopped")
        recovery, = set(self.folder.glob("before-restore-*.sqlite3")) - previous
        return recovery

    def post(self, client, path, body=None, status=200):
        response = client.post(PREFIX + path, json=body or {})
        self.assertEqual(response.status_code, status)
        return response.get_json()

    def make_backup(self):
        # Use real signed owner cookies, but never print or serialise their values.
        with self.application(self.original) as (app, store):
            owner, other = app.test_client(), app.test_client()
            example = {"mode": "example", "difficulty": 1}
            lab = self.post(owner, "/labs", example, 201)["lab"]
            second = self.post(other, "/labs", example, 201)["lab"]
            self.cookies = [c.get_cookie(OWNER_COOKIE).value for c in (owner, other)]
            self.assertTrue(self.cookies[0] != self.cookies[1])
            self.ids = [item["storage"]["id"] for item in (lab, second)]
            self.addresses = [wallet["address"] for wallet in lab["wallets"]]
            self.record = "/practices/" + self.ids[0]
            self.post(owner, self.record + "/rename", {"title": "복원 확인용 거래"})
            original = "/labs/" + lab["labId"]
            draft = self.post(owner, original + "/nodes/A/drafts", {
                "senderAddress": self.addresses[0], "recipientAddress": self.addresses[1],
                "amount": 30, "fee": 1,
            })["draft"]
            signed = self.post(owner, original + "/wallets/sign", {"draft": draft})["signed"]
            self.txid = signed["id"]
            result = self.post(owner, original + "/nodes/A/transactions", {"transaction": signed})
            self.assertTrue(result["validation"]["valid"])
            self.events = owner.get(PREFIX + self.record).get_json()["events"]
            self.assertTrue(self.events)
            # Exercise sqlite3.Connection.backup with a live WAL writer, not a file copy.
            self.assertEqual(store.db.execute("PRAGMA journal_mode").fetchone()[0], "wal")
            store.backup(self.backup)
        self.original_hash = digest(self.original)
        self.backup_hash = digest(self.backup)

    def test_portable_file_after_empty_db_preserves_state_not_ownership(self):
        self.make_backup()
        key = secrets.token_hex(32)
        config = {"PERSONAL_BETA": True, "TEAM_TEACHER_SECRET": key}
        path = PREFIX + self.record + "/file"
        import_path = PREFIX + "/practices/import"
        with self.application(self.original, **config) as (app, _):
            owner = app.test_client()
            owner.set_cookie(OWNER_COOKIE, self.cookies[0])
            self.assertEqual(app.test_client().get(path).status_code, 404)
            source = owner.get(path)
            self.assertEqual(source.status_code, 200)
            self.assertEqual(source.mimetype, "application/octet-stream")
            self.assertEqual(source.headers["Cache-Control"], "no-store")
            self.assertNotEqual(source.data, owner.get(path).data)
            for text in (key, self.cookies[0], self.txid, self.ids[0], "private_key"):
                self.assertNotIn(text.encode(), source.data)

        def upload(client, value, expected):
            result = client.post(import_path, data=value, content_type="application/octet-stream")
            self.assertEqual(result.status_code, expected)
            return result.get_json()

        with self.application(self.candidate, **config) as (app, store):
            client = app.test_client()
            for value in (b"", b"<html>view only</html>", source.data[:-1],
                          source.data[:-1] + bytes([source.data[-1] ^ 1]), b"x" * 70000):
                self.assertEqual(upload(client, value, 400)["error"]["code"], "INVALID_LAB_FILE")
            upload(client, b"x" * (1024 * 1024 + 1), 413)
            self.assertEqual(client.post(import_path, json={}).status_code, 400)
            self.assertEqual(store.count("personal"), 0)
            result = upload(client, source.data, 201)
            self.assertNotEqual(result["id"], self.ids[0])
            self.assertEqual(result["title"], "복원 · 복원 확인용 거래")
            self.record = "/practices/" + result["id"]
            self.assertEqual(app.test_client().get(PREFIX + self.record).status_code, 404)
            self.assertEqual(client.get(PREFIX + self.record).get_json()["events"], [])
            copy = self.post(client, self.record + "/resume")["lab"]
            self.assertEqual(copy["nodes"]["A"]["mempool"][0]["id"], self.txid)
            self.assertTrue(copy["queue"])
            confirmed = self.confirm_transfer(client, copy)
            self.verify_confirmed(confirmed, confirmed["nodes"]["A"]["chain"][-1]["hash"])
            app.config["EDUCATION_MAX_PRACTICES_PER_OWNER"] = 1
            upload(client, source.data, 429)
            self.assertEqual(store.count("personal"), 1)
        with self.application(self.candidate, PERSONAL_BETA=True,
                              TEAM_TEACHER_SECRET=secrets.token_hex(32)) as (app, store):
            upload(app.test_client(), source.data, 400)
            self.assertEqual(store.count("personal"), 1)
        with self.application(self.candidate, TEAM_TEACHER_SECRET=key) as (app, _):
            self.assertFalse(any(rule.rule.endswith(("/practices/import", "/<practice_id>/file"))
                                 for rule in app.url_map.iter_rules()))
        self.assertEqual(digest(self.original), self.original_hash)

    def test_running_race_file_opens_paused_and_never_reuses_the_original_controls(self):
        config = {"PERSONAL_BETA": True, "TEAM_TEACHER_SECRET": secrets.token_hex(32)}
        with self.application(self.original, **config) as (app, _):
            source = app.test_client()
            lab = self.post(source, "/labs", {"mode": "example", "difficulty": 1}, 201)["lab"]
            race_path = "/labs/" + lab["labId"] + "/race"
            first = self.post(source, race_path, {"action": "prepare", "guided": False})["lab"]["race"]
            running = self.post(source, race_path, {"action": "resume", "raceId": first["id"]})["lab"]["race"]
            self.assertEqual(running["status"], "running")
            download = source.get(PREFIX + "/practices/" + lab["storage"]["id"] + "/file")
            self.assertEqual(download.status_code, 200)
            browser = app.test_client()
            result = browser.post(PREFIX + "/practices/import", data=download.data,
                                  content_type="application/octet-stream")
            self.assertEqual(result.status_code, 201)
            restored = self.post(browser, "/practices/" + result.json["id"] + "/resume")["lab"]
            race = restored["race"]
            self.assertEqual(race["status"], "paused")
            self.assertNotEqual(race["id"], running["id"])
            self.assertNotEqual(restored["labId"], lab["labId"])
            self.assertEqual(set(race["jobs"]), {"A", "B", "C"})
            for node, job in race["jobs"].items():
                self.assertNotEqual(job["jobId"], running["jobs"][node]["jobId"])
                self.assertEqual(job["attempts"], running["jobs"][node]["attempts"])
            copy_path = "/labs/" + restored["labId"] + "/race"
            stale = self.post(browser, copy_path, {"action": "resume", "raceId": running["id"]}, 409)
            self.assertEqual(stale["error"]["code"], "STALE_RACE")
            self.assertEqual(self.post(browser, copy_path,
                                      {"action": "resume", "raceId": race["id"]})["lab"]["race"]["status"], "running")
            self.assertEqual(self.post(source, race_path,
                                      {"action": "pause", "raceId": running["id"]})["lab"]["race"]["status"], "paused")

    def test_restore_copy_has_no_partial_record_if_ownership_fails(self):
        self.make_backup()
        config = {"PERSONAL_BETA": True, "TEAM_TEACHER_SECRET": secrets.token_hex(32)}
        with self.application(self.original, **config) as (app, _):
            owner = app.test_client()
            owner.set_cookie(OWNER_COOKIE, self.cookies[0])
            source = owner.get(PREFIX + self.record + "/file")
            self.assertEqual(source.status_code, 200)
        with self.application(self.candidate, **config) as (app, store):
            store.db.execute("CREATE TEMP TRIGGER fail_owner BEFORE INSERT ON team_education_owners "
                             "BEGIN SELECT RAISE(ABORT, 'simulated write error'); END;")
            result = app.test_client().post(PREFIX + "/practices/import", data=source.data,
                                            content_type="application/octet-stream")
            self.assertEqual(result.status_code, 503)
            self.assertEqual(store.count("personal"), 0)
            self.assertEqual(len(app.extensions["education"].registry), 0)

    def resume(self, app):
        clients = [app.test_client(), app.test_client()]
        for i, client in enumerate(clients):
            client.set_cookie(OWNER_COOKIE, self.cookies[i])
            listing = client.get(PREFIX + "/practices").get_json()
            self.assertEqual([row["id"] for row in listing["practices"]], [self.ids[i]])
            self.assertTrue(client.get_cookie(OWNER_COOKIE).value == self.cookies[i])
            forbidden = PREFIX + "/practices/" + self.ids[1 - i]
            self.assertEqual(client.get(forbidden + "/html").status_code, 404)
            self.assertEqual(client.post(forbidden + "/resume", json={}).status_code, 404)
        owner = clients[0]
        item = owner.get(PREFIX + self.record).get_json()
        self.assertEqual(item["title"], "복원 확인용 거래")
        self.assertEqual(item["events"][:len(self.events)], self.events)
        lab = self.post(owner, self.record + "/resume")["lab"]
        self.assertEqual(lab["storage"]["id"], self.ids[0])
        self.assertEqual([wallet["address"] for wallet in lab["wallets"]], self.addresses)
        return owner, lab

    def confirm_transfer(self, client, lab):
        path = "/labs/" + lab["labId"]
        found = self.post(client, path + "/mining", {"nodeId": "A", "mode": "fast"})
        for _ in range(100):
            if found["mining"]["status"] == "found":
                break
            found = self.post(client, path + "/mining/" + found["mining"]["jobId"] + "/tick")
        self.assertEqual(found["mining"]["status"], "found")
        lab = found["lab"]
        for _ in range(30):
            if not lab["queue"]:
                break
            lab = self.post(client, path + "/messages/deliver-next")["lab"]
        self.assertEqual(lab["queue"], [])
        self.post(client, self.record + "/save")
        return lab

    def verify_confirmed(self, lab, block_hash):
        for name in "ABC":
            node = lab["nodes"][name]
            self.assertTrue(node["chainValidation"]["valid"])
            self.assertEqual(len(node["chain"]), 2)
            self.assertEqual(node["chain"][1]["hash"], block_hash)
            self.assertIn(self.txid, [tx["id"] for tx in node["chain"][1]["transactions"]])
            self.assertEqual(node["mempool"], [])
            self.assertEqual([node["balances"][a]["confirmed"] for a in self.addresses], [69, 30])

    def test_restore_pending_mine_and_recover_pre_restore_state(self):
        self.make_backup()
        self.restore_offline(self.backup, self.candidate)
        with self.application(self.candidate) as (app, _):
            owner, pending = self.resume(app)
            self.assertEqual(pending["nodes"]["A"]["mempool"][0]["id"], self.txid)
            confirmed = self.confirm_transfer(owner, pending)
            block_hash = confirmed["nodes"]["A"]["chain"][1]["hash"]
            self.verify_confirmed(confirmed, block_hash)

        # Rehearse a mistaken cutover to an older snapshot on the disposable candidate only.
        before_restore = self.restore_offline(self.backup, self.candidate)
        with self.application(self.candidate) as (app, _):
            _, pending = self.resume(app)
            self.assertEqual(len(pending["nodes"]["A"]["chain"]), 1)
            self.assertEqual(pending["nodes"]["A"]["mempool"][0]["id"], self.txid)

        rollback = self.folder / "rollback.sqlite3"
        self.restore_offline(before_restore, rollback)
        with self.application(rollback) as (app, _):
            owner, restored = self.resume(app)
            self.verify_confirmed(restored, block_hash)
            report = owner.get(PREFIX + self.record + "/html").get_data(as_text=True)
            self.assertIn(self.txid, report)
            self.assertIn(block_hash, report)
        self.assertEqual(digest(self.original), self.original_hash)
        self.assertEqual(digest(self.backup), self.backup_hash)

    def test_intact_checkpoints_do_not_guarantee_cookie_continuity(self):
        self.make_backup()
        # Simulate mismatched ownership metadata on a separate disposable clone.
        mismatch = self.folder / "mismatch.sqlite3"
        self.restore_offline(self.backup, self.candidate)
        self.run_cli("backup", str(mismatch), "--db", str(self.candidate))
        with closing(sqlite3.connect(mismatch)) as db, db:
            changed = db.execute("UPDATE team_education_meta SET value=lower(hex(randomblob(32))) "
                                 "WHERE key='owner_cookie_secret'")
            self.assertEqual(changed.rowcount, 1)
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        self.restore_offline(mismatch, self.candidate)
        with self.application(self.candidate) as (app, store):
            self.assertEqual(store.count("personal"), 2)
            client = app.test_client()
            client.set_cookie(OWNER_COOKIE, self.cookies[0])
            self.assertEqual(client.get(PREFIX + "/practices").get_json()["total"], 0)
            replacement = client.get_cookie(OWNER_COOKIE).value
            self.assertTrue(replacement != self.cookies[0])
            self.assertEqual(client.post(PREFIX + self.record + "/resume", json={}).status_code, 404)
        # Switching back to a good file does not undo a cookie already replaced by the browser.
        intact = self.folder / "intact.sqlite3"
        self.restore_offline(self.backup, intact)
        with self.application(intact) as (app, _):
            client = app.test_client()
            client.set_cookie(OWNER_COOKIE, replacement)
            self.assertEqual(client.get(PREFIX + "/practices").get_json()["total"], 0)
            _, pending = self.resume(app)
            self.assertEqual(pending["nodes"]["A"]["mempool"][0]["id"], self.txid)
        self.assertEqual(digest(self.original), self.original_hash)
        self.assertEqual(digest(self.backup), self.backup_hash)


if __name__ == "__main__":
    unittest.main()
