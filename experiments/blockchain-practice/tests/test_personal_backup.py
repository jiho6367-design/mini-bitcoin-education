"""Personal archive drills. Only generated SQLite files and Flask test clients are used."""
from contextlib import closing, contextmanager, redirect_stdout
from hashlib import sha256
from io import StringIO
import os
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
    def application(self, filename):
        self.assertEqual(filename.parent, self.folder)
        app = Flask(__name__)
        app.config.update(TESTING=True, TEAM_DATABASE_URL="")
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
