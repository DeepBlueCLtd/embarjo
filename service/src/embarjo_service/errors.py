"""OGC exception shape for every error (contract §1)."""

from __future__ import annotations


class ApiError(Exception):
    def __init__(self, status: int, code: str, description: str) -> None:
        super().__init__(description)
        self.status = status
        self.code = code
        self.description = description


def not_found(what: str) -> ApiError:
    return ApiError(404, "NotFound", f"{what} not found")


def bad_request(description: str, code: str = "InvalidParameter") -> ApiError:
    return ApiError(400, code, description)
