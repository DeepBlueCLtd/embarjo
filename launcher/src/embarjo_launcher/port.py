"""Port checks (NFR-10): is our service already running, or does another program hold
the port? The launcher never falls back to another port, which would orphan the data the
browser keeps for this origin.
"""

from __future__ import annotations

import json
import socket
import subprocess
import sys
import urllib.request
from dataclasses import dataclass

from .config import HOST, ORIGIN, PORT


@dataclass
class PortState:
    #: "free", "ours" (our service answers) or "other" (another program holds it).
    state: str
    owner: str | None = None


def port_in_use(host: str = HOST, port: int = PORT) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def ours(origin: str = ORIGIN) -> bool:
    """Our service answers the landing page with its API version."""
    req = urllib.request.Request(origin + "/", headers={"accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=2) as r:
            return "x-uuv-api-version" in json.loads(r.read().decode("utf-8"))
    except (OSError, ValueError):
        return False


def check(host: str = HOST, port: int = PORT) -> PortState:
    if not port_in_use(host, port):
        return PortState("free")
    if ours(f"http://{host}:{port}"):
        return PortState("ours")
    return PortState("other", owner(port))


def owner(port: int) -> str | None:
    """Best effort: the process listening on ``port`` (name and pid), from system tools."""
    try:
        if sys.platform == "win32":
            out = subprocess.run(
                ["netstat", "-ano", "-p", "tcp"], capture_output=True, text=True, timeout=10
            ).stdout
            for line in out.splitlines():
                parts = line.split()
                if len(parts) >= 5 and parts[1].endswith(f":{port}") and parts[3] == "LISTENING":
                    pid = parts[4]
                    task = subprocess.run(
                        ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                        capture_output=True,
                        text=True,
                        timeout=10,
                    ).stdout.strip()
                    name = task.split(",")[0].strip('"') if task else "unknown"
                    return f"{name} (pid {pid})"
            return None
        out = subprocess.run(
            ["ss", "-ltnpH", f"sport = :{port}"], capture_output=True, text=True, timeout=10
        ).stdout.strip()
        return out.split("users:")[-1].strip() if "users:" in out else None
    except (OSError, subprocess.SubprocessError):
        return None
