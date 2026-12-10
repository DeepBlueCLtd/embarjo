"""Upgrade and rollback (OPS-04, NFR-05).

On the first start of a new version the launcher copies ``user.sqlite`` into
``backups/`` before the service migrates it. Rollback restores the newest such backup;
then the analyst starts the old folder. Dataset files are never migrated: a version that
finds an unknown format marks the dataset stale and offers a rebuild.
"""

from __future__ import annotations

import shutil
from datetime import UTC, datetime
from pathlib import Path

VERSION_FILE = "app-version.txt"


def backup_before_upgrade(user_data: Path, version: str) -> Path | None:
    """Back up ``user.sqlite`` when this version has not started on it before."""
    db = user_data / "user.sqlite"
    marker = user_data / VERSION_FILE
    previous = marker.read_text(encoding="utf-8").strip() if marker.is_file() else None
    backup = None
    if db.is_file() and previous != version:
        folder = user_data / "backups"
        folder.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
        backup = folder / f"user-{previous or 'unknown'}-before-{version}-{stamp}.sqlite"
        _copy_sqlite(db, backup)
    user_data.mkdir(parents=True, exist_ok=True)
    marker.write_text(version + "\n", encoding="utf-8")
    return backup


def _copy_sqlite(src: Path, dst: Path) -> None:
    """Copy the database with its write-ahead log, so the copy is complete."""
    shutil.copyfile(src, dst)
    for suffix in ("-wal", "-shm"):
        extra = src.with_name(src.name + suffix)
        if extra.is_file():
            shutil.copyfile(extra, dst.with_name(dst.name + suffix))


def backups(user_data: Path) -> list[Path]:
    folder = user_data / "backups"
    if not folder.is_dir():
        return []
    # Oldest first; the timestamp in the name breaks ties between equal modification times.
    return sorted(folder.glob("user-*.sqlite"), key=lambda p: (p.stat().st_mtime, p.name[-24:]))


def restore(user_data: Path, backup: Path | None = None) -> Path:
    """Rollback: put a pre-migration backup back as ``user.sqlite``."""
    found = backups(user_data)
    chosen = backup or (found[-1] if found else None)
    if chosen is None or not chosen.is_file():
        raise FileNotFoundError(f"no user.sqlite backup in {user_data / 'backups'}")
    db = user_data / "user.sqlite"
    for suffix in ("", "-wal", "-shm"):
        db.with_name(db.name + suffix).unlink(missing_ok=True)
    _copy_sqlite(chosen, db)
    (user_data / VERSION_FILE).unlink(missing_ok=True)
    return chosen
