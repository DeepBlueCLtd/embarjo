"""``embarjo-service``: run the service on 127.0.0.1 (the launcher starts it)."""

from __future__ import annotations

import logging
import sys

import uvicorn

from .app import create_app
from .settings import Settings


def main() -> int:
    settings = Settings.from_env()
    (settings.user_data / "logs").mkdir(parents=True, exist_ok=True)
    logging.basicConfig(
        filename=settings.user_data / "logs" / "service.log",
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    app = create_app(settings)
    uvicorn.run(app, host=settings.host, port=settings.port, log_level="warning", access_log=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
