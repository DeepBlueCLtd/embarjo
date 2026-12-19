"""``embarjo-model``: develop, test and register models from the command line (FR-20, FR-26).

    embarjo-model test models/front_detector.py [--with models/surface_temp.py]
    embarjo-model hash models/front_detector.py
    embarjo-model register models/front_detector.py
    embarjo-model disable|enable|remove front_detector
    embarjo-model revert front_detector 1.0.0
    embarjo-model list
    embarjo-model climatology-install climatology/new.nc
    embarjo-model mapping-install [mapping.csv]

Registry and reference-data changes go only through the running service on this PC
(127.0.0.1); the tool sends no Origin header, as the contract requires for command-line
processes. ``mapping-install`` defaults to the editable copy ``mapping.csv`` in the user
data folder (FR-17).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np

from .climatology import BuildClimatology
from .descriptor import DescriptorError
from .hashing import code_hash
from .loader import Model, load_model
from .runner import run_models
from .testing import chunk_invariance, synthetic_table

DEFAULT_SERVICE = "http://127.0.0.1:8743"


def _service(args: argparse.Namespace) -> str:
    return str(args.service or os.environ.get("EMBARJO_SERVICE_URL") or DEFAULT_SERVICE)


def _call(base: str, method: str, path: str, body: Any = None) -> tuple[int, Any]:
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        base.rstrip("/") + path,
        data=data,
        method=method,
        headers={"content-type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            return res.status, json.loads(res.read() or b"null")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"null")
        except ValueError:
            return e.code, {"description": str(e)}
    except urllib.error.URLError as e:
        raise SystemExit(
            f"cannot reach the service at {base}: {e.reason}. Is the app running?"
        ) from e


def _execute(args: argparse.Namespace, process: str, inputs: dict[str, Any]) -> int:
    status, body = _call(
        _service(args), "POST", f"/processes/{process}/execution", {"inputs": inputs}
    )
    print(json.dumps(body, indent=2, ensure_ascii=False))
    return 0 if status < 400 and not (isinstance(body, dict) and body.get("ok") is False) else 1


def _registry_path(script: Path, user_data: str | None) -> str:
    """Path as the service stores it: relative to the user data folder when inside it."""
    p = script.resolve()
    if user_data:
        root = Path(user_data).resolve()
        if p.is_relative_to(root):
            return p.relative_to(root).as_posix()
    if p.parent.name == "models":
        return f"models/{p.name}"
    return str(p)


def cmd_test(args: argparse.Namespace) -> int:
    models: list[Model] = [load_model(p) for p in [*args.with_, args.script]]
    produced = {out for m in models for out in m.descriptor.derived}
    needed = {i for m in models for i in m.descriptor.inputs if i not in produced}
    kinds = dict(kv.split("=", 1) for kv in args.kind)
    table = synthetic_table({i: kinds.get(i, "continuous") for i in needed}, rows=args.rows)
    # FR-27: ctx.climatology reads the running service's EDR collection, once, on first use.
    clim = BuildClimatology(_service(args), table.lat, table.lon, table.time)
    res = run_models(table, models, chunk_rows=args.chunk_rows, climatology=clim)
    print(f"Synthetic data: {len(table)} rows; inputs {', '.join(sorted(needed)) or 'none'}")
    if clim.loaded is not None:
        print(f"  climatology: version {clim.loaded.version or 'unknown'} from {_service(args)}")
    for o in res.outcomes:
        print(
            f"  {o.name} {o.version}: {o.outcome}{'' if o.message is None else ' - ' + o.message}"
        )
    for name, col in res.outputs.items():
        if col.dtype == object:
            vals, counts = np.unique([v for v in col if v is not None], return_counts=True)
            print(f"  {name}: {dict(zip(vals.tolist(), counts.tolist(), strict=True))}")
        else:
            ok = col[np.isfinite(col)]
            desc = (
                f"min {ok.min():.4g} max {ok.max():.4g} mean {ok.mean():.4g}"
                if ok.size
                else "all missing"
            )
            print(f"  {name}: {desc}; {col.size - ok.size} missing")
    print(f"  annotations: {len(res.annotations)}")
    problems = chunk_invariance(models, table, climatology=clim)
    for p in problems:
        print(f"  chunk size check: {p}")
    if not problems:
        print("  chunk size check: same results at 997, 4000 and 10000 rows")
    return 1 if problems or any(o.outcome != "ok" for o in res.outcomes) else 0


def cmd_hash(args: argparse.Namespace) -> int:
    print(code_hash(args.script))
    return 0


def cmd_register(args: argparse.Namespace) -> int:
    model = load_model(args.script)
    path = _registry_path(Path(args.script), args.user_data or os.environ.get("EMBARJO_USER_DATA"))
    return _execute(
        args, "model-register", {"path": path, "descriptor": model.descriptor.to_dict()}
    )


def cmd_list(args: argparse.Namespace) -> int:
    status, body = _call(_service(args), "GET", "/collections/models/items")
    if status >= 400:
        print(json.dumps(body, indent=2))
        return 1
    for f in body.get("features", []):
        p = f["properties"]
        flag = "" if p.get("hash_matches", True) else "  CHANGED since registration"
        print(f"{p['name']:<24} {p['version']:<10} {p['state']:<11} {p['path']}{flag}")
    return 0


def cmd_climatology_install(args: argparse.Namespace) -> int:
    """FR-16: the service validates the NetCDF and, if it passes, serves it from now on."""
    path = Path(args.path)
    if not path.is_absolute() and not args.in_user_data:
        path = path.resolve()
    return _execute(args, "climatology-install", {"path": str(path)})


def cmd_mapping_install(args: argparse.Namespace) -> int:
    """FR-17: send the edited mapping; the service validates it before it takes effect."""
    if args.path:
        path = Path(args.path)
    else:
        user_data = args.user_data or os.environ.get("EMBARJO_USER_DATA")
        if not user_data:
            print(
                "error: give the mapping file, or --user-data / $EMBARJO_USER_DATA", file=sys.stderr
            )
            return 2
        path = Path(user_data) / "mapping.csv"
    text = path.read_text(encoding="utf-8")
    status, body = _call(
        _service(args), "POST", "/processes/mapping-update/execution", {"inputs": {"mapping": text}}
    )
    if isinstance(body, dict) and body.get("ok") is False and body.get("errors"):
        print(f"{path} was not installed; the previous mapping stays in force:")
        for e in body["errors"]:
            print(f"  line {e.get('line')}: {e.get('reason')}")
        return 1
    print(json.dumps(body, indent=2, ensure_ascii=False))
    return 0 if status < 400 and not (isinstance(body, dict) and body.get("ok") is False) else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="embarjo-model", description=__doc__.split("\n\n")[0])
    ap.add_argument("--service", help=f"service URL (default {DEFAULT_SERVICE})")
    sub = ap.add_subparsers(dest="command", required=True)
    t = sub.add_parser("test", help="run a model on synthetic data through the chunked runner")
    t.add_argument("script")
    t.add_argument(
        "--with", dest="with_", action="append", default=[], help="a model it depends on"
    )
    t.add_argument("--rows", type=int, default=20_000)
    t.add_argument("--chunk-rows", type=int, default=10_000)
    t.add_argument(
        "--kind", action="append", default=[], help="input kind, e.g. nav_heading=circular"
    )
    t.set_defaults(fn=cmd_test)
    h = sub.add_parser("hash", help="print the code hash recorded at registration")
    h.add_argument("script")
    h.set_defaults(fn=cmd_hash)
    r = sub.add_parser("register", help="register or re-register a model with the service")
    r.add_argument("script")
    r.add_argument("--user-data", help="user data folder (default $EMBARJO_USER_DATA)")
    r.set_defaults(fn=cmd_register)
    for name in ("disable", "enable", "remove"):
        c = sub.add_parser(name, help=f"{name} a registered model")
        c.add_argument("name")
        c.set_defaults(fn=lambda a, n=name: _execute(a, f"model-{n}", {"name": a.name}))
    v = sub.add_parser("revert", help="revert to a previously registered version")
    v.add_argument("name")
    v.add_argument("version")
    v.set_defaults(fn=lambda a: _execute(a, "model-revert", {"name": a.name, "version": a.version}))
    sub.add_parser("list", help="list the registry").set_defaults(fn=cmd_list)
    ci = sub.add_parser(
        "climatology-install", help="validate and install a NetCDF climatology (FR-16)"
    )
    ci.add_argument("path", help="the NetCDF file")
    ci.add_argument(
        "--in-user-data",
        action="store_true",
        help="the path is relative to the user data folder, not the current folder",
    )
    ci.set_defaults(fn=cmd_climatology_install)
    mi = sub.add_parser("mapping-install", help="validate and install an edited mapping (FR-17)")
    mi.add_argument("path", nargs="?", help="mapping file (default <user data>/mapping.csv)")
    mi.add_argument("--user-data", help="user data folder (default $EMBARJO_USER_DATA)")
    mi.set_defaults(fn=cmd_mapping_install)
    args = ap.parse_args(argv)
    try:
        return int(args.fn(args))
    except (DescriptorError, FileNotFoundError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
