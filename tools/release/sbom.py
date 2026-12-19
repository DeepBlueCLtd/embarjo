"""Bill of materials and licence scan for a portable folder (V-12, VV-12, NFR-12).

    uv run python tools/release/sbom.py dist/app-0.1.0 --out reports/

Writes ``sbom.cdx.json`` (CycloneDX 1.5): the Python distributions installed in the
folder's runtime, the client's production npm packages, the vendored uPlot and the
Natural Earth data. Writes ``licences.md``: every component's licence, with anything
outside the allow-list listed for review. Exit status 1 when a component needs review.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]

#: Licences accepted without review (SPDX ids and common spellings).
ALLOWED = {
    "MIT", "MIT License", "BSD", "BSD-2-Clause", "BSD-3-Clause", "BSD License",
    "3-Clause BSD License", "Apache-2.0", "Apache Software License", "Apache License 2.0",
    "ISC", "ISC License (ISCL)", "PSF-2.0", "Python Software Foundation License",
    "0BSD", "Unlicense", "CC0-1.0", "Public Domain", "MPL-2.0",
    "Mozilla Public License 2.0 (MPL 2.0)", "Python-2.0",
}  # fmt: skip

LIST_PYTHON = r"""
import json, importlib.metadata as md
out = []
for d in md.distributions():
    m = d.metadata
    lic = m.get("License-Expression") or ""
    if not lic:
        cls = [c.split(" :: ")[-1] for c in (m.get_all("Classifier") or [])
               if c.startswith("License ::")]
        lic = " OR ".join(cls) or (m.get("License") or "").splitlines()[0:1]
        lic = lic if isinstance(lic, str) else (lic[0] if lic else "")
    out.append({"name": m["Name"], "version": d.version, "license": lic.strip()})
print(json.dumps(out))
"""


def python_components(app: Path) -> list[dict[str, Any]]:
    runtime = app / "runtime"
    exe = runtime / "python.exe"
    if not exe.is_file():
        exe = runtime / "bin" / "python3"
    raw = subprocess.run(
        [str(exe), "-I", "-c", LIST_PYTHON], capture_output=True, text=True, check=True
    ).stdout
    found = {(c["name"].lower(), c["version"]): c for c in json.loads(raw)}
    return [
        _component("pypi", c["name"], c["version"], c["license"])
        for c in sorted(found.values(), key=lambda c: c["name"].lower())
    ]


def npm_components() -> list[dict[str, Any]]:
    raw = subprocess.run(
        ["pnpm", "--filter", "@embarjo/client", "list", "--prod", "--depth", "Infinity", "--json"],
        capture_output=True,
        text=True,
        check=True,
        cwd=ROOT,
        shell=sys.platform == "win32",
    ).stdout
    seen: dict[tuple[str, str], str] = {}

    def walk(deps: dict[str, Any] | None) -> None:
        for name, info in (deps or {}).items():
            version = info.get("version", "")
            if version.startswith("link:") or (name, version) in seen:
                continue
            pkg = Path(info.get("path", "")) / "package.json"
            lic = ""
            if pkg.is_file():
                lic = json.loads(pkg.read_text(encoding="utf-8")).get("license", "") or ""
            seen[(name, version)] = lic if isinstance(lic, str) else str(lic)
            walk(info.get("dependencies"))

    for project in json.loads(raw):
        walk(project.get("dependencies"))
    return [_component("npm", n, v, lic) for (n, v), lic in sorted(seen.items())]


def bundled_components() -> list[dict[str, Any]]:
    return [
        _component("npm", "uplot", "1.6.32", "MIT", note="vendored, client/src/vendor/uplot"),
        _component("generic", "natural-earth-110m", "5.1.1", "Public Domain", note="basemap data"),
    ]


def _component(kind: str, name: str, version: str, lic: str, note: str = "") -> dict[str, Any]:
    c: dict[str, Any] = {
        "type": "data" if kind == "generic" else "library",
        "name": name,
        "version": version,
        "purl": f"pkg:{kind}/{name}@{version}",
        "licenses": [{"license": {"name": lic or "UNKNOWN"}}],
    }
    if note:
        c["description"] = note
    return c


def _licence(c: dict[str, Any]) -> str:
    return str(c["licenses"][0]["license"]["name"])


def needs_review(c: dict[str, Any]) -> bool:
    if c["name"].startswith("embarjo"):
        return False  # our own packages
    lic = _licence(c).strip()
    if lic in ALLOWED:  # as written, e.g. "Mozilla Public License 2.0 (MPL 2.0)"
        return False
    # An SPDX expression: drop only the grouping brackets around the whole expression.
    if lic.startswith("(") and lic.endswith(")"):
        lic = lic[1:-1]
    parts = [p.strip() for p in lic.replace(" AND ", " OR ").split(" OR ")]
    return not any(p in ALLOWED for p in parts)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("app", type=Path)
    ap.add_argument("--out", type=Path, default=ROOT / "reports")
    args = ap.parse_args()
    version = (args.app / "VERSION").read_text(encoding="utf-8").strip()
    components = python_components(args.app) + npm_components() + bundled_components()
    sbom = {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": f"urn:uuid:{uuid.uuid4()}",
        "version": 1,
        "metadata": {
            "timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "component": {"type": "application", "name": "embarjo", "version": version},
        },
        "components": components,
    }
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "sbom.cdx.json").write_text(json.dumps(sbom, indent=2), encoding="utf-8")
    review = [c for c in components if needs_review(c)]
    lines = [
        f"# Licence scan, embarjo {version}",
        "",
        f"{len(components)} components; {len(review)} need review.",
        "",
    ]
    if review:
        lines += ["## Needs review", "", "| Component | Version | Licence |", "|---|---|---|"]
        lines += [f"| {c['name']} | {c['version']} | {_licence(c) or 'UNKNOWN'} |" for c in review]
        lines.append("")
    lines += ["## All components", "", "| Component | Version | Licence |", "|---|---|---|"]
    lines += [f"| {c['name']} | {c['version']} | {_licence(c)} |" for c in components]
    (args.out / "licences.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"{len(components)} components, {len(review)} need review: {args.out / 'licences.md'}")
    return 1 if review else 0


if __name__ == "__main__":
    sys.exit(main())
