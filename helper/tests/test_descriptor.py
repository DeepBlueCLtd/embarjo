import json
from pathlib import Path
from typing import Any

import pytest
from embarjo_helper import Descriptor, DescriptorError, check_descriptor, order_models
from embarjo_helper.naming import derived_name, measured_name, normalise_name


def good(**over: Any) -> dict[str, Any]:
    d: dict[str, Any] = {
        "name": "turn_rate",
        "version": "1.0.0",
        "inputs": ["nav_heading"],
        "outputs": [{"name": "rate", "unit": "°/s", "kind": "continuous"}],
        "annotations": [],
        "seed": 0,
    }
    d.update(over)
    return d


def test_naming_rule_matches_the_contract() -> None:
    """[FR-23] measured {sensor}_{column}, derived {model}__{output}, as in contracts/vectors."""
    assert measured_name("CTD", "Temperature") == "ctd_temperature"
    assert measured_name("Nav ", "Speed (m/s)") == "nav_speed_m_s"
    assert derived_name("surface_temp", "temperature") == "surface_temp__temperature"


def test_naming_vectors() -> None:
    """[FR-23] every case in contracts/vectors/naming.json, incl. transliteration (OQ-06)."""
    vec = Path(__file__).parents[2] / "contracts" / "vectors" / "naming.json"
    for raw, expected in json.loads(vec.read_text(encoding="utf-8"))["cases"]:
        assert normalise_name(raw) == expected, raw


def test_good_descriptor_passes() -> None:
    """[FR-19] a complete descriptor passes and round-trips."""
    assert check_descriptor(good(), ["nav_heading"], ["°/s"]) == []
    d = Descriptor.from_dict(good())
    assert d.to_dict() == good()
    assert d.derived == ["turn_rate__rate"]


@pytest.mark.parametrize(
    ("over", "reason"),
    [
        ({"seed": None}, "seed"),
        ({"name": "Turn Rate"}, "name"),
        ({"name": "a__b"}, "name"),
        ({"outputs": []}, "outputs"),
        ({"outputs": [{"name": "x", "unit": "m", "kind": "fuzzy"}]}, "kind"),
        ({"outputs": [{"name": "x", "unit": "m"}, {"name": "x", "unit": "m"}]}, "duplicate"),
    ],
)
def test_each_failed_check_has_a_reason(over: dict[str, Any], reason: str) -> None:
    """[FR-20] each failed check is reported with its reason."""
    problems = check_descriptor(good(**over))
    assert any(reason in p for p in problems), problems


def test_missing_fields_inputs_and_units_are_reported() -> None:
    """[FR-20] required fields, inputs that exist, units known to the mapping."""
    raw = good()
    del raw["version"]
    assert check_descriptor(raw) == ["required fields: descriptor lacks version"]
    problems = check_descriptor(good(inputs=["nav_yaw"]), ["nav_heading"], ["°/s"])
    assert problems == ["inputs exist: unknown inputs nav_yaw"]
    problems = check_descriptor(
        good(outputs=[{"name": "rate", "unit": "furlongs"}]), ["nav_heading"], []
    )
    assert problems == ["units known: not known to the mapping: rate (furlongs)"]
    with pytest.raises(DescriptorError):
        Descriptor.from_dict(good(seed="x"))


def test_models_are_ordered_by_dependency_and_cycles_rejected() -> None:
    """[FR-22] dependency order; cycles and duplicate outputs rejected."""
    a = Descriptor.from_dict(
        good(name="a", inputs=["b__out"], outputs=[{"name": "out", "unit": ""}])
    )
    b = Descriptor.from_dict(
        good(name="b", inputs=["ctd_t"], outputs=[{"name": "out", "unit": ""}])
    )
    assert [d.name for d in order_models([a, b])] == ["b", "a"]
    c = Descriptor.from_dict(
        good(name="b", inputs=["a__out"], outputs=[{"name": "out", "unit": ""}])
    )
    with pytest.raises(DescriptorError, match="cycles"):
        order_models([a, c])
    with pytest.raises(DescriptorError, match="duplicate"):
        order_models([b, b])
