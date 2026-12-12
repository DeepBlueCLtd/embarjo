"""Load a model script: ``DESCRIPTOR`` plus ``process`` and optional ``finish`` (FR-19)."""

from __future__ import annotations

import importlib.util
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .chunk import Annotation, Chunk, Context, Result
from .descriptor import Descriptor, DescriptorError

ProcessFn = Callable[[Chunk, dict[str, Any], Context], Result]
FinishFn = Callable[[dict[str, Any], Context], list[Annotation]]


@dataclass
class Model:
    descriptor: Descriptor
    process: ProcessFn
    finish: FinishFn | None = None
    path: str = ""


def load_model(path: str | Path, descriptor: dict[str, Any] | None = None) -> Model:
    """Import a model script in isolation. ``descriptor`` overrides the script's own."""
    p = Path(path).resolve()
    if not p.is_file():
        raise FileNotFoundError(f"no model script at {path}")
    module_name = f"_embarjo_model_{abs(hash(str(p)))}"
    spec = importlib.util.spec_from_file_location(module_name, p)
    if spec is None or spec.loader is None:
        raise ImportError(f"cannot import {path}")
    module = importlib.util.module_from_spec(spec)
    # Local helper modules next to the script are importable (and hashed, FR-19).
    sys.path.insert(0, str(p.parent))
    try:
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(p.parent))
    raw = descriptor if descriptor is not None else getattr(module, "DESCRIPTOR", None)
    if not isinstance(raw, dict):
        raise DescriptorError(["required fields: the script defines no DESCRIPTOR dict"])
    process = getattr(module, "process", None)
    if not callable(process):
        raise DescriptorError(["script: defines no process(chunk, state, ctx) function"])
    finish = getattr(module, "finish", None)
    return Model(
        descriptor=Descriptor.from_dict(raw),
        process=process,
        finish=finish if callable(finish) else None,
        path=str(path),
    )
