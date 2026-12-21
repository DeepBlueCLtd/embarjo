"""Processes and jobs (contract §4). Mirrors mock/src/routes/processes.ts."""

from __future__ import annotations

import asyncio
import os
import shutil
from pathlib import Path
from typing import Any

from embarjo_helper.descriptor import BASE_UNITS, Descriptor, check_descriptor, order_models
from embarjo_helper.naming import derived_name
from starlette.requests import Request
from starlette.responses import Response

from ..build_worker import estimate_size
from ..climatology import InvalidClimatology, expected_variables, mapping_problems, read_netcdf
from ..core import Core, dataset_id
from ..errors import ApiError
from ..ingest import combine_packs, file_hash, parse_trip, trip_files, trip_shape_problem
from ..jobs import JobEngine, job_doc
from ..mapping import mapping_version, parse_mapping
from ..timeutil import from_iso, now_iso
from ..web import Routes, json_response, read_json

Doc = dict[str, Any]

ANALYST_PROCESSES = [
    "fs-list", "trip-preview", "trip-import", "dataset-rebuild", "build-resolve",
    "dataset-delete", "dataset-relabel", "cold-start-run", "variant-delete",
    "tags-rename", "tags-merge", "system-status",
]  # fmt: skip
COMMAND_LINE_PROCESSES = [
    "model-register", "model-disable", "model-enable", "model-remove", "model-revert",
    "climatology-install", "mapping-update",
]  # fmt: skip
ASYNC_PROCESSES = ["trip-import", "dataset-rebuild", "cold-start-run"]
ALL = ANALYST_PROCESSES + COMMAND_LINE_PROCESSES
REQUIRED = ["name", "version", "inputs", "outputs", "annotations", "seed"]


def _string(inputs: Doc, key: str) -> str:
    v = inputs.get(key)
    if not isinstance(v, str) or not v.strip():
        raise ApiError(400, "InvalidInput", f'input "{key}" is required')
    return v


def _description(pid: str) -> Doc:
    return {
        "id": pid,
        "version": "1.0.0",
        "jobControlOptions": ["async-execute"] if pid in ASYNC_PROCESSES else ["sync-execute"],
        "links": [{"href": f"/processes/{pid}", "rel": "self"}],
    }


def existing_spelling(annotations: list[Doc], to: str, src: set[str]) -> str:
    """The spelling a rename or merge writes (OQ-20): if another tag already has ``to``'s
    letters in another case, its spelling (the most used, ties in code point order);
    otherwise ``to`` as given."""
    if to.lower() in src:
        return to
    uses: dict[str, int] = {}
    for a in annotations:
        for t in a["tags"]:
            if t.lower() == to.lower():
                uses[t] = uses.get(t, 0) + 1
    if not uses:
        return to
    return min(uses, key=lambda t: (-uses[t], t))


