"""Assemble the spike page with our Python code and one synthetic trip (SPIKE CODE).

uv run python spike/pyodide/pack.py --trip <synthetic trip folder> --out <dir>
"""

from __future__ import annotations

import argparse
import json
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PAGE = Path(__file__).resolve().parent / "page"
PACKAGES = [ROOT / "service/src/embarjo_service", ROOT / "helper/src/embarjo_helper"]
#: Resources the service finds beside its code (reference data, example models).
RESOURCES = [ROOT / "contracts/reference", ROOT / "helper/examples"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--trip", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()
    out: Path = a.out
    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(PAGE, out)
    bundle = out / "bundle"
    bundle.mkdir(parents=True)
    with zipfile.ZipFile(bundle / "py.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for pkg in PACKAGES:
            for f in sorted(pkg.rglob("*")):
                if f.is_file() and "__pycache__" not in f.parts:
                    z.write(f, f.relative_to(pkg.parent))
        for res in RESOURCES:
            for f in sorted(res.rglob("*")):
                if f.is_file() and "__pycache__" not in f.parts:
                    z.write(f, f.relative_to(ROOT))
    files = sorted(p.name for p in a.trip.glob("*.csv"))
    # One archive, not one request per file: fewer requests through the service worker.
    with zipfile.ZipFile(bundle / "trip.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for name in files:
            z.write(a.trip / name, name)
    manifest = {
        "pyZip": "py.zip",
        "harness": ["harness_service.py", "harness_worker.py"],
        "tripRoot": "/data/trips",
        "tripFolder": "/data/trips/" + a.trip.name,
        "tripZip": "trip.zip",
        "tripFiles": files,
    }
    (bundle / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"{out}: {len(files)} trip files, py.zip {(bundle / 'py.zip').stat().st_size} bytes")


if __name__ == "__main__":
    main()
