"""Time one import on the real service (docs/spikes/import-performance.md).

    uv run python tools/perf/time_import.py <trip-folder> <work-dir> [--port 8799]

Starts the service on a fresh user data folder, imports the trip through the contract's
`trip-import` process, and records: seconds per build stage (from the job's progress
messages), the build worker's and the service's peak memory (Linux, from /proc), the
dataset file size, and how long the first and second questions about the new dataset
take. Prints one JSON document. SYNTHETIC data only.
"""

from __future__ import annotations

import argparse
import itertools
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

POLL = 0.25


def call(base: str, method: str, path: str, body: Any = None, timeout: float = 3600) -> Any:
    data = json.dumps(body).encode() if body is not None else None
    headers = {"content-type": "application/json", "prefer": "respond-async"}
    req = urllib.request.Request(base + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            raw = res.read()
            return res.headers, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{method} {path} answered {e.code}: {e.read()[:500]!r}") from e


def rss_mb(pid: int) -> float:
    try:
        for line in Path(f"/proc/{pid}/status").read_text().splitlines():
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) / 1024
    except OSError:
        pass
    return 0.0


def workers() -> list[int]:
    out = []
    for p in Path("/proc").iterdir():
        if p.name.isdigit():
            try:
                if b"embarjo_service.build_worker" in (p / "cmdline").read_bytes():
                    out.append(int(p.name))
            except OSError:
                pass
    return out


def service_pid(port: int) -> int:
    for p in Path("/proc").iterdir():
        if p.name.isdigit():
            try:
                cmd = (p / "cmdline").read_bytes()
                env = (p / "environ").read_bytes()
            except OSError:
                continue
            if (
                b"embarjo-service" in cmd
                and f"EMBARJO_PORT={port}".encode() in env
                and (b"python" in cmd.split(b"\0")[0])
            ):
                return int(p.name)
    return 0


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("trip", type=Path)
    ap.add_argument("work", type=Path)
    ap.add_argument("--port", type=int, default=8799)
    args = ap.parse_args()
    user = args.work / "user"
    shutil.rmtree(user, ignore_errors=True)
    user.mkdir(parents=True)
    env = {
        **os.environ,
        "EMBARJO_USER_DATA": str(user),
        "EMBARJO_DATA_ROOTS": str(args.trip.parent),
        "EMBARJO_PORT": str(args.port),
    }
    base = f"http://127.0.0.1:{args.port}"
    log = open(args.work / "service.log", "w")  # noqa: SIM115
    svc = subprocess.Popen(["uv", "run", "embarjo-service"], env=env, stdout=log, stderr=log)
    out: dict[str, Any] = {"trip": str(args.trip)}
    try:
        for _ in range(240):
            try:
                urllib.request.urlopen(base + "/", timeout=2).read()
                break
            except OSError:
                time.sleep(0.25)
        else:
            raise SystemExit("service did not start")
        spid = service_pid(args.port)
        t0 = time.monotonic()
        headers, _ = call(
            base,
            "POST",
            "/processes/trip-import/execution",
            {"inputs": {"folder": str(args.trip), "label": "Timing trip (synthetic)"}},
        )
        job_path = headers["location"]
        stages: list[dict[str, Any]] = []
        peak_worker = peak_service = 0.0
        stage_peak: dict[str, float] = {}
        job: dict[str, Any] = {}
        while True:
            _, job = call(base, "GET", job_path)
            now = time.monotonic() - t0
            label = str(job.get("message") or job["status"])
            if label.startswith("Models: chunk"):
                label = "Running models"
            if not stages or stages[-1]["stage"] != label:
                stages.append({"stage": label, "at": round(now, 1)})
            w = sum(rss_mb(p) for p in workers())
            peak_worker = max(peak_worker, w)
            stage_peak[label] = max(stage_peak.get(label, 0.0), w)
            peak_service = max(peak_service, rss_mb(spid))
            if job["status"] in ("successful", "failed", "dismissed"):
                break
            time.sleep(POLL)
        total = time.monotonic() - t0
        for a, b in itertools.pairwise(stages):
            a["seconds"] = round(b["at"] - a["at"], 1)
            a["worker_peak_mb"] = round(stage_peak.get(a["stage"], 0))
        out.update(
            status=job["status"],
            message=job.get("message"),
            import_seconds=round(total, 1),
            stages=stages[:-1],
            worker_peak_mb=round(peak_worker),
            service_peak_mb_during_import=round(peak_service),
        )
        files = list((user / "datasets").glob("*")) if (user / "datasets").is_dir() else []
        out["dataset_file_mb"] = round(sum(f.stat().st_size for f in files) / 1e6, 1)
        out["source_mb"] = round(sum(f.stat().st_size for f in args.trip.glob("*.csv")) / 1e6, 1)
        if job["status"] == "successful":
            ds = job["dataset"]
            _, d = call(base, "GET", f"/collections/datasets/items/{ds}")
            props = d["properties"]
            out["rows"] = sum(p["rows"] for p in props.get("packs", []))
            q = f"/collections/observations-1h/items?dataset={ds}&limit=100"
            for name in ("first_question_seconds", "second_question_seconds"):
                t = time.monotonic()
                call(base, "GET", q)
                out[name] = round(time.monotonic() - t, 2)
            out["service_mb_after_first_question"] = round(rss_mb(spid))
    finally:
        svc.terminate()
        try:
            svc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            svc.kill()
        for p in workers():
            os.kill(p, 9)
    json.dump(out, sys.stdout, indent=2)
    print()


if __name__ == "__main__":
    main()