class Processes:
    def __init__(self, core: Core, jobs: JobEngine) -> None:
        self.core = core
        self.jobs = jobs

    # Files ------------------------------------------------------------------------------

    def roots(self) -> list[Path]:
        """The configured data folders: starting points, not limits (FR-01)."""
        return [p.resolve() for p in self.core.settings.data_roots]

    @staticmethod
    def drives() -> list[Path]:
        """The PC's filesystem anchors: drive letters on Windows, ``/`` elsewhere (FR-01)."""
        listdrives = getattr(os, "listdrives", None)  # Windows, Python 3.12+
        if listdrives is not None:
            return [Path(d) for d in listdrives()]
        return [Path(Path.cwd().anchor)]

    @staticmethod
    def folder(raw: str) -> Path:
        """Any folder on the PC (FR-01); the local-request guard (NFR-11) protects it."""
        return Path(raw).expanduser().resolve()

    def trip_folder(self, raw: str) -> Path:
        p = self.folder(raw)
        if not p.is_dir() or not trip_files(p):
            raise ApiError(400, "NotATripFolder", f"{p} holds no trip files")
        return p

    def fs_list(self, inputs: Doc) -> Doc:
        raw = inputs.get("path")
        roots = self.roots()
        listing: Doc = {
            "roots": [str(r) for r in roots],
            "drives": [str(d) for d in self.drives()],
            "recent": self.core.recent,
        }
        if not isinstance(raw, str) or not raw.strip():
            entries = [{"name": r.name or str(r), "path": str(r), "kind": "folder"} for r in roots]
            return {"path": None, "parent": None, "entries": entries, **listing}
        p = self.folder(raw)
        if not p.is_dir():
            raise ApiError(404, "NotFound", f"{p} does not exist")
        folders: list[Doc] = []
        files: list[Doc] = []
        try:
            children = sorted(p.iterdir(), key=lambda x: x.name.lower())
        except PermissionError as e:
            raise ApiError(403, "NotReadable", f"{p} cannot be read") from e
        for c in children:
            if c.name.startswith("."):
                continue
            try:
                if c.is_dir():
                    folders.append({"name": c.name, "path": str(c), "kind": "folder"})
                elif c.is_file():
                    size = c.stat().st_size
                    files.append({"name": c.name, "path": str(c), "kind": "file", "size": size})
            except OSError:
                continue  # an entry that cannot be inspected is left out
        parent = str(p.parent) if p.parent != p else None
        return {"path": str(p), "parent": parent, "entries": folders + files, **listing}

    @staticmethod
    def check_shape(folder: Path) -> None:
        problem = trip_shape_problem(trip_files(folder))
        if problem:
            raise ApiError(400, problem[0], problem[1])

    def imported_as(self, folder: Path) -> Doc | None:
        """The dataset this folder's file set is already imported as, found from the file
        hashes alone (FR-03); none for a new file set or a deleted dataset."""
        did = dataset_id([file_hash(p) for p in trip_files(folder)])
        with self.core.lock:
            existing = self.core.datasets.get(did)
            if existing is None or existing["status"] == "deleted_annotations_retained":
                return None
            return {"id": existing["id"], "status": existing["status"]}

    def preview(self, folder: Path) -> Doc:
        core = self.core
        self.check_shape(folder)
        # An imported file set is answered from its hashes: no row is read (contract §4).
        imported = self.imported_as(folder)
        if imported:
            return {"folder": str(folder), "existing_dataset": imported}
        parsed = parse_trip(folder, core.mapping())
        readings = combine_packs(parsed.packs)
        hashes = [f["hash"] for p in parsed.packs for f in p.files]
        with core.lock:
            existing = core.datasets.get(dataset_id(hashes))
        estimated = estimate_size(len(readings.time), len(readings.numeric) + 8)
        free = core.free_disk()
        spans = {s["id"]: s for s in readings.spans}
        return {
            "folder": str(folder),
            "packs": [
                {
                    "id": p.pack,
                    "files": [f["name"] for f in p.files],
                    "time_start": spans[p.pack]["time_start"],
                    "time_end": spans[p.pack]["time_end"],
                    "rows": spans[p.pack]["rows"],
                }
                for p in parsed.packs
            ],
            "boundaries": parsed.boundaries,
            "dropped_repeats": parsed.dropped,
            "quarantined": parsed.quarantined,
            "estimated_size_bytes": estimated,
            "free_disk_bytes": free,
            # Warn when the import would leave less than the minimum free (FR-09, OQ-11).
            "low_disk_warning": free - estimated < core.settings.min_free_disk,
            "existing_dataset": (
                {"id": existing["id"], "status": existing["status"]} if existing else None
            ),
        }

    # Async ------------------------------------------------------------------------------

    def start_async(self, pid: str, inputs: Doc) -> Doc | tuple[Doc]:
        core = self.core
        if pid == "trip-import":
            folder = self.trip_folder(_string(inputs, "folder"))
            label = _string(inputs, "label")
            self.check_shape(folder)
            did = dataset_id([file_hash(p) for p in trip_files(folder)])
            with core.lock:
                core.remember_folder(str(folder))
                existing = core.datasets.get(did)
                if existing and existing["status"] != "deleted_annotations_retained":
                    on_existing = inputs.get("on_existing")
                    if on_existing == "open":
                        core.save()
                        return ({"dataset": did, "existing": True},)
                    if on_existing != "rebuild":
                        raise ApiError(
                            409,
                            "AlreadyImported",
                            f"this file set is already imported as {did}; "
                            'choose on_existing "open" or "rebuild"',
                        )
                    return self.jobs.submit("dataset-rebuild", did, {"dataset": did})
                # New import, or re-import of a deleted one: retained annotations reattach.
                core.datasets[did] = {
                    "id": did,
                    "label": label,
                    "source_folder": str(folder),
                    "sources_present": True,
                    "files": [],
                    "quarantined": [],
                    "dropped_repeats": [],
                    "time_start": None,
                    "time_end": None,
                    "packs": [],
                    "status": "building",
                    "pending_resolution": False,
                    "models": [],
                    "variants": [],
                    "format_version": "",
                    "climatology_version": "",
                    "mapping_version": "",
                    "size_bytes": 0,
                    "bbox": None,
                    "parameters": {},
                    "built_with": "",
                    "created": existing["created"] if existing else now_iso(),
                }
                core.save()
            return self.jobs.submit(pid, did, {**inputs, "folder": str(folder)})
        with core.lock:
            d = self.dataset(inputs)
            if d["status"] == "deleted_annotations_retained" or (
                d["status"] == "building" and d["built_with"] == ""
            ):
                raise ApiError(409, "NotBuilt", f"dataset {d['id']} has no built version")
            if pid == "dataset-rebuild":
                folder = Path(d["source_folder"])
                present = {p.name for p in folder.iterdir()} if folder.is_dir() else set()
                missing = [
                    f["name"] for s in d["files"] for f in s["files"] if f["name"] not in present
                ]
                if missing:
                    d["sources_present"] = False
                    core.save()
                    raise ApiError(
                        409,
                        "SourcesMissing",
                        f"rebuild refused: source files missing or changed: {', '.join(missing)}",
                    )
                return self.jobs.submit(pid, d["id"], inputs)
        # cold-start-run
        start = _string(inputs, "start_time")
        _string(inputs, "label")
        window = inputs.get("window")
        try:
            ok = isinstance(window, list) and len(window) == 2
            if ok:
                for w in window or []:
                    from_iso(str(w))
            from_iso(start)
        except ValueError:
            ok = False
        if not ok:
            raise ApiError(400, "InvalidInput", "window must be [start, end] UTC timestamps")
        return self.jobs.submit(pid, d["id"], inputs)

    def dataset(self, inputs: Doc) -> Doc:
        did = _string(inputs, "dataset")
        d = self.core.datasets.get(did)
        if d is None:
            raise ApiError(404, "NotFound", f"dataset {did} not found")
        return d

    # Sync -------------------------------------------------------------------------------

    def run_sync(self, pid: str, inputs: Doc) -> Any:
        core = self.core
        if pid == "fs-list":
            return self.fs_list(inputs)
        if pid == "trip-preview":
            return self.preview(self.trip_folder(_string(inputs, "folder")))
        with core.lock:
            return self._locked_sync(pid, inputs)

    def _locked_sync(self, pid: str, inputs: Doc) -> Any:
        core = self.core
        if pid == "build-resolve":
            d = self.dataset(inputs)
            choice = inputs.get("choice")
            if choice not in ("keep", "discard"):
                raise ApiError(400, "InvalidInput", "choice must be keep or discard")
            if not d.get("pending_resolution"):
                raise ApiError(
                    409, "NothingPending", f"dataset {d['id']} has no build awaiting a choice"
                )
            self.jobs.resolve(d, str(choice))
            after = core.datasets.get(d["id"])
            return {"dataset": d["id"], "status": after["status"] if after else "discarded"}
        if pid == "dataset-delete":
            d = self.dataset(inputs)
            if self.jobs.job_for(d["id"]):
                raise ApiError(409, "Busy", f"dataset {d['id']} has a running or queued job")
            core.drop_data(core.data_path(d["id"]))
            for v in d["variants"]:
                core.drop_data(core.data_path(d["id"], v["id"]))
            d["variants"] = []
            d["status"] = "deleted_annotations_retained"
            d["pending_resolution"] = False
            hashes = {f["hash"] for s in d["files"] for f in s["files"]}
            # Model annotations go with the dataset; manual ones are kept (FR-14).
            for aid in [
                aid
                for aid, a in core.annotations.items()
                if a["source"] == "model" and set(a["dataset_key"]) <= hashes
            ]:
                del core.annotations[aid]
            core.save()
            return {"dataset": d["id"], "status": d["status"]}
        if pid == "dataset-relabel":
            d = self.dataset(inputs)
            d["label"] = _string(inputs, "label")
            core.save()
            return {"dataset": d["id"], "label": d["label"]}
        if pid == "variant-delete":
            d = self.dataset(inputs)
            v = _string(inputs, "variant")
            if not any(x["id"] == v for x in d["variants"]):
                raise ApiError(404, "NotFound", f"variant {v} not found")
            d["variants"] = [x for x in d["variants"] if x["id"] != v]
            core.drop_data(core.data_path(d["id"], v))
            for aid in [aid for aid, a in core.annotations.items() if a["variant"] == v]:
                del core.annotations[aid]
            core.save()
            return {"dataset": d["id"], "variants": d["variants"]}
        if pid in ("tags-rename", "tags-merge"):
            to = _string(inputs, "to").strip()
            src = [_string(inputs, "from")] if pid == "tags-rename" else inputs.get("from")
            if not isinstance(src, list) or not src:
                raise ApiError(400, "InvalidInput", "from must list tags")
            lower = {str(f).lower() for f in src}
            to = existing_spelling(list(core.annotations.values()), to, lower)
            for a in core.annotations.values():
                if not any(t.lower() in lower for t in a["tags"]):
                    continue
                kept = [t for t in a["tags"] if t.lower() not in lower and t.lower() != to.lower()]
                a["tags"] = [*kept, to]
                a["modified"] = now_iso()
            core.save()
            counts: dict[str, int] = {}
            for a in core.annotations.values():
                for t in a["tags"]:
                    counts[t] = counts.get(t, 0) + 1
            return {"counts": counts}
        if pid == "system-status":
            running = self.jobs.running_job()
            missing = [
                {"kind": "trip_folder", "path": d["source_folder"], "owner": d["id"]}
                for d in core.datasets.values()
                if d["status"] != "deleted_annotations_retained"
                and not Path(d["source_folder"]).is_dir()
            ]
            missing += [
                {"kind": "script", "path": e["path"], "owner": f"{e['name']}@{e['version']}"}
                for e in core.registry
                if e["state"] != "superseded" and not core.model_path(e["path"]).is_file()
            ]
            clim = core.climatology_path()
            if clim is not None and not clim.is_file():
                missing.append(
                    {"kind": "climatology", "path": str(clim), "owner": core.climatology["version"]}
                )
            return {
                "server_up": True,
                "running_job": job_doc(running) if running else None,
                "queued_jobs": [job_doc(j) for j in self.jobs.active() if j["status"] != "running"],
                "recent_model_failures": core.failures[:10],
                "free_disk_bytes": core.free_disk(),
                "missing_paths": missing,
            }
        if pid in ("model-disable", "model-enable", "model-remove", "model-revert"):
            return self.change_model(pid, inputs)
        if pid == "climatology-install":
            return self.install_climatology(_string(inputs, "path"))
        if pid == "mapping-update":
            text = _string(inputs, "mapping")
            entries, errors = parse_mapping(text)
            if errors:
                return {"ok": False, "errors": errors}
            field = core.field
            if field is None:
                return {"ok": False, "errors": [{"line": 0, "reason": core.field_error}]}
            errors = mapping_problems(entries, text, field)
            if errors:
                return {"ok": False, "errors": errors}
            core.mapping_doc = {"version": mapping_version(text), "text": text}
            core.save()
            return {"ok": True, "version": core.mapping_doc["version"]}
        raise ApiError(400, "NotSync", f"{pid} runs asynchronously")

    # Reference data (FR-16, FR-17) -----------------------------------------------------

    def install_climatology(self, path: str) -> Doc:
        """FR-16: validate a NetCDF against the mapping, keep a copy in the user data folder
        and serve it from now on. A rejected file changes nothing."""
        core = self.core
        if not path.lower().endswith(".nc"):
            return {"ok": False, "reasons": [f"{path} is not a NetCDF file"]}
        src = core.model_path(path)  # relative paths are in the user data folder
        if not src.is_file():
            return {"ok": False, "reasons": [f"no file at {path}"]}
        try:
            field = read_netcdf(src, expected_variables(core.mapping()))
        except InvalidClimatology as e:
            return {"ok": False, "reasons": e.reasons}
        folder = core.settings.user_data / "climatology"
        folder.mkdir(exist_ok=True)
        rel = f"climatology/{field.version}.nc"
        dest = core.settings.user_data / rel
        if not dest.is_file():
            part = dest.with_suffix(".part")
            shutil.copyfile(src, part)
            os.replace(part, dest)
        with core.lock:
            previous = core.climatology_path()
            core.climatology = {
                "version": field.version,
                "file": rel,
                "source": str(src),
                "installed": now_iso(),
            }
            core.field, core.field_error = field, None
            core.save()
        if previous is not None and previous != dest:
            previous.unlink(missing_ok=True)
        return {"ok": True, "version": field.version, "variables": sorted(field.variables)}

    # Registry (FR-19 to FR-21) ----------------------------------------------------------

    async def register_model(self, inputs: Doc) -> Doc:
        """Registration checks, then a trial run on a synthetic chunk in a worker."""
        core = self.core
        path = _string(inputs, "path")
        descriptor = inputs.get("descriptor")
        checks: list[Doc] = []

        def check(name: str, ok: bool, reason: str) -> None:
            checks.append({"check": name, "ok": ok, "reason": None if ok else reason})

        script = core.model_path(path)
        check("script exists", script.is_file(), f"no model script at {path}")
        raw = descriptor if isinstance(descriptor, dict) else {}
        missing = [k for k in REQUIRED if k not in raw]
        check("required fields", not missing, f"descriptor lacks {', '.join(missing)}")
        warnings = (
            [] if path.startswith("models/") else [
                f"{path} is outside models/: not covered by backup or upgrade"
            ]
        )  # fmt: skip
        if not script.is_file() or missing:
            return {"ok": False, "checks": checks, "warnings": warnings}
        problems = check_descriptor(raw)
        check("descriptor fields", not problems, "; ".join(problems))
        if problems:
            return {"ok": False, "checks": checks, "warnings": warnings}
        cand = Descriptor.from_dict(raw)
        with core.lock:
            others = [e for e in core.active_models() if e["name"] != cand.name]
            mapping = core.mapping()
        available = set(mapping)
        for o in others:
            available |= {derived_name(o["name"], x["name"]) for x in o["outputs"]}
        absent = [i for i in cand.inputs if i not in available]
        check("inputs exist", not absent, f"unknown inputs: {', '.join(absent)}")
        units = BASE_UNITS | {m.unit for m in mapping.values()} | {"", "1"}
        bad = [f"{o.name} ({o.unit})" for o in cand.outputs if o.unit not in units]
        check("units known", not bad, f"units not known to the mapping: {', '.join(bad)}")
        taken = {derived_name(o["name"], x["name"]) for o in others for x in o["outputs"]}
        dup = [n for n in cand.derived if n in taken]
        check("no duplicate outputs", not dup, f"duplicate outputs: {', '.join(dup)}")
        try:
            order_models([*(Descriptor.from_dict(_desc(o)) for o in others), cand])
            cycle = None
        except ValueError as e:
            cycle = str(e)
        check("no dependency cycles", cycle is None, cycle or "")
        if any(not c["ok"] for c in checks):
            return {"ok": False, "checks": checks, "warnings": warnings}
        entry = core.registry_entry(path, cand.to_dict())
        outcomes = await self.jobs.trial([*others, entry])
        outcome = next((o for o in outcomes if o["name"] == cand.name), None)
        ok = outcome is not None and outcome["outcome"] == "ok"
        check("trial run", ok, (outcome or {}).get("message") or "trial run failed")
        if not ok:
            return {"ok": False, "checks": checks, "warnings": warnings}
        with core.lock:
            for old in core.registry:
                if old["name"] == entry["name"] and old["state"] != "superseded":
                    old["state"] = "superseded"
            core.registry = [
                x
                for x in core.registry
                if not (x["name"] == entry["name"] and x["version"] == entry["version"])
            ]
            core.registry.append(entry)
            core.save()
            return {
                "ok": True,
                "checks": checks,
                "warnings": warnings,
                "entry": entry,
                "stale": core.stale_ids(),
            }

    def change_model(self, pid: str, inputs: Doc) -> Doc:
        core = self.core
        name = _string(inputs, "name")
        versions = [e for e in core.registry if e["name"] == name]
        if not versions:
            raise ApiError(404, "NotFound", f"model {name} is not registered")
        current = next((e for e in versions if e["state"] != "superseded"), None)
        if pid in ("model-disable", "model-enable"):
            if current is None:
                raise ApiError(409, "NoCurrentVersion", f"model {name} has no current version")
            current["state"] = "disabled" if pid == "model-disable" else "active"
        elif pid == "model-remove":
            core.registry = [e for e in core.registry if e["name"] != name]
        else:
            version = _string(inputs, "version")
            target = next((e for e in versions if e["version"] == version), None)
            if target is None:
                raise ApiError(404, "NotFound", f"model {name} has no registered version {version}")
            for e in versions:
                e["state"] = "superseded"
            target["state"] = "active"
        core.save()
        return {
            "name": name,
            "registry": [e for e in core.registry if e["name"] == name],
            "stale": core.stale_ids(),
        }


