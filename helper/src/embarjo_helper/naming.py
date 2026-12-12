"""The API contract's parameter naming rule (contract §3; mirrors contracts/src/rules.ts)."""

import re

_NON_ALNUM = re.compile(r"[^a-z0-9]+")


def normalise_name(raw: str) -> str:
    """Lower case; runs of other characters become one underscore; trimmed."""
    return _NON_ALNUM.sub("_", raw.lower()).strip("_")


def measured_name(sensor: str, column: str) -> str:
    """Measured parameter: ``{sensor}_{column}``."""
    return f"{normalise_name(sensor)}_{normalise_name(column)}"


def derived_name(model: str, output: str) -> str:
    """Derived parameter: ``{model}__{output}``."""
    return f"{normalise_name(model)}__{normalise_name(output)}"
