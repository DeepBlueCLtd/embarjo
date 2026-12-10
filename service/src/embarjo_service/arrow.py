"""f=arrow (contract §2.2): Apache Arrow IPC stream, as the mock writes it.

``time`` and ``bucket_start`` are Timestamp(ms, UTC); numbers Float64 with nulls for
missing values; counts and other integers Int32; text Utf8.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pyarrow as pa
from starlette.responses import Response

CONTENT_TYPE = "application/vnd.apache.arrow.stream"

#: (name, kind, values) with kind one of time, number, int, text.
Column = tuple[str, str, Any]


def _array(kind: str, values: Any) -> pa.Array[Any]:
    if kind == "time":
        ms = np.round(np.asarray(values, dtype=np.float64) * 1000).astype(np.int64)
        return pa.array(ms, type=pa.timestamp("ms", tz="UTC"))
    if kind == "number":
        v = np.asarray(values, dtype=np.float64)
        return pa.array(v, type=pa.float64(), mask=np.isnan(v))
    if kind == "int":
        return pa.array(np.asarray(values, dtype=np.int32), type=pa.int32())
    return pa.array([None if x is None else str(x) for x in values], type=pa.utf8())


def arrow_bytes(columns: list[Column]) -> bytes:
    table = pa.table({name: _array(kind, values) for name, kind, values in columns})
    sink = pa.BufferOutputStream()
    with pa.ipc.new_stream(sink, table.schema) as writer:
        writer.write_table(table)
    return bytes(sink.getvalue().to_pybytes())


def arrow_response(columns: list[Column], headers: dict[str, str]) -> Response:
    return Response(arrow_bytes(columns), 200, headers, media_type=CONTENT_TYPE)
