"""The release report (D-14, VV-12): test results, requirement coverage, bill of materials.

    uv run python tools/release/report.py --version 0.1.0 --reports reports/

Reads every ``junit-*.xml`` in the reports folder, ``requirements-matrix.md``,
``sbom.cdx.json`` and ``licences.md``, and writes ``release-report.md`` beside them.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import xml.etree.ElementTree as ET
from datetime import UTC, datetime
from pathlib import Path


def junit_rows(folder: Path) -> list[tuple[str, int, int, int]]:
    rows = []
    for f in sorted(folder.glob("junit-*.xml")):
        root = ET.parse(f).getroot()
        suites = [root] if root.tag == "testsuite" else list(root.iter("testsuite"))
        tests = sum(int(s.get("tests", 0)) for s in suites)
        failed = sum(int(s.get("failures", 0)) + int(s.get("errors", 0)) for s in suites)
        skipped = sum(int(s.get("skipped", 0)) for s in suites)
        rows.append((f.stem.removeprefix("junit-"), tests, failed, skipped))
    return rows


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--version", required=True)
    ap.add_argument("--reports", type=Path, default=Path("reports"))
    args = ap.parse_args()
    r = args.reports
    lines = [
        f"# Release report: embarjo {args.version}",
        "",
        f"Built {datetime.now(UTC).strftime('%Y-%m-%d %H:%M UTC')} from commit "
        f"`{os.environ.get('GITHUB_SHA', 'local')[:7]}`. All test data is SYNTHETIC.",
        "",
        "## Tests",
        "",
        "| Suite | Tests | Failed | Skipped |",
        "|---|---|---|---|",
    ]
    rows = junit_rows(r)
    lines += [f"| {n} | {t} | {f} | {s} |" for n, t, f, s in rows]
    failed = sum(f for _, _, f, _ in rows)
    lines += ["", f"**{'All suites passed' if failed == 0 else f'{failed} failures'}.**", ""]
    matrix = r / "requirements-matrix.md"
    if matrix.is_file():
        lines += ["## Requirement coverage", "", matrix.read_text(encoding="utf-8"), ""]
    sbom = r / "sbom.cdx.json"
    if sbom.is_file():
        n = len(json.loads(sbom.read_text(encoding="utf-8"))["components"])
        lines += ["## Bill of materials", "", f"`sbom.cdx.json` lists {n} components.", ""]
    licences = r / "licences.md"
    if licences.is_file():
        summary = licences.read_text(encoding="utf-8").splitlines()[2]
        lines += ["## Licence scan", "", summary, "", "Details: `licences.md`.", ""]
    (r / "release-report.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {r / 'release-report.md'}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
