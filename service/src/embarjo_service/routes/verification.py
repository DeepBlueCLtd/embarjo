"""The verification extension (FR-58, contract §9): the trace event stream and the
read-only inspect routes. Registered only when the service was started with the
verification setting; otherwise these paths do not exist.

Every inspect route is read-only and confined to the listed roots: the user data folder,
the configured trip folders and the source folder of each catalogued trip.
"""

from __future__ import annotations

import hashlib
import sqlite3
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote

from starlette.requests import Request
from starlette.responses import Response

from ..core import Core
from ..errors import ApiError, bad_request
from ..trace import MAX_WAIT, PAGE
from ..web import Routes, json_response, read_json

Doc = dict[str, Any]

#: Most bytes of a text file returned by one read.
FILE_LIMIT = 1_048_576
FILE_DEFAULT = 65_536
#: Most rows returned by one query.
SQL_LIMIT = 1000
#: A query running longer than this is stopped.
SQL_SECONDS = 5.0
#: Most cells in a NetCDF slice.
SLICE_CELLS = 100_000
SQLITE_MAGIC = b"SQLite format 3\x00"


def roots(core: Core) -> list[Doc]:
    with core.lock:
        out: list[Doc] = [
            {"id": "user", "label": "User data folder", "path": str(core.settings.user_data)}
        ]
        for i, p in enumerate(core.settings.data_roots, start=1):
            out.append({"id": f"trips-{i}", "label": "Trip folder", "path": str(p)})
        for d in sorted(core.datasets.values(), key=lambda d: str(d["id"])):
            if d.get("source_folder"):
                out.append(
                    {
                        "id": f"dataset-{d['id']}",
                        "label": f"Source files of {d['label']}",
                        "path": d["source_folder"],
                    }
                )
        return out


def locate(core: Core, root: str | None, path: str | None) -> Path:
    """The file or folder at ``path`` inside ``root``; never anything outside it."""
    base = next((Path(r["path"]) for r in roots(core) if r["id"] == root), None)
    if base is None:
        raise ApiError(404, "NoSuchRoot", f"no inspect root {root}")
    base = base.resolve()
    target = (base / (path or "")).resolve()
    if not target.is_relative_to(base):
        raise bad_request(f"{path} is outside the root {root}", "OutsideRoot")
    if not target.exists():
        raise ApiError(404, "NoSuchFile", f"no file {path} in {root}")
    return target


def _file(core: Core, root: str | None, path: str | None) -> Path:
    target = locate(core, root, path)
    if not target.is_file():
        raise bad_request(f"{path} is a folder", "NotAFile")
    return target


def _int(req: Request, name: str, default: int, low: int, high: int) -> int:
    raw = req.query_params.get(name)
    if raw is None:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise bad_request(f"{name} must be a whole number") from None
    if not low <= value <= high:
        raise bad_request(f"{name} must be between {low} and {high}")
    return value


def list_folder(core: Core, root: str, path: str) -> Doc:
    folder = locate(core, root, path)
    if not folder.is_dir():
        raise bad_request(f"{path} is a file", "NotAFolder")
    base = locate(core, root, "")
    entries = []
    for p in folder.iterdir():
        stat = p.stat()
        entries.append(
            {
                "name": p.name,
                "path": p.relative_to(base).as_posix(),
                "kind": "folder" if p.is_dir() else "file",
                "size": None if p.is_dir() else stat.st_size,
            }
        )
    entries.sort(key=lambda e: (e["kind"] != "folder", e["name"]))
    return {
        "root": root,
        "path": folder.relative_to(base).as_posix().strip("."),
        "entries": entries,
    }


def read_text(target: Path, offset: int, limit: int) -> Doc:
    size = target.stat().st_size
    digest = hashlib.sha256()
    with target.open("rb") as f:
        while block := f.read(1 << 20):
            digest.update(block)
        f.seek(offset)
        raw = f.read(limit)
    # A read may start or stop inside a multi-byte character: give whole characters only.
    start = 0
    while offset and start < len(raw) and start < 3 and raw[start] & 0xC0 == 0x80:
        start += 1
    text: str | None = None
    for trim in range(4):
        piece = raw[start : len(raw) - trim]
        try:
            text = piece.decode("utf-8")
        except UnicodeDecodeError:
            continue
        raw = piece
        break
    if text is None or "\x00" in text:
        raise bad_request(f"{target.name} is not a text file", "NotText")
    return {
        "size": size,
        "sha256": digest.hexdigest(),
        "offset": offset + start,
        "length": len(raw),
        "text": text,
        "eof": offset + start + len(raw) >= size,
    }


def query(target: Path, sql: str, limit: int) -> Doc:
    with target.open("rb") as f:
        if f.read(len(SQLITE_MAGIC)) != SQLITE_MAGIC:
            raise bad_request(f"{target.name} is not an SQLite database", "NotSqlite")
    con = sqlite3.connect(f"file:{quote(str(target))}?mode=ro", uri=True)
    try:
        con.execute("PRAGMA query_only = ON")
        deadline = time.monotonic() + SQL_SECONDS
        con.set_progress_handler(lambda: int(time.monotonic() > deadline), 10_000)
        cur = con.execute(sql)
        columns = [c[0] for c in cur.description or []]
        rows = cur.fetchmany(limit + 1)
    except (sqlite3.Error, sqlite3.Warning, ValueError) as e:
        raise bad_request(str(e), "InvalidSql") from e
    finally:
        con.close()
    return {
        "columns": columns,
        "rows": [
            [{"bytes": len(v)} if isinstance(v, bytes) else v for v in row] for row in rows[:limit]
        ],
        "truncated": len(rows) > limit,
    }


