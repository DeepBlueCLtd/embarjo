"""The FastAPI application: local-request guard, OGC error shape, and the route modules.

The guard (NFR-11, contract §1) stands in front of every route: a request whose Host is
not the service's own address is refused with 421, and a state-changing request from a
foreign Origin with 403.
"""

from __future__ import annotations

import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import Request
from starlette.responses import RedirectResponse, Response
from starlette.staticfiles import StaticFiles

from .core import Core, resource_root
from .errors import ApiError
from .jobs import JobEngine
from .routes import catalogue, common, observations, processes, reference, verification
from .runner import Runner
from .settings import Settings
from .trace import body_text
from .web import Routes, error_response

log = logging.getLogger("embarjo")

STATUS_CODES = {404: "NotFound", 405: "MethodNotAllowed"}


def create_app(
    settings: Settings, *, start_jobs: bool = True, runner: Runner | None = None
) -> FastAPI:
    """The service. ``runner`` starts build workers (default: a child process)."""
    core = Core(settings)
    jobs = JobEngine(core, runner)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        if start_jobs:
            jobs.start()
        try:
            yield
        finally:
            if start_jobs:
                jobs.stop()
            core.store.close()

    app = FastAPI(
        title="UUV Display Retrofit API",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.core = core
    app.state.jobs = jobs

    allowed_host = f"{settings.host}:{settings.port}"
    client_dir = settings.client_dir or _bundled_client()

    async def traced(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        """FR-58: record the request and its response, whatever the guard decided. The
        extension's own routes are left out, or reading the trace would fill it."""
        if not core.trace.enabled or request.url.path.startswith(("/_trace", "/_inspect")):
            return await guarded(request, call_next)
        started = time.perf_counter()
        sent = await request.body()
        response = await guarded(request, call_next)
        # A response that came through the routes is a stream; the guard's own is whole.
        stream = getattr(response, "body_iterator", None)
        body = (
            b"".join([bytes(c) async for c in stream])
            if stream is not None
            else bytes(getattr(response, "body", b""))
        )
        seen = ("host", "origin", "accept", "content-type", "prefer")
        told = ("content-type", "location", "x-uuv-filter-mode")
        core.trace.add(
            "service",
            "http",
            method=request.method,
            path=request.url.path,
            query=request.url.query,
            request={
                "headers": {k: request.headers[k] for k in seen if k in request.headers},
                "bytes": len(sent),
                "body": body_text(sent, request.headers.get("content-type", "")),
            },
            response={
                "status": response.status_code,
                "headers": {k: response.headers[k] for k in told if k in response.headers},
                "bytes": len(body),
                "body": body_text(body, response.headers.get("content-type", "")),
            },
            ms=round((time.perf_counter() - started) * 1000, 1),
        )
        headers = dict(response.headers)
        headers.pop("content-length", None)
        return Response(body, response.status_code, headers)

    async def guarded(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        host = request.headers.get("host", "")
        if host != allowed_host:
            return error_response(421, "MisdirectedRequest", f"Host {host} is not {allowed_host}")
        origin = request.headers.get("origin")
        if (
            request.method not in ("GET", "HEAD")
            and origin is not None
            and origin != settings.origin
        ):
            return error_response(403, "ForbiddenOrigin", f"Origin {origin} may not change state")
        # A browser opening the root gets the app; API clients get the landing page.
        accept = request.headers.get("accept", "")
        if request.url.path == "/" and client_dir and "text/html" in accept:
            return RedirectResponse("/app/", 302)
        return await call_next(request)

    app.middleware("http")(traced)

    @app.exception_handler(ApiError)
    async def api_error(_request: Request, exc: ApiError) -> Response:
        return error_response(exc.status, exc.code, exc.description)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException) -> Response:
        code = STATUS_CODES.get(exc.status_code, "HttpError")
        text = (
            f"No resource at {request.url.path}"
            if exc.status_code == 404
            else f"{request.method} not allowed on {request.url.path}"
            if exc.status_code == 405
            else str(exc.detail)
        )
        return error_response(exc.status_code, code, text)

    @app.exception_handler(Exception)
    async def internal(_request: Request, exc: Exception) -> Response:
        log.exception("unhandled error")
        return error_response(500, "InternalError", f"{type(exc).__name__}: {exc}")

    routes = Routes()
    reference.register(routes, core)
    catalogue.register(routes, core, jobs)
    observations.register(routes, core)
    processes.register(routes, core, jobs)
    common.register(routes, core)
    if settings.verification:
        verification.register(routes, core)
    for method, path, handler in routes.items:
        app.add_route(path, handler, methods=[method])
    if client_dir:
        app.mount("/app", StaticFiles(directory=client_dir, html=True), name="client")
    return app


def _bundled_client() -> Path | None:
    """The built client next to the resources (portable folder or a local build)."""
    try:
        root = resource_root()
    except RuntimeError:
        return None
    for candidate in (root / "client-dist", root / "client" / "dist"):
        if (candidate / "index.html").is_file():
            return candidate
    return None
