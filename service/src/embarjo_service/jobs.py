"""The job layer (FR-09, FR-10, FR-25, contract §4): one build at a time, a queue, cancel,
pending keep/discard, hang detection and recovery after a restart.

Each build runs in a ``build_worker`` process. The job thread reads its JSON lines: it
updates progress, kills the worker on cancel, and when a model stops making progress for
the hang limit it kills the worker and restarts the build with that model marked failed
(hung). Builds commit only at the end, so a cancelled, failed or killed build leaves the
previous version intact.
"""

from __future__ import annotations

import json
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

from . import datafile
from .core import Core, dataset_key
from .timeutil import from_iso, now_iso, to_iso

Doc = dict[str, Any]

BUILD_PROCESSES = {
    "trip-import": "import",
    "dataset-rebuild": "rebuild",
    "cold-start-run": "cold-start",
}
ACTIVE = ("running", "queued", "accepted")


class Cancelled(Exception):
    pass


class BuildFailed(Exception):
    pass


def job_doc(job: Doc) -> Doc:
    info = {k: v for k, v in job.items() if k not in ("inputs", "_cancel")}
    return {
        **info,
        "type": "process",
        "links": [
            {"href": f"/jobs/{job['jobID']}", "rel": "self"},
            {"href": f"/jobs/{job['jobID']}/results", "rel": "results"},
        ],
    }


