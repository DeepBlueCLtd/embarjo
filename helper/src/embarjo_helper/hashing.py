"""Code hash over a model script, every local module it imports, and the helper version (FR-19)."""

from __future__ import annotations

import ast
import hashlib
from pathlib import Path


def local_modules(script: Path) -> list[Path]:
    """The script plus local modules it imports (recursively), resolved next to the script."""
    root = script.resolve().parent
    seen: dict[Path, None] = {}
    todo = [script.resolve()]
    while todo:
        f = todo.pop()
        if f in seen:
            continue
        seen[f] = None
        try:
            tree = ast.parse(f.read_text(encoding="utf-8"), filename=str(f))
        except SyntaxError:
            continue
        names: list[str] = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names += [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names.append(node.module)
                names += [f"{node.module}.{a.name}" for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                names += [a.name for a in node.names]
        for name in names:
            rel = Path(*name.split("."))
            for candidate in (root / rel.with_suffix(".py"), root / rel / "__init__.py"):
                if candidate.is_file():
                    todo.append(candidate.resolve())
    return sorted(
        seen, key=lambda p: str(p.relative_to(root)) if p.is_relative_to(root) else str(p)
    )


def code_hash(script: str | Path) -> str:
    """``sha256:`` hex digest. Changes when the script, a local import or the helper changes."""
    from . import __version__

    p = Path(script)
    h = hashlib.sha256()
    h.update(f"embarjo-helper {__version__}\n".encode())
    root = p.resolve().parent
    for f in local_modules(p):
        name = str(f.relative_to(root)) if f.is_relative_to(root) else f.name
        h.update(f"--- {name}\n".encode())
        h.update(f.read_bytes())
    return "sha256:" + h.hexdigest()
