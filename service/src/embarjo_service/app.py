"""The FastAPI application: local-request guard, OGC error shape, and the route modules.

The guard (NFR-11, contract §1) stands in front of every route: a request whose Host is
not the service's own address is refused with 421, and a state-changing request from a
foreign Origin with 403.
"""

from __future__ import annotations

import logging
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
from .routes import catalogue, common, observations, processes, reference
from .settings import Settings
from .web import Routes, error_response

log = logging.getLogger("embarjo")

STATUS_CODES = {404: "NotFound", 405: "MethodNotAllowed"}


def create_app(settings: Settings, *, start_jobs: bool = True) -> FastAPI:
    core = Core(settings)
    jobs = JobEngine(core)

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

    @app.middleware("http")
    async def guard(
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
