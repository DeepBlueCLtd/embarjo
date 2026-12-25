"""Model helper library for UUV trip models (C-12, FR-19 to FR-28).

A model is a Python source file that defines ``DESCRIPTOR`` (a dict) and
``process(chunk, state, ctx)``, and optionally ``finish(state, ctx)``. The same chunked
runner is used by the scientist's command line (FR-26) and by the service's build worker,
so a model behaves identically in both.

Pure Python plus NumPy, so it also runs under Pyodide (AGENTS.md).
"""

from .align import Aligned, align
from .chunk import Annotation, Chunk, Context, Result
from .descriptor import Descriptor, DescriptorError, Output, check_descriptor, order_models
from .runner import CHUNK_ROWS, ModelOutcome, ModelRun, RunResult, run_models

__version__ = "0.1.0"

__all__ = [
    "CHUNK_ROWS",
    "Aligned",
    "Annotation",
    "Chunk",
    "Context",
    "Descriptor",
    "DescriptorError",
    "ModelOutcome",
    "ModelRun",
    "Output",
    "Result",
    "RunResult",
    "__version__",
    "align",
    "check_descriptor",
    "order_models",
    "run_models",
]
