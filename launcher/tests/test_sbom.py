"""[NFR-12] the licence scan of the portable folder (tools/release/sbom.py)."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parents[2]


def sbom() -> ModuleType:
    spec = importlib.util.spec_from_file_location("sbom", ROOT / "tools" / "release" / "sbom.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def component(licence: str, name: str = "pkg") -> dict[str, object]:
    return {"name": name, "licenses": [{"license": {"name": licence}}]}


def test_allowed_licences_with_parentheses_pass() -> None:
    """[NFR-12] a licence on the allow-list passes as written, parentheses and all
    (certifi declares "Mozilla Public License 2.0 (MPL 2.0)")."""
    s = sbom()
    assert not s.needs_review(component("Mozilla Public License 2.0 (MPL 2.0)"))
    assert not s.needs_review(component("ISC License (ISCL)"))
    assert not s.needs_review(component("(MIT OR Apache-2.0)"))


def test_unknown_or_copyleft_licences_need_review() -> None:
    """[NFR-12] anything off the allow-list is listed for review."""
    s = sbom()
    assert s.needs_review(component("GPL-3.0-only"))
    assert s.needs_review(component(""))
    assert not s.needs_review(component("", name="embarjo-service"))
