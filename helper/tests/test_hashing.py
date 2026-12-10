from pathlib import Path

from embarjo_helper.hashing import code_hash, local_modules


def test_hash_covers_local_imports(tmp_path: Path) -> None:
    """[FR-19] the code hash covers the script and every local module it imports."""
    (tmp_path / "util.py").write_text("K = 1\n")
    (tmp_path / "pkg").mkdir()
    (tmp_path / "pkg" / "__init__.py").write_text("from .inner import X\n")
    (tmp_path / "pkg" / "inner.py").write_text("X = 2\n")
    script = tmp_path / "m.py"
    script.write_text("import numpy\nimport util\nfrom pkg import inner\n")
    names = sorted(p.name for p in local_modules(script))
    assert names == ["__init__.py", "inner.py", "m.py", "util.py"]
    before = code_hash(script)
    assert before.startswith("sha256:")
    (tmp_path / "util.py").write_text("K = 2\n")
    assert code_hash(script) != before
    (tmp_path / "util.py").write_text("K = 1\n")
    assert code_hash(script) == before
