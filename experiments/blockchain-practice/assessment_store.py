"""Assessment data uses dedicated SQLite tables or the shared PostgreSQL fence."""

from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
from threading import RLock


class AssessmentStoreError(RuntimeError):
    pass


class AssessmentStore:
    def __init__(self, path, *, backend=None):
        self.backend = backend
        self.path = path
        self.lock = RLock()
        self.sqlite = None
        self.closed = False
        self.round_table = self.table("rounds")
        self.session_table = self.table("participants")
        if backend is not None:
            self.initialize()

    def connect_sqlite(self):
        try:
            if self.path != ":memory:":
                Path(self.path).parent.mkdir(parents=True, exist_ok=True)
            self.sqlite = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
            self.sqlite.row_factory = sqlite3.Row
            self.sqlite.execute("PRAGMA foreign_keys=ON")
            self.initialize()
        except (sqlite3.Error, OSError, AssessmentStoreError):
            if self.sqlite is not None:
                self.sqlite.close()
                self.sqlite = None
            raise AssessmentStoreError("Assessment SQLite initialization failed") from None

    def table(self, name):
        return self.backend.table("survey", name) if self.backend is not None else name

    def run(self, connection, statement, parameters=()):
        if self.backend is not None:
            statement = statement.replace("?", "%s")
        return connection.execute(statement, parameters)

    @contextmanager
    def transaction(self, *, write=False):
        if self.backend is not None:
            from postgres_backend import PostgresBackendError
            try:
                with self.backend.transaction(write=write) as connection:
                    yield connection
            except PostgresBackendError:
                raise AssessmentStoreError("Assessment PostgreSQL transaction failed") from None
            return
        with self.lock:
            if self.closed:
                raise AssessmentStoreError("Assessment SQLite store is closed")
            if self.sqlite is None:
                self.connect_sqlite()
            try:
                self.sqlite.execute("BEGIN IMMEDIATE" if write else "BEGIN")
                yield self.sqlite
                self.sqlite.execute("COMMIT")
            except BaseException as exc:
                if self.sqlite.in_transaction:
                    self.sqlite.rollback()
                if isinstance(exc, sqlite3.Error):
                    raise AssessmentStoreError("Assessment SQLite transaction failed") from None
                raise

    def initialize(self):
        tables = {
            "rounds": {"id": "text", "code": "text", "title": "text", "is_open": "int4", "created_at": "int8"},
            "participants": {"id": "text", "round_id": "text", "owner_hash": "text", "created_at": "int8", "payload": "text"},
        }
        with self.transaction(write=True) as connection:
            if self.backend is not None:
                for name, layout in tables.items():
                    self.backend.validate_table(connection, "survey", name, layout)
            # Declare textual keys NOT NULL explicitly for the SQLite engine too.
            self.run(connection, f"CREATE TABLE IF NOT EXISTS {self.round_table} ("
                     "id TEXT PRIMARY KEY NOT NULL, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL, "
                     "is_open INTEGER NOT NULL CHECK(is_open IN (0,1)), created_at BIGINT NOT NULL)")
            self.run(connection, f"CREATE TABLE IF NOT EXISTS {self.session_table} ("
                     "id TEXT PRIMARY KEY NOT NULL, "
                     f"round_id TEXT NOT NULL REFERENCES {self.round_table}(id), "
                     "owner_hash TEXT NOT NULL, created_at BIGINT NOT NULL, payload TEXT NOT NULL, "
                     "UNIQUE(round_id,owner_hash))")
            if self.backend is not None:
                for name, layout in tables.items():
                    self.backend.validate_table(connection, "survey", name, layout)

    def round_by_code(self, connection, code):
        return self.run(connection, f"SELECT * FROM {self.round_table} WHERE code=?", (code,)).fetchone()

    def round_by_id(self, connection, round_id):
        return self.run(connection, f"SELECT * FROM {self.round_table} WHERE id=?", (round_id,)).fetchone()

    def rounds(self, connection):
        return self.run(connection, f"SELECT * FROM {self.round_table} ORDER BY created_at DESC,id DESC").fetchall()

    def add_round(self, connection, round_id, code, title, created_at):
        self.run(connection, f"INSERT INTO {self.round_table} (id,code,title,is_open,created_at) VALUES (?,?,?,1,?)",
                 (round_id, code, title, created_at))
        return self.round_by_id(connection, round_id)

    def prune_test_rounds(self, prefix, code_length, cutoff, connection):
        query = f"SELECT id FROM {self.round_table} WHERE code LIKE ? AND LENGTH(code) = ? AND created_at <= ?"
        params = (prefix + "%", code_length, cutoff)
        expired = self.run(connection, f"SELECT id FROM {self.session_table} WHERE round_id IN ({query})",
                           params).fetchall()
        self.run(connection, f"DELETE FROM {self.session_table} WHERE round_id IN ({query})", params)
        self.run(connection, f"DELETE FROM {self.round_table} WHERE id IN ({query})", params)
        return [row["id"] for row in expired]

    def set_open(self, connection, round_id, enabled):
        self.run(connection, f"UPDATE {self.round_table} SET is_open=? WHERE id=?", (int(enabled), round_id))
        return self.round_by_id(connection, round_id)

    def session_for_owner(self, connection, round_id, owner_hash):
        row = self.run(connection, f"SELECT payload FROM {self.session_table} WHERE round_id=? AND owner_hash=?",
                       (round_id, owner_hash)).fetchone()
        return None if row is None else json.loads(row["payload"])

    def owned_active_sessions(self, connection, owner_hash):
        rows = self.run(connection, f"SELECT p.payload FROM {self.session_table} p "
                        f"JOIN {self.round_table} r ON p.round_id=r.id WHERE p.owner_hash=? AND r.is_open=1 "
                        "ORDER BY p.created_at DESC,p.id DESC", (owner_hash,)).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def session_by_id(self, connection, session_id):
        row = self.run(connection, f"SELECT payload,owner_hash FROM {self.session_table} WHERE id=?",
                       (session_id,)).fetchone()
        return (None, None) if row is None else (json.loads(row["payload"]), row["owner_hash"])

    def sessions(self, connection, round_id):
        rows = self.run(connection, f"SELECT payload FROM {self.session_table} WHERE round_id=? ORDER BY created_at,id",
                        (round_id,)).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def add_session(self, connection, session, owner_hash):
        self.run(connection, f"INSERT INTO {self.session_table} (id,round_id,owner_hash,created_at,payload) "
                 "VALUES (?,?,?,?,?)", (session["id"], session["round_id"], owner_hash,
                                       session["started_at"], json.dumps(session)))

    def save_session(self, connection, session):
        self.run(connection, f"UPDATE {self.session_table} SET payload=? WHERE id=?",
                 (json.dumps(session), session["id"]))

    def replace_session_owner(self, connection, session, owner_hash):
        self.run(connection, f"UPDATE {self.session_table} SET owner_hash=?,payload=? WHERE id=?",
                 (owner_hash, json.dumps(session), session["id"]))

    def close(self):
        # The shared PostgreSQL backend is owned by the Flask application.
        with self.lock:
            self.closed = True
            if self.sqlite is not None:
                self.sqlite.close()
                self.sqlite = None
