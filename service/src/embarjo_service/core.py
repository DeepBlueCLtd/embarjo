"""Durable state and shared services: the service's equivalent of mock/src/core.ts.

The catalogue, annotations, registry, jobs and reference-data versions live in
``user.sqlite`` (``store.py``); built data lives in disposable dataset files
(``datafile.py``). One lock guards the state: request handlers and the job thread take it
around every read-modify-save.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import sqlite3
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any, TypeVar

from embarjo_helper.hashing import code_hash
from starlette.concurrency import run_in_threadpool

from . import datafile
from .climatology import (
    SYNTHETIC,
    SYNTHETIC_VERSION,
    Field,
    InvalidClimatology,
    content_hash,
    read_netcdf,
)
from .mapping import MappingEntry, mapping_version, parse_mapping
from .settings import Settings
from .store import Store
from .timeutil import now_iso
from .trace import Trace

CLIMATOLOGY_VERSION = SYNTHETIC_VERSION
#: The scientists' editable mapping copy in the user data folder (FR-17).
MAPPING_COPY = "mapping.csv"
#: Demo models registered on first start (synthetic demo set-up, D-12).
DEFAULT_REGISTERED = ["surface_temp", "front_detector"]

Doc = dict[str, Any]


def resource_root() -> Path:
    """The folder holding ``contracts/reference`` and ``helper/examples`` (repo or release)."""
    env = os.environ.get("EMBARJO_RESOURCES")
    if env:
        return Path(env)
    for p in Path(__file__).resolve().parents:
        if (p / "contracts" / "reference" / "mapping.csv").is_file():
            return p
    raise RuntimeError("cannot find contracts/reference; set EMBARJO_RESOURCES")


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def dataset_id(hashes: list[str]) -> str:
    """FR-03: derived from the sorted set of the trip's source file hashes."""
    return "ds-" + sha256_text("\n".join(sorted(hashes)))[:16]


def dataset_hashes(d: Doc) -> set[str]:
    return {f["hash"] for s in d["files"] for f in s["files"]}


def dataset_key(d: Doc) -> list[str]:
    return sorted(f["hash"] for s in d["files"] for f in s["files"])


def stale_for(
    built_with: str,
    parameters: list[str],
    active: list[tuple[str, list[str]]],
    current: str,
) -> bool:
    """Stale (FR-11, OQ-15): built with another mapping, climatology or format; or with a
    model that has since changed, been disabled or removed; or holding every input of a
    model that has since become active. Other registry changes leave a dataset alone.
    Fingerprints are ``models|map:…|clim:…|fmt:…``; ``models`` joins
    ``name@version#code_hash`` with commas."""
    if built_with == "":
        return False
    built_models, _, built_rest = built_with.partition("|")
    if built_rest != current.partition("|")[2]:
        return True
    built = {k for k in built_models.split(",") if k}
    keys = {k for k, _ in active}
    if any(k not in keys for k in built):
        return True
    have = set(parameters)
    return any(k not in built and all(i in have for i in inputs) for k, inputs in active)


T = TypeVar("T")