class JobEngine:
    def __init__(self, core: Core) -> None:
        self.core = core
        self.wake = threading.Event()
        self.stopping = False
        self.busy = False
        self.thread = threading.Thread(target=self._loop, name="embarjo-jobs", daemon=True)

    # Queue ------------------------------------------------------------------------------

    def start(self) -> None:
        self.recover()
        self.thread.start()

    def stop(self) -> None:
        self.stopping = True
        for j in self.core.jobs:
            if j["status"] == "running":
                j["_cancel"] = True
        self.wake.set()
        self.thread.join(timeout=10)

    def recover(self) -> None:
        """After a restart, a job that was running was interrupted (crash recovery)."""
        core = self.core
        with core.lock:
            for job in core.jobs:
                if job["status"] in ("running", "accepted"):
                    job["status"] = "failed"
                    job["message"] = (
                        "interrupted by a restart; the previous dataset version is unchanged"
                    )
                    job["finished"] = now_iso()
                    d = core.datasets.get(job.get("dataset") or "")
                    if d and d["status"] == "building":
                        d["status"] = "failed"
            for p in (core.settings.user_data / "datasets").glob("*.next.sqlite*"):
                p.unlink(missing_ok=True)
            for p in (core.settings.user_data / "datasets").glob("*.part"):
                p.unlink(missing_ok=True)
            core.save()

    def get(self, job_id: str) -> Doc | None:
        return next((j for j in self.core.jobs if j["jobID"] == job_id), None)

    def active(self) -> list[Doc]:
        return [j for j in self.core.jobs if j["status"] in ACTIVE]

    def running_job(self) -> Doc | None:
        return next((j for j in self.core.jobs if j["status"] == "running"), None)

    def job_for(self, dataset: str) -> Doc | None:
        return next((j for j in self.active() if j.get("dataset") == dataset), None)

    def submit(self, process_id: str, dataset: str, inputs: Doc) -> Doc:
        core = self.core
        with core.lock:
            d = core.datasets.get(dataset)
            busy = bool(self.active()) or bool(d and d.get("pending_resolution"))
            job: Doc = {
                "jobID": core.next_id("job"),
                "processID": process_id,
                "status": "queued" if busy else "accepted",
                "progress": 0,
                "message": "queued behind the running build" if busy else "accepted",
                "created": now_iso(),
                "started": None,
                "finished": None,
                "dataset": dataset,
                "inputs": inputs,
            }
            core.jobs.append(job)
            core.jobs = core.jobs[-200:]
            core.save()
        core.emit({"type": "job", "job": job})
        self.wake.set()
        return job

    def cancel(self, job_id: str) -> Doc | None:
        core = self.core
        with core.lock:
            job = self.get(job_id)
            if job is None:
                return None
            if job["status"] in ("queued", "accepted"):
                self._finish(job, "dismissed", "cancelled before it started")
                self._cleanup_cancelled_first_import(job)
                core.save()
            elif job["status"] == "running":
                job["_cancel"] = True
            return job

    def idle(self, timeout: float = 600) -> None:
        """Wait until no job is running or runnable (tests)."""
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            with self.core.lock:
                runnable = [
                    j
                    for j in self.active()
                    if not self.core.datasets.get(j.get("dataset") or "", {}).get(
                        "pending_resolution"
                    )
                ]
            if not runnable and not self.busy:
                return
            time.sleep(0.02)
        raise TimeoutError("jobs did not finish")

    def _next(self) -> Doc | None:
        for j in self.core.jobs:
            d = self.core.datasets.get(j.get("dataset") or "")
            if j["status"] in ("queued", "accepted") and not (d and d.get("pending_resolution")):
                return j
        return None

    def _loop(self) -> None:
        while not self.stopping:
            with self.core.lock:
                job = self._next()
                if job:
                    self.busy = True
            if job is None:
                self.wake.wait(0.5)
                self.wake.clear()
                continue
            try:
                self._run(job)
            finally:
                self.busy = False

    def _finish(self, job: Doc, status: str, message: str) -> None:
        job["status"] = status
        job["message"] = message
        job["finished"] = now_iso()
        if status == "successful":
            job["progress"] = 100
        self.core.emit({"type": "job", "job": job})

    def _cleanup_cancelled_first_import(self, job: Doc) -> None:
        d = self.core.datasets.get(job.get("dataset") or "")
        if d and d["status"] == "building" and d["built_with"] == "":
            del self.core.datasets[d["id"]]

    # One build --------------------------------------------------------------------------

    def _run(self, job: Doc) -> None:
        core = self.core
        with core.lock:
            job["status"] = "running"
            job["started"] = now_iso()
            job["message"] = "starting"
            core.save()
            fingerprint = core.build_fingerprint()
            dataset = core.datasets.get(job["dataset"])
        core.emit({"type": "job", "job": job})
        try:
            if dataset is None:
                raise BuildFailed(f"dataset {job['dataset']} no longer exists")
            if job["processID"] == "cold-start-run":
                self._run_cold_start(job, dataset)
            else:
                with core.lock:
                    if dataset["built_with"] != "":
                        self.check_sources(dataset)
                out = core.data_path(dataset["id"]).with_suffix(".next.sqlite")
                spec = self._spec("build", out, folder=dataset["source_folder"])
                result = self._worker(job, spec)
                with core.lock:
                    self._commit(job, dataset, result, out, fingerprint)
        except Cancelled:
            with core.lock:
                self._finish(
                    job, "dismissed", "cancelled; the previous dataset version is unchanged"
                )
                self._cleanup_cancelled_first_import(job)
        except BuildFailed as e:
            with core.lock:
                self._finish(job, "failed", str(e))
                if dataset is not None and dataset["built_with"] == "":
                    dataset["status"] = "failed"
        except Exception as e:  # never let the job thread die
            with core.lock:
                self._finish(job, "failed", f"{type(e).__name__}: {e}")
                if dataset is not None and dataset["built_with"] == "":
                    dataset["status"] = "failed"
        with core.lock:
            core.save()

    def _spec(self, kind: str, out: Path | None, **extra: Any) -> Doc:
        core = self.core
        with core.lock:
            models = [
                {**e, "abs_path": str(core.model_path(e["path"]))} for e in core.active_models()
            ]
            for e in models:
                if not core.hash_matches(e):
                    raise BuildFailed(
                        f"model {e['name']} changed since registration; re-register or revert"
                    )
            return {
                "kind": kind,
                "out": str(out) if out else None,
                "models": models,
                "exclude": {},
                "mapping_text": core.mapping_doc["text"],
                "climatology_version": core.climatology["version"],
                # FR-27: models read climatology through this service's EDR collection.
                "edr_url": core.settings.climatology_url,
                "min_free_disk": core.settings.min_free_disk,
                **extra,
            }

    def _worker(self, job: Doc | None, spec: Doc) -> Doc:
        """Run the build worker; restart without a hung model (FR-25)."""
        hang = self.core.settings.hang_seconds
        out = Path(spec["out"]) if spec.get("out") else None
        log = self.core.settings.user_data / "logs"
        log.mkdir(exist_ok=True)
        while True:
            with open(log / "build-worker.log", "a", encoding="utf-8") as err:
                proc = subprocess.Popen(
                    [sys.executable, "-m", "embarjo_service.build_worker"],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=err,
                    text=True,
                    encoding="utf-8",
                )
                assert proc.stdin is not None and proc.stdout is not None
                proc.stdin.write(json.dumps(spec))
                proc.stdin.close()
                lines: queue.Queue[str | None] = queue.Queue()
                stdout = proc.stdout

                def read(stream: Any = stdout, sink: queue.Queue[str | None] = lines) -> None:
                    for line in stream:
                        sink.put(line)
                    sink.put(None)

                threading.Thread(target=read, daemon=True).start()
                current: str | None = None
                last = time.monotonic()
                hung: str | None = None
                try:
                    while True:
                        if job is not None and job.get("_cancel"):
                            proc.kill()
                            raise Cancelled()
                        if current and time.monotonic() - last > hang:
                            hung = current
                            proc.kill()
                            break
                        try:
                            raw = lines.get(timeout=0.1)
                        except queue.Empty:
                            continue
                        if raw is None:
                            proc.wait()
                            code = proc.returncode
                            raise BuildFailed(
                                f"the build worker stopped unexpectedly (exit code {code})"
                            )
                        msg = json.loads(raw)
                        if "beat" in msg:
                            current = msg["beat"] if msg["phase"] == "start" else None
                            last = time.monotonic()
                        elif "progress" in msg and job is not None:
                            with self.core.lock:
                                job["progress"] = msg["progress"]
                                job["message"] = msg["message"]
                            self.core.emit({"type": "progress", "job": job, "stage": msg["stage"]})
                        elif "result" in msg:
                            proc.wait()
                            return dict(msg["result"])
                        elif "error" in msg:
                            proc.wait()
                            raise BuildFailed(msg["error"])
                except BaseException:
                    if proc.poll() is None:
                        proc.kill()
                    if out is not None:
                        _remove_partial(out)
                    raise
            proc.wait()
            if out is not None:
                _remove_partial(out)
            spec["exclude"][hung] = f"model {hung} made no progress for {hang:g} s (hung)"

    def check_sources(self, d: Doc) -> None:
        """FR-07: rebuilds read the source files, which must be present and unchanged."""
        folder = Path(d["source_folder"])
        present = {p.name for p in folder.iterdir()} if folder.is_dir() else set()
        missing = [f["name"] for s in d["files"] for f in s["files"] if f["name"] not in present]
        if missing:
            d["sources_present"] = False
            raise BuildFailed(
                f"rebuild refused: source files missing or changed: {', '.join(missing)}"
            )

    def _commit(self, job: Doc, d: Doc, result: Doc, out: Path, fingerprint: str) -> None:
        core = self.core
        record = result["record"]
        ids = {f["hash"] for s in record["files"] for f in s["files"]}
        if d["files"] and not all(f["hash"] in ids for s in d["files"] for f in s["files"]):
            d["sources_present"] = False
            _remove_partial(out)
            raise BuildFailed("rebuild refused: source files changed since import (hash mismatch)")
        outcomes = result["outcomes"]
        for f in [o for o in outcomes if o["outcome"] == "failed"]:
            core.failures.insert(
                0,
                {
                    "dataset": d["id"],
                    "model": f["name"],
                    "message": f["message"] or "",
                    "time": now_iso(),
                },
            )
        core.failures = core.failures[:50]
        failures = [o for o in outcomes if o["outcome"] != "ok"]
        if not failures:
            self.install(d, out, result, fingerprint, "ready")
            self._finish(job, "successful", "dataset ready")
            return
        # FR-10: hold the partial build until the analyst keeps or discards it.
        pending = core.data_path(d["id"], pending=True)
        core.drop_data(pending)
        out.replace(pending)
        core.pending[d["id"]] = {"result": result, "fingerprint": fingerprint}
        d["pending_resolution"] = True
        names = ", ".join(f"{f['name']} ({f['outcome']})" for f in failures)
        self._finish(
            job, "successful", f"build finished with model failures: {names}; keep or discard"
        )

    def install(self, d: Doc, src: Path, result: Doc, fingerprint: str, status: str) -> None:
        core = self.core
        target = core.data_path(d["id"])
        core.cache.drop(target)
        src.replace(target)
        d.update(result["record"])
        d["format_version"] = datafile.FORMAT_VERSION
        d["climatology_version"] = core.climatology["version"]
        d["mapping_version"] = core.mapping_doc["version"]
        d["status"] = status
        d["pending_resolution"] = False
        d["sources_present"] = True
        d["built_with"] = fingerprint
        # Variants are removed when their dataset is rebuilt (FR-28).
        for v in d["variants"]:
            core.drop_data(core.data_path(d["id"], v["id"]))
        d["variants"] = []
        replace_model_annotations(core, d, result["annotations"], None)

    def resolve(self, d: Doc, choice: str) -> None:
        """build-resolve (FR-10)."""
        core = self.core
        pending = core.pending.pop(d["id"], None)
        path = core.data_path(d["id"], pending=True)
        if choice == "keep" and pending and path.is_file():
            self.install(d, path, pending["result"], pending["fingerprint"], "partial")
        elif choice == "discard" and d["built_with"] == "":
            del core.datasets[d["id"]]
        d["pending_resolution"] = False
        core.drop_data(path)
        core.save()
        self.wake.set()

    def _run_cold_start(self, job: Doc, d: Doc) -> None:
        core = self.core
        base = core.data_path(d["id"])
        if not base.is_file():
            raise BuildFailed("the dataset has no built version to start from")
        inputs = job["inputs"]
        start = from_iso(inputs["start_time"])
        end = from_iso(inputs["window"][1])
        with core.lock:
            vid = core.next_id("var")
        out = core.data_path(d["id"], vid)
        spec = self._spec(
            "variant", out, base=str(base), start=start, end=end, params=d["parameters"]
        )
        result = self._worker(job, spec)
        with core.lock:
            d["variants"].append(
                {
                    "id": vid,
                    "label": inputs["label"],
                    "start_time": to_iso(start),
                    "window": [to_iso(start), to_iso(end)],
                    "created": now_iso(),
                }
            )
            replace_model_annotations(core, d, result["annotations"], vid)
            job["inputs"]["variant"] = vid
            failed = [o["name"] for o in result["outcomes"] if o["outcome"] != "ok"]
            message = f"variant {vid} created"
            if failed:
                message += f"; models not run: {', '.join(failed)}"
            self._finish(job, "successful", message)

    def trial(self, models: list[Doc]) -> list[Doc]:
        """Registration trial run (FR-20) in a worker, never in the service process."""
        core = self.core
        spec = {
            "kind": "trial",
            "out": None,
            "models": [{**e, "abs_path": str(core.model_path(e["path"]))} for e in models],
            "exclude": {},
            "mapping_text": core.mapping_doc["text"],
            "climatology_version": core.climatology["version"],
            "edr_url": core.settings.climatology_url,
        }
        try:
            return list(self._worker(None, spec)["outcomes"])
        except BuildFailed as e:
            return [{"name": m["name"], "outcome": "failed", "message": str(e)} for m in models]


def _remove_partial(out: Path) -> None:
    for p in (out, out.with_suffix(".part")):
        p.unlink(missing_ok=True)


def replace_model_annotations(
    core: Core, d: Doc, annotations: list[Doc], variant: str | None
) -> None:
    """Model annotations are regenerated on rebuild (FR-47)."""
    key = dataset_key(d)
    for aid in [
        aid
        for aid, a in core.annotations.items()
        if a["source"] == "model" and a["variant"] == variant and a["dataset_key"] == key
    ]:
        del core.annotations[aid]
    now = now_iso()
    for a in annotations:
        aid = core.next_id("ann")
        core.annotations[aid] = {
            "id": aid,
            "dataset_key": key,
            "variant": variant,
            "time_start": to_iso(a["time_start"]),
            "time_end": to_iso(a["time_end"]),
            "geometry": a["geometry"],
            "note": a["note"],
            "tags": [],
            "source": "model",
            "model": a["model"],
            "model_version": a["model_version"],
            # The pack a per-pack model saw; None for a multi-pack model (FR-47).
            "pack": a.get("pack"),
            "created": now,
            "modified": now,
        }
