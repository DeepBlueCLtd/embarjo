"""The API contract's parameter naming rule (contract §3; mirrors contracts/src/rules.ts)."""

import re
import unicodedata

_NON_ALNUM = re.compile(r"[^a-z0-9]+")
# Letters that do not decompose into a plain letter plus accents (OQ-06).
_TRANSLITERATE = str.maketrans(
    {
        "ß": "ss",
        "æ": "ae",
        "œ": "oe",
        "ø": "o",
        "đ": "d",
        "ð": "d",
        "þ": "th",
        "ł": "l",
        "\u0131": "i",
    }
)


def normalise_name(raw: str) -> str:
    """Lower case; letters transliterated to plain ASCII (accents removed); runs of other
    characters become one underscore; trimmed."""
    plain = "".join(
        c
        for c in unicodedata.normalize("NFKD", raw.lower())
        if not unicodedata.category(c).startswith("M")
    ).translate(_TRANSLITERATE)
    return _NON_ALNUM.sub("_", plain).strip("_")


def measured_name(column: str) -> str:
    """Measured parameter: ``{column}``, shared by every sensor pack (decision record 0007)."""
    return normalise_name(column)


def derived_name(model: str, output: str) -> str:
    """Derived parameter: ``{model}__{output}``."""
    return f"{normalise_name(model)}__{normalise_name(output)}"