class Core:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.lock = threading.RLock()
        self.listeners: list[Callable[[Doc], None]] = []
        self.trace = Trace(settings.verification)
        self.listeners.append(self._trace_job)
        settings.user_data.mkdir(parents=True, exist_ok=True)
        (settings.user_data / "datasets").mkdir(exist_ok=True)
        self.store = Store(settings.user_data / "user.sqlite")
        self.datasets: dict[str, Doc] = self.store.load("datasets")
        self.annotations: dict[str, Doc] = self.store.load("annotations")
        self.pending: dict[str, Doc] = self.store.load("pending")
        m = self.store.get_meta
        self.registry: list[Doc] = m("registry", [])
        self.jobs: list[Doc] = m("jobs", [])
        self.failures: list[Doc] = m("failures", [])
        self.recent: list[str] = m("recent", [])
        self.seq: int = m("seq", 0)
        self.climatology: Doc = m("climatology", {"version": CLIMATOLOGY_VERSION})
        mapping = m("mapping")
        if mapping is None:
            text = (resource_root() / "contracts" / "reference" / "mapping.csv").read_text(
                encoding="utf-8"
            )
            mapping = {"version": mapping_version(text), "text": text}
        self.mapping_doc: Doc = mapping
        self.field: Field | None = None
        self.field_error: str | None = None
        self.load_field()
        self.write_mapping_copy()
        if m("initialised") is None:
            self._first_start()
        self.save()

    # Persistence ------------------------------------------------------------------------

    def save(self) -> None:
        with self.lock:
            self.store.save(
                {
                    "datasets": self.datasets,
                    "annotations": self.annotations,
                    "pending": self.pending,
                },
                {
                    "registry": self.registry,
                    "jobs": [{k: v for k, v in j.items() if k != "_cancel"} for j in self.jobs],
                    "failures": self.failures,
                    "recent": self.recent,
                    "seq": self.seq,
                    "climatology": self.climatology,
                    "mapping": self.mapping_doc,
                    "initialised": True,
                },
            )

    def next_id(self, prefix: str) -> str:
        self.seq += 1
        return f"{prefix}-{_base36(self.seq).rjust(4, '0')}"

    def emit(self, event: Doc) -> None:
        for listener in list(self.listeners):
            listener(event)

    async def offload(self, func: Callable[..., T], *args: Any) -> T:
        """Run blocking work off the event loop: in a thread on the PC, in place where the
        host has no threads (``Settings.threads``)."""
        if self.settings.threads:
            return await run_in_threadpool(func, *args)
        return func(*args)

    def _trace_job(self, event: Doc) -> None:
        """Job state changes for the trace (FR-58): status, progress and queue position."""
        if not self.trace.enabled:
            return
        job = event["job"]
        waiting = [j["jobID"] for j in self.jobs if j["status"] in ("accepted", "queued")]
        self.trace.add(
            "service",
            "job",
            job=job["jobID"],
            process=job["processID"],
            dataset=job.get("dataset"),
            status=job["status"],
            progress=job["progress"],
            message=job["message"],
            stage=event.get("stage"),
            queue_position=waiting.index(job["jobID"]) + 1 if job["jobID"] in waiting else 0,
        )

    # First start ------------------------------------------------------------------------

    def _first_start(self) -> None:
        """Copy the example models into ``models/`` and register the demo ones (D-12)."""
        if not self.settings.seed_models:
            return
        src = resource_root() / "helper" / "examples" / "models"
        dst = self.settings.user_data / "models"
        dst.mkdir(exist_ok=True)
        for f in sorted(src.glob("*.py")):
            if not (dst / f.name).exists():
                shutil.copyfile(f, dst / f.name)
        from embarjo_helper.loader import load_model

        for name in DEFAULT_REGISTERED:
            path = f"models/{name}.py"
            model = load_model(self.model_path(path))
            self.registry.append(self.registry_entry(path, model.descriptor.to_dict()))

    # Reference data ---------------------------------------------------------------------

    def mapping(self) -> dict[str, MappingEntry]:
        return parse_mapping(self.mapping_doc["text"])[0]

    def climatology_path(self) -> Path | None:
        """The installed NetCDF, or None while the synthetic climatology is in use."""
        rel = self.climatology.get("file")
        return self.settings.user_data / rel if rel else None

    def load_field(self) -> None:
        """The field behind the EDR collection. An installed file that is missing, unreadable
        or changed is reported (system-status, EDR 503), never replaced by another field."""
        path = self.climatology_path()
        if path is None:
            self.field, self.field_error = SYNTHETIC, None
            return
        version = str(self.climatology["version"])
        try:
            if not version.endswith("-" + content_hash(path)):
                self.field = None
                self.field_error = (
                    f"installed climatology {path} has changed since it was installed as "
                    f"{version}; install the file again"
                )
                return
            self.field = read_netcdf(path, version=version)
            self.field_error = None
        except (InvalidClimatology, OSError) as e:
            self.field = None
            self.field_error = f"installed climatology {path} cannot be read: {e}"

    def write_mapping_copy(self) -> None:
        """FR-17: put an editable copy of the mapping in force into the user data folder
        if there is none. An existing copy is never overwritten, by start-up or upgrade."""
        copy = self.settings.user_data / MAPPING_COPY
        if not copy.exists():
            copy.write_text(self.mapping_doc["text"], encoding="utf-8", newline="")

    # Models -----------------------------------------------------------------------------

    def model_path(self, path: str) -> Path:
        p = Path(path)
        return p if p.is_absolute() else self.settings.user_data / p

    def registry_entry(self, path: str, descriptor: Doc) -> Doc:
        return {
            "name": descriptor["name"],
            "version": descriptor["version"],
            "path": path,
            "code_hash": code_hash(self.model_path(path)),
            "hash_matches": True,
            "inputs": descriptor["inputs"],
            "outputs": descriptor["outputs"],
            "annotations": descriptor["annotations"],
            "seed": descriptor["seed"],
            "scope": descriptor.get("scope", "pack"),
            "state": "active",
            "registered": now_iso(),
        }

    def hash_matches(self, entry: Doc) -> bool:
        p = self.model_path(entry["path"])
        try:
            return p.is_file() and code_hash(p) == entry["code_hash"]
        except OSError:
            return False

    def registry_view(self) -> list[Doc]:
        return [{**e, "hash_matches": self.hash_matches(e)} for e in self.registry]

    def active_models(self) -> list[Doc]:
        return [e for e in self.registry if e["state"] == "active"]

    def build_fingerprint(self) -> str:
        models = ",".join(
            sorted(f"{e['name']}@{e['version']}#{e['code_hash']}" for e in self.active_models())
        )
        return (
            f"{models}|map:{self.mapping_doc['version']}|clim:{self.climatology['version']}"
            f"|fmt:{datafile.FORMAT_VERSION}"
        )

    def is_stale(self, d: Doc) -> bool:
        if d["status"] in ("building", "deleted_annotations_retained"):
            return False
        return stale_for(
            d["built_with"],
            list(d.get("parameters") or {}),
            [
                (f"{e['name']}@{e['version']}#{e['code_hash']}", list(e["inputs"]))
                for e in self.active_models()
            ],
            self.build_fingerprint(),
        )

    def stale_ids(self) -> list[str]:
        return [d["id"] for d in self.datasets.values() if self.is_stale(d)]

    # Dataset files ----------------------------------------------------------------------

    def data_path(self, dataset: str, variant: str | None = None, pending: bool = False) -> Path:
        base = self.settings.user_data / "datasets"
        if pending:
            return base / f"{dataset}.pending.sqlite"
        if variant:
            return base / f"{dataset}~{variant}.sqlite"
        return base / f"{dataset}.sqlite"

    def reader(self, dataset: str, variant: str | None = None) -> datafile.Reader | None:
        """The dataset file, open for reading; the caller closes it. Nothing is loaded
        until a window is asked for (decision record 0011)."""
        p = self.data_path(dataset, variant)
        if not p.is_file():
            return None
        try:
            return datafile.Reader(p)
        except (datafile.FormatMismatch, sqlite3.DatabaseError, KeyError):
            return None  # unknown format: the dataset shows stale and offers a rebuild

    def drop_data(self, path: Path) -> None:
        path.unlink(missing_ok=True)

    def free_disk(self) -> int:
        override = os.environ.get("EMBARJO_FREE_DISK")
        if override:
            return int(override)
        return shutil.disk_usage(self.settings.user_data).free

    # Annotations ------------------------------------------------------------------------

    def is_orphaned(self, a: Doc) -> bool:
        """FR-03: orphaned when no live dataset holds every hash in the annotation's key."""
        key = set(a["dataset_key"])
        return not any(
            d["status"] not in ("deleted_annotations_retained", "building")
            and key <= dataset_hashes(d)
            for d in self.datasets.values()
        )

    def dataset_for_key(self, key: list[str]) -> Doc | None:
        k = set(key)
        for d in self.datasets.values():
            if d["status"] != "deleted_annotations_retained" and k <= dataset_hashes(d):
                return d
        return None

    def remember_folder(self, folder: str) -> None:
        self.recent = [folder, *[f for f in self.recent if f != folder]][:10]


def _base36(n: int) -> str:
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = ""
    while True:
        n, r = divmod(n, 36)
        out = digits[r] + out
        if n == 0:
            return out
