"""``embarjo-service``: run the service on 127.0.0.1 (the launcher starts it)."""

from __future__ import annotations

import logging
import sys
from dataclasses import asdict
from logging.handlers import RotatingFileHandler

import uvicorn

from . import __version__
from .app import create_app
from .settings import Settings

#: FR-52 [10 MB per file, 5 files, proposed].
LOG_BYTES = 10 * 1024 * 1024
LOG_FILES = 5


def configure_logging(settings: Settings) -> None:
    """Rotating logs in the user data folder, each file starting with version and settings."""
    folder = settings.user_data / "logs"
    folder.mkdir(parents=True, exist_ok=True)
    header = f"embarjo-service {__version__} settings {asdict(settings)}"

    class Handler(RotatingFileHandler):
        def doRollover(self) -> None:
            super().doRollover()
            if self.stream:
                self.stream.write(header + "\n")

    handler = Handler(folder / "service.log", maxBytes=LOG_BYTES, backupCount=LOG_FILES - 1)
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    root.addHandler(handler)
    logging.getLogger("embarjo").info(header)


def main() -> int:
    settings = Settings.from_env()
    configure_logging(settings)
    app = create_app(settings)
    uvicorn.run(app, host=settings.host, port=settings.port, log_level="warning", access_log=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
