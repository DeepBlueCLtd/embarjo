import ast
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "src" / "embarjo_helper"
# Pyodide ships NumPy and pandas; everything else must be the standard library.
ALLOWED_THIRD_PARTY = {"numpy", "pandas"}


def test_helper_imports_only_pyodide_available_packages() -> None:
    """[C-12] helper/ stays pure Python plus Pyodide-available packages (AGENTS.md)."""
    bad: list[str] = []
    for f in SRC.glob("*.py"):
        for node in ast.walk(ast.parse(f.read_text())):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name.split(".")[0] for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                names = [node.module.split(".")[0]]
            for n in names:
                if (
                    n not in sys.stdlib_module_names
                    and n not in ALLOWED_THIRD_PARTY
                    and n != "embarjo_helper"
                ):
                    bad.append(f"{f.name}: {n}")
    assert bad == []
