"""``user.sqlite``: the analyst's durable state (architecture §3.3).

Catalogue, annotations, tags (held on annotations), registry, jobs, recent folders and
model failures. Unlike dataset files this file is **migrated**, never rebuilt: each
schema change adds a step to ``MIGRATIONS``. Documents are JSON bodies keyed by kind and
id; only changed documents are written on save.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1

#: Ordered schema steps (SQL scripts); index i upgrades from version i to i + 1.
MIGRATIONS: list[str] = [
    """
    CREATE TABLE docs (kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
                       PRIMARY KEY (kind, id));
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    """,
]

Doc = dict[str, Any]


class Store:
    """Keyed JSON documents with write-through of changes."""

    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.lock = threading.RLock()
        self.con = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.con.execute("PRAGMA journal_mode=WAL")
        self._migrate()
        self._written: dict[tuple[str, str], str] = {}

    def _migrate(self) -> None:
        version = int(self.con.execute("PRAGMA user_version").fetchone()[0])
        if version > SCHEMA_VERSION:
            raise RuntimeError(
                f"{self.path} has schema {version}, newer than this release ({SCHEMA_VERSION})"
            )
        for step in range(version, SCHEMA_VERSION):
            # One transaction per step: the schema and its version move together.
            self.con.executescript(
                f"BEGIN; {MIGRATIONS[step]} PRAGMA user_version = {step + 1}; COMMIT;"
            )

    def load(self, kind: str) -> dict[str, Doc]:
        with self.lock:
            out: dict[str, Doc] = {}
            for id_, body in self.con.execute("SELECT id, body FROM docs WHERE kind=?", (kind,)):
                out[id_] = json.loads(body)
                self._written[(kind, id_)] = body
            return out

    def get_meta(self, key: str, default: Any = None) -> Any:
        row = self.con.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def save(self, kinds: dict[str, dict[str, Doc]], meta: dict[str, Any]) -> None:
        """Write changed and deleted documents of each kind, and the meta values."""
        with self.lock:
            self.con.execute("BEGIN")
            try:
                for kind, docs in kinds.items():
                    seen: set[str] = set()
                    for id_, doc in docs.items():
                        seen.add(id_)
                        body = json.dumps(doc, sort_keys=True)
                        if self._written.get((kind, id_)) != body:
                            self.con.execute(
                                "INSERT OR REPLACE INTO docs VALUES (?, ?, ?)", (kind, id_, body)
                            )
                            self._written[(kind, id_)] = body
                    for k, id_ in [k for k in self._written if k[0] == kind and k[1] not in seen]:
                        self.con.execute("DELETE FROM docs WHERE kind=? AND id=?", (k, id_))
                        del self._written[(k, id_)]
                for key, value in meta.items():
                    self.con.execute(
                        "INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, json.dumps(value))
                    )
                self.con.execute("COMMIT")
            except BaseException:
                self.con.execute("ROLLBACK")
                raise

    def close(self) -> None:
        self.con.close()
