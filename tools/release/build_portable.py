"""Build the portable app folder (OPS-01, NFR-04, C-13): ``app-<version>/``.

    uv run python tools/release/build_portable.py --version 0.1.0 --out dist
    uv run python tools/release/build_portable.py --smoke dist/app-0.1.0 --junit reports

Layout: ``runtime/`` (a relocatable CPython from uv, its checksum verified by the pinned
uv), third-party packages installed from the hash-locked ``uv.lock`` (NFR-12), our three
packages as wheels, ``client-dist/`` (the built client, served at ``/app/``), the reference
data and example models, and ``Embarjo.cmd`` / ``embarjo.sh``. Run on the target OS: the
Windows folder is built on a Windows runner. The build needs the network; the folder
never does.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PYTHON = "3.13.14"
PACKAGES = ["embarjo-helper", "embarjo-service", "embarjo-launcher"]

SETTINGS_EXAMPLE = """# Copy to embarjo-settings.toml and edit (OPS-02). Every key is optional.
# user_data = 'D:\\\\embarjo-data'   # default: %LOCALAPPDATA%\\\\embarjo
# data_roots = ['D:\\\\trips']      # where the import dialog starts browsing
# browser = 'edge'                 # edge | chrome | firefox | default
# hang_seconds = 120               # FR-25 model hang limit
"""


def run(*cmd: str | Path, **kw: object) -> None:
    print("+", " ".join(str(c) for c in cmd), flush=True)
    subprocess.run([str(c) for c in cmd], check=True, **kw)  # type: ignore[call-overload]


def runtime_python(runtime: Path) -> Path:
    win = runtime / "python.exe"
    return win if win.is_file() else runtime / "bin" / "python3"


def build(version: str, out: Path, python: str) -> Path:
    app = out / f"app-{version}"
    if app.exists():
        shutil.rmtree(app)
    app.mkdir(parents=True)
    with tempfile.TemporaryDirectory() as tmp_name:
        tmp = Path(tmp_name)
        run("uv", "python", "install", python, "--install-dir", tmp / "py")
        installed = next(p for p in (tmp / "py").iterdir() if p.name.startswith("cpython-"))
        shutil.copytree(installed, app / "runtime", symlinks=True)
        exe = runtime_python(app / "runtime")
        req = tmp / "requirements.txt"
        run(
            "uv", "export", "--frozen", "--no-dev", "--no-emit-workspace",
            "--format", "requirements-txt", "-o", req, cwd=ROOT,
        )  # fmt: skip
        pip: list[str | Path] = ["uv", "pip", "install", "--python", exe, "--break-system-packages"]
        run(*pip, "--require-hashes", "-r", req)
        for package in PACKAGES:
            run("uv", "build", "--wheel", "--package", package, "-o", tmp / "wheels", cwd=ROOT)
        run(*pip, "--no-deps", *sorted((tmp / "wheels").glob("*.whl")))
    client = ROOT / "client" / "dist"
    if not (client / "index.html").is_file():
        raise SystemExit("build the client first: pnpm --filter @embarjo/client build")
    shutil.copytree(client, app / "client-dist")
    shutil.copytree(ROOT / "contracts" / "reference", app / "contracts" / "reference")
    shutil.copytree(
        ROOT / "helper" / "examples" / "models",
        app / "helper" / "examples" / "models",
        ignore=shutil.ignore_patterns("__pycache__"),
    )
    (app / "embarjo-settings.example.toml").write_text(SETTINGS_EXAMPLE, encoding="utf-8")
    (app / "VERSION").write_text(version + "\n", encoding="utf-8")
    for notice in ("LICENSE", "NOTICE"):  # the licence travels with every copy
        shutil.copy2(ROOT / notice, app / notice)
    (app / "Embarjo.cmd").write_text(
        '@echo off\r\nset "EMBARJO_APP_FOLDER=%~dp0."\r\n'
        '"%~dp0runtime\\python.exe" -m embarjo_launcher %*\r\n',
        encoding="utf-8",
    )
    sh = app / "embarjo.sh"
    sh.write_text(
        '#!/bin/sh\nhere="$(cd "$(dirname "$0")" && pwd)"\nexport EMBARJO_APP_FOLDER="$here"\n'
        'exec "$here/runtime/bin/python3" -m embarjo_launcher "$@"\n',
        encoding="utf-8",
    )
    sh.chmod(0o755)
    print(f"built {app}")
    return app


SMOKE_TITLE = (
    "the portable folder starts on its own Python with no network to reach, and serves "
    "the API and the app [NFR-04] [OPS-01]"
)
# Nothing listens here: any request the folder made beyond this PC would fail at once.
NO_NETWORK = {
    "HTTP_PROXY": "http://127.0.0.1:9",
    "HTTPS_PROXY": "http://127.0.0.1:9",
    "ALL_PROXY": "http://127.0.0.1:9",
    "NO_PROXY": "127.0.0.1,localhost",
}


def write_junit(folder: Path, seconds: float, failure: str | None) -> None:
    """One result for the requirement matrix and the release report (VV-08, VV-12)."""
    from xml.sax.saxutils import escape, quoteattr

    folder.mkdir(parents=True, exist_ok=True)
    body = f"<failure message={quoteattr(failure)}>{escape(failure)}</failure>" if failure else ""
    (folder / "junit-portable.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        f'<testsuites><testsuite name="portable" tests="1" failures="{1 if failure else 0}" '
        f'errors="0" skipped="0" time="{seconds:.3f}">'
        f'<testcase classname="tools.release.build_portable" name={quoteattr(SMOKE_TITLE)} '
        f'time="{seconds:.3f}">{body}</testcase></testsuite></testsuites>\n',
        encoding="utf-8",
    )


def smoke(app: Path) -> None:
    """Start the folder's launcher without a browser; check the API and the app page.
    The folder runs on the Python inside it, told that every host but this PC is
    unreachable (NFR-04)."""
    with tempfile.TemporaryDirectory() as tmp_name:
        tmp = Path(tmp_name)
        settings = app / "embarjo-settings.toml"
        settings.write_text(
            f"user_data = {json.dumps(str(tmp / 'user'))}\ndata_roots = [{json.dumps(str(tmp))}]\n",
            encoding="utf-8",
        )
        exe = runtime_python(app / "runtime")
        assert app.resolve() in exe.resolve().parents, f"{exe} is outside the folder"
        clean = {k: v for k, v in os.environ.items() if k.upper() not in NO_NETWORK}
        clean.pop("PYTHONPATH", None)
        clean.pop("VIRTUAL_ENV", None)
        env = {**clean, **NO_NETWORK, "EMBARJO_APP_FOLDER": str(app)}
        try:
            run(exe, "-I", "-m", "embarjo_launcher", "--no-browser", env=env, timeout=120)
            local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with local.open("http://127.0.0.1:8743/", timeout=10) as r:
                landing = json.loads(r.read())
            assert "x-uuv-api-version" in landing, landing
            with local.open("http://127.0.0.1:8743/app/", timeout=10) as r:
                assert b'<div id="root">' in r.read()
            print("smoke test passed: API landing and /app/ served from the folder")
        finally:
            _stop(tmp / "user")
            settings.unlink(missing_ok=True)


def _stop(user_data: Path) -> None:
    pid_file = user_data / "service.pid"
    if not pid_file.is_file():
        return
    pid = int(pid_file.read_text().strip())
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], check=False)
    else:
        os.kill(pid, 15)
    time.sleep(1)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--version")
    ap.add_argument("--out", type=Path, default=ROOT / "dist")
    ap.add_argument("--python", default=PYTHON)
    ap.add_argument("--smoke", type=Path, metavar="APP_FOLDER")
    ap.add_argument("--junit", type=Path, metavar="FOLDER", help="write the smoke result here")
    args = ap.parse_args()
    if args.smoke:
        began = time.monotonic()
        try:
            smoke(args.smoke)
        except BaseException as e:
            if args.junit:
                write_junit(args.junit, time.monotonic() - began, f"{type(e).__name__}: {e}")
            raise
        if args.junit:
            write_junit(args.junit, time.monotonic() - began, None)
        return 0
    if not args.version:
        ap.error("--version is required to build")
    build(args.version, args.out, args.python)
    return 0


if __name__ == "__main__":
    sys.exit(main())
