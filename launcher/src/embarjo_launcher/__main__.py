"""``embarjo``: start the app (OPS-03).

embarjo                      start the service if needed and open the browser
embarjo --restore-backup     rollback: restore the newest pre-upgrade user.sqlite
embarjo --reset-browser-data open the app with a request to clear its browser storage
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
import webbrowser
from pathlib import Path

from . import __version__, config, port, upgrade

BROWSERS = {
    "edge": ["msedge", "microsoft-edge"],
    "chrome": ["chrome", "google-chrome"],
    "firefox": ["firefox"],
}


def app_folder() -> Path:
    env = os.environ.get("EMBARJO_APP_FOLDER")
    if env:
        return Path(env)
    # Portable folder: <app>/runtime/python.exe runs this module; <app> holds the rest.
    exe = Path(sys.executable).resolve()
    return exe.parent.parent if exe.parent.name == "runtime" else Path.cwd()


def open_browser(name: str, url: str) -> None:
    """Open the analyst's normal profile of the configured browser (OPS-03)."""
    if sys.platform == "win32" and name in BROWSERS:
        exe = BROWSERS[name][0]
        subprocess.Popen(["cmd", "/c", "start", "", exe, url])
        return
    for exe in BROWSERS.get(name, []):
        try:
            if webbrowser.get(exe).open(url):
                return
        except webbrowser.Error:
            continue
    webbrowser.open(url)


def start_service(settings: config.LauncherSettings) -> subprocess.Popen[bytes]:
    env = {**os.environ, **settings.service_env()}
    settings.user_data.mkdir(parents=True, exist_ok=True)
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.Popen(
        [sys.executable, "-I", "-m", "embarjo_service"],
        env=env,
        creationflags=flags,
        # The service outlives the launcher and logs to files; it must not hold the
        # launcher's console or pipes open.
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=sys.platform != "win32",
    )
    # Which process is the service, for support and the release smoke test.
    (settings.user_data / "service.pid").write_text(f"{proc.pid}\n", encoding="utf-8")
    return proc


def wait_ready(proc: subprocess.Popen[bytes], seconds: float = 60) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if proc.poll() is not None:
            return False
        if port.ours():
            return True
        time.sleep(0.25)
    return False


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="embarjo", description=__doc__.split("\n\n")[0])
    ap.add_argument("--restore-backup", nargs="?", const="", metavar="FILE")
    ap.add_argument("--reset-browser-data", action="store_true")
    ap.add_argument("--no-browser", action="store_true", help="start the service only")
    args = ap.parse_args(argv)
    settings = config.load(app_folder())
    url = config.ORIGIN + "/app/"

    if args.restore_backup is not None:
        if port.check().state == "ours":
            print("Close the app first: the service is running.", file=sys.stderr)
            return 1
        chosen = upgrade.restore(
            settings.user_data, Path(args.restore_backup) if args.restore_backup else None
        )
        print(f"Restored {chosen.name}. Start the previous version's folder now.")
        return 0

    state = port.check()
    if state.state == "other":
        who = state.owner or "another program"
        print(
            f"Port {config.PORT} is in use by {who}. Close it and start again; "
            "the app always uses this port so your browser data stays with it (NFR-10).",
            file=sys.stderr,
        )
        return 2
    if state.state == "free":
        backup = upgrade.backup_before_upgrade(settings.user_data, __version__)
        if backup:
            print(f"Backed up user data to {backup} before upgrading.")
        proc = start_service(settings)
        if not wait_ready(proc):
            print(f"The service did not start; see {settings.user_data / 'logs'}.", file=sys.stderr)
            return 3
    if args.reset_browser_data:
        url += "?reset-browser-data=1"
    if not args.no_browser:
        open_browser(settings.browser, url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
