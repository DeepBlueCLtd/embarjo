from pathlib import Path

import pytest

EXAMPLES = Path(__file__).resolve().parents[1] / "examples" / "models"


@pytest.fixture
def examples() -> Path:
    return EXAMPLES
