"""Response helpers and the small route table shared by the route modules."""

from __future__ import annotations

import json
import math
from collections.abc import Awaitable, Callable
from typing import Any

from starlette.requests import Request
from starlette.responses import Response

from .errors import ApiError

Handler = Callable[[Request], Awaitable[Response]]


def _clean(x: Any) -> Any:
    if isinstance(x, float) and not math.isfinite(x):
        return None
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    if isinstance(x, list | tuple):
        return [_clean(v) for v in x]
    return x


def json_response(body: Any, status: int = 200, headers: dict[str, str] | None = None) -> Response:
    """JSON with NaN written as null (JSON has no NaN)."""
    text = json.dumps(_clean(body), ensure_ascii=False, allow_nan=False)
    return Response(text, status, headers, media_type="application/json")


def error_response(status: int, code: str, description: str) -> Response:
    return json_response({"code": code, "description": description}, status)


async def read_json(req: Request) -> Any:
    try:
        return json.loads(await req.body())
    except (ValueError, UnicodeDecodeError) as e:
        raise ApiError(400, "InvalidBody", "Request body is not valid JSON") from e


class Routes:
    """Collects (method, path, handler) for registration on the app, in order."""

    def __init__(self) -> None:
        self.items: list[tuple[str, str, Handler]] = []

    def add(self, method: str, path: str, handler: Handler) -> None:
        self.items.append((method, path, handler))

    def get(self, path: str) -> Callable[[Handler], Handler]:
        def deco(fn: Handler) -> Handler:
            self.add("GET", path, fn)
            return fn

        return deco

    def route(self, method: str, path: str) -> Callable[[Handler], Handler]:
        def deco(fn: Handler) -> Handler:
            self.add(method, path, fn)
            return fn

        return deco