def _desc(entry: Doc) -> Doc:
    return {k: entry[k] for k in REQUIRED}


def register(r: Routes, core: Core, jobs: JobEngine) -> None:
    procs = Processes(core, jobs)

    @r.get("/processes")
    async def processes(_req: Request) -> Response:
        return json_response({"processes": [_description(p) for p in ALL], "links": []})

    @r.get("/processes/{id}")
    async def process(req: Request) -> Response:
        pid = req.path_params["id"]
        if pid not in ALL:
            raise ApiError(404, "NoSuchProcess", f"process {pid} not found")
        return json_response({k: v for k, v in _description(pid).items() if k != "links"})

    @r.route("POST", "/processes/{id}/execution")
    async def execute(req: Request) -> Response:
        pid = req.path_params["id"]
        if pid not in ALL:
            raise ApiError(404, "NoSuchProcess", f"process {pid} not found")
        body = await read_json(req)
        inputs = body.get("inputs") if isinstance(body, dict) else None
        inputs = inputs if isinstance(inputs, dict) else {}
        # FR-20: registry and reference-data processes are for the command-line tool only.
        if pid in COMMAND_LINE_PROCESSES and req.headers.get("origin") is not None:
            raise ApiError(
                403, "CommandLineOnly", f"{pid} is called only by the helper's command-line tool"
            )
        if pid in ASYNC_PROCESSES:
            job = await core.offload(procs.start_async, pid, inputs)
            if isinstance(job, tuple):
                return json_response(job[0], 200)
            return json_response(job_doc(job), 201, {"location": f"/jobs/{job['jobID']}"})
        if pid == "model-register":
            # The trial run awaits a build worker: a loop of its own in a thread on the
            # PC, the service's loop where there are no threads.
            if not core.settings.threads:
                return json_response(await procs.register_model(inputs))
            return json_response(
                await core.offload(lambda: asyncio.run(procs.register_model(inputs)))
            )
        return json_response(await core.offload(procs.run_sync, pid, inputs))

    @r.get("/jobs")
    async def jobs_list(_req: Request) -> Response:
        with core.lock:
            return json_response({"jobs": [job_doc(j) for j in core.jobs], "links": []})

    def get_job(jid: str) -> Doc:
        job = jobs.get(jid)
        if job is None:
            raise ApiError(404, "NoSuchJob", f"job {jid} not found")
        return job

    @r.get("/jobs/{id}")
    async def job(req: Request) -> Response:
        with core.lock:
            return json_response(job_doc(get_job(req.path_params["id"])))

    @r.get("/jobs/{id}/results")
    async def results(req: Request) -> Response:
        with core.lock:
            j = get_job(req.path_params["id"])
            if j["status"] != "successful":
                raise ApiError(404, "ResultNotReady", f"job {j['jobID']} is {j['status']}")
            variant = j["inputs"].get("variant")
            out = {"dataset": j["dataset"]}
            if variant:
                out["variant"] = variant
            return json_response(out)

    @r.route("DELETE", "/jobs/{id}")
    async def cancel(req: Request) -> Response:
        jid = req.path_params["id"]
        j = jobs.cancel(jid)
        if j is None:
            raise ApiError(404, "NoSuchJob", f"job {jid} not found")
        with core.lock:
            return json_response(job_doc(j))