def _plain(value: Any) -> Any:
    """A NetCDF attribute or value as JSON."""
    if hasattr(value, "tolist"):
        return value.tolist()
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return value


def netcdf(target: Path, variable: str | None, index: str | None) -> Doc:
    import xarray as xr

    try:
        ds = xr.open_dataset(target, engine="netcdf4", decode_times=False, decode_timedelta=False)
    except Exception as e:
        raise bad_request(f"{target.name} is not a NetCDF file", "NotNetcdf") from e
    with ds:
        out: Doc = {
            "size": target.stat().st_size,
            "dimensions": {str(k): int(v) for k, v in ds.sizes.items()},
            "variables": [
                {
                    "name": str(name),
                    "dimensions": [str(d) for d in var.dims],
                    "shape": [int(n) for n in var.shape],
                    "dtype": str(var.dtype),
                    "attributes": {str(k): _plain(v) for k, v in var.attrs.items()},
                }
                for name, var in ds.variables.items()
            ],
            "attributes": {str(k): _plain(v) for k, v in ds.attrs.items()},
        }
        if variable is None:
            return out
        if variable not in ds.variables:
            raise ApiError(404, "NoSuchVariable", f"no variable {variable}")
        var = ds[variable]
        picks: dict[str, int] = {}
        for part in (index or "").split(","):
            if not part:
                continue
            dim, _, raw = part.partition(":")
            if dim not in var.dims or not raw.lstrip("-").isdigit():
                raise bad_request(f"index {part!r} is not dimension:number for {variable}")
            if not 0 <= int(raw) < var.sizes[dim]:
                raise bad_request(f"index {part!r} is outside the dimension")
            picks[dim] = int(raw)
        part_var = var.isel(picks)
        if part_var.ndim > 2 or part_var.size > SLICE_CELLS:
            raise bad_request(
                f"the slice has {part_var.ndim} dimensions and {part_var.size} cells; at most"
                f" 2 dimensions and {SLICE_CELLS} cells are served",
                "SliceTooLarge",
            )
        out["slice"] = {
            "variable": variable,
            "index": picks,
            "dimensions": [str(d) for d in part_var.dims],
            "shape": [int(n) for n in part_var.shape],
            "coordinates": {
                str(d): _plain(ds[d].values) for d in part_var.dims if d in ds.variables
            },
            "values": _plain(part_var.values.astype("float64")),
        }
        return out


def register(r: Routes, core: Core) -> None:
    @r.get("/_trace")
    async def trace(req: Request) -> Response:
        since = _int(req, "since", 0, 0, 2**53)
        limit = _int(req, "limit", PAGE, 1, PAGE)
        raw = req.query_params.get("wait", "0")
        try:
            wait = float(raw)
        except ValueError:
            raise bad_request("wait must be a number of seconds") from None
        if not 0 <= wait <= MAX_WAIT:
            raise bad_request(f"wait must be between 0 and {MAX_WAIT:g}")
        return json_response(await core.trace.read(since, wait, limit))

    @r.get("/_inspect/files")
    async def files(req: Request) -> Response:
        root = req.query_params.get("root")
        if root is None:
            return json_response({"roots": roots(core)})
        return json_response(list_folder(core, root, req.query_params.get("path", "")))

    @r.get("/_inspect/file")
    async def file(req: Request) -> Response:
        q = req.query_params
        target = _file(core, q.get("root"), q.get("path"))
        offset = _int(req, "offset", 0, 0, 2**53)
        limit = _int(req, "limit", FILE_DEFAULT, 1, FILE_LIMIT)
        doc = await core.offload(read_text, target, offset, limit)
        return json_response({"root": q.get("root"), "path": q.get("path"), **doc})

    @r.route("POST", "/_inspect/sql")
    async def sql(req: Request) -> Response:
        body = await read_json(req)
        if not isinstance(body, dict) or not isinstance(body.get("sql"), str):
            raise bad_request("the body needs root, path and sql")
        limit = body.get("limit", SQL_LIMIT)
        if not isinstance(limit, int) or not 1 <= limit <= SQL_LIMIT:
            raise bad_request(f"limit must be between 1 and {SQL_LIMIT}")
        target = _file(core, body.get("root"), body.get("path"))
        return json_response(await core.offload(query, target, body["sql"], limit))

    @r.get("/_inspect/netcdf")
    async def netcdf_route(req: Request) -> Response:
        q = req.query_params
        target = _file(core, q.get("root"), q.get("path"))
        doc = await core.offload(netcdf, target, q.get("variable"), q.get("index"))
        return json_response({"root": q.get("root"), "path": q.get("path"), **doc})
