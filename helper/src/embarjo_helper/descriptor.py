"""Model descriptor and registration checks (FR-19, FR-20, FR-22)."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from .naming import derived_name, normalise_name

KINDS = ("continuous", "circular", "categorical")
REQUIRED = ("name", "version", "inputs", "outputs", "annotations", "seed")
#: ``pack`` (default): run once per sensor pack, separate state; ``multi``: sees every
#: pack's rows for a time span and aligns them with ``align`` (FR-22, FR-23).
SCOPES = ("pack", "multi")

#: Units always accepted; the rest come from the mapping (FR-37).
BASE_UNITS = frozenset(
    {"", "1", "°C", "°C/min", "°", "°/s", "m", "m/s", "dbar", "mS/cm", "kg/m3", "s", "count"}
)


class DescriptorError(ValueError):
    """A descriptor failed one or more checks; ``problems`` lists each with its reason."""

    def __init__(self, problems: Sequence[str]) -> None:
        super().__init__("; ".join(problems))
        self.problems = list(problems)


@dataclass(frozen=True)
class Output:
    name: str
    unit: str
    kind: str = "continuous"


@dataclass(frozen=True)
class Descriptor:
    name: str
    version: str
    inputs: tuple[str, ...]
    outputs: tuple[Output, ...]
    annotations: tuple[str, ...]
    seed: int
    scope: str = "pack"

    @property
    def derived(self) -> list[str]:
        """Parameter names of the outputs: ``{model}__{output}``."""
        return [derived_name(self.name, o.name) for o in self.outputs]

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "version": self.version,
            "inputs": list(self.inputs),
            "outputs": [{"name": o.name, "unit": o.unit, "kind": o.kind} for o in self.outputs],
            "annotations": list(self.annotations),
            "seed": self.seed,
            "scope": self.scope,
        }

    @classmethod
    def from_dict(cls, raw: Mapping[str, Any]) -> Descriptor:
        problems = check_descriptor(raw)
        if problems:
            raise DescriptorError(problems)
        return cls(
            name=str(raw["name"]),
            version=str(raw["version"]),
            inputs=tuple(str(i) for i in raw["inputs"]),
            outputs=tuple(
                Output(str(o["name"]), str(o.get("unit", "")), str(o.get("kind", "continuous")))
                for o in raw["outputs"]
            ),
            annotations=tuple(str(a) for a in raw["annotations"]),
            seed=int(raw["seed"]),
            scope=str(raw.get("scope", "pack")),
        )


def check_descriptor(
    raw: Mapping[str, Any],
    available_inputs: Iterable[str] | None = None,
    known_units: Iterable[str] | None = None,
) -> list[str]:
    """Check one descriptor; each problem is returned with its reason (FR-20).

    ``available_inputs`` (measured parameters from the mapping plus other models'
    outputs) and ``known_units`` (from the mapping) are checked only when given.
    """
    problems: list[str] = []
    missing = [k for k in REQUIRED if k not in raw]
    if missing:
        return [f"required fields: descriptor lacks {', '.join(missing)}"]
    name = raw["name"]
    if not isinstance(name, str) or not name or normalise_name(name) != name or "__" in name:
        problems.append(f"name: {name!r} must be lower case letters, digits and single underscores")
    if not isinstance(raw["version"], str) or not raw["version"]:
        problems.append("version: must be a non-empty string set by the scientist")
    inputs = raw["inputs"]
    if not isinstance(inputs, list) or not all(isinstance(i, str) for i in inputs):
        problems.append("inputs: must be a list of parameter names")
        inputs = []
    outputs = raw["outputs"]
    if not isinstance(outputs, list) or not outputs:
        problems.append("outputs: must list at least one output")
        outputs = []
    names: list[str] = []
    for i, o in enumerate(outputs):
        if not isinstance(o, Mapping) or not isinstance(o.get("name"), str):
            problems.append(f"outputs[{i}]: needs a name")
            continue
        names.append(o["name"])
        if normalise_name(o["name"]) != o["name"]:
            problems.append(f"outputs[{i}]: name {o['name']!r} breaks the naming rule")
        if o.get("kind", "continuous") not in KINDS:
            problems.append(f"outputs[{i}]: kind must be one of {', '.join(KINDS)}")
        if not isinstance(o.get("unit", ""), str):
            problems.append(f"outputs[{i}]: unit must be a string")
    dup = sorted({n for n in names if names.count(n) > 1})
    if dup:
        problems.append(f"no duplicate outputs: {', '.join(dup)} listed more than once")
    if not isinstance(raw["annotations"], list):
        problems.append("annotations: must be a list of annotation types")
    if not isinstance(raw["seed"], int) or isinstance(raw["seed"], bool):
        problems.append("seed: must be an integer")
    if raw.get("scope", "pack") not in SCOPES:
        problems.append(f"scope: must be one of {', '.join(SCOPES)}")
    if available_inputs is not None:
        have = set(available_inputs)
        absent = [i for i in inputs if i not in have]
        if absent:
            problems.append(f"inputs exist: unknown inputs {', '.join(absent)}")
    if known_units is not None:
        units = BASE_UNITS | set(known_units)
        bad = [
            f"{o['name']} ({o.get('unit', '')})"
            for o in outputs
            if isinstance(o, Mapping) and o.get("unit", "") not in units
        ]
        if bad:
            problems.append(f"units known: not known to the mapping: {', '.join(bad)}")
    return problems


def order_models(descriptors: Sequence[Descriptor]) -> list[Descriptor]:
    """Order models so each runs after the models whose outputs it consumes (FR-22).

    Raises ``DescriptorError`` on a dependency cycle or on two models producing the same
    output.
    """
    producer: dict[str, Descriptor] = {}
    for d in descriptors:
        for out in d.derived:
            if out in producer:
                raise DescriptorError(
                    [f"no duplicate outputs: {out} from both {producer[out].name} and {d.name}"]
                )
            producer[out] = d
    ordered: list[Descriptor] = []
    state: dict[str, int] = {}

    def visit(d: Descriptor, path: list[str]) -> None:
        mark = state.get(d.name, 0)
        if mark == 2:
            return
        if mark == 1:
            raise DescriptorError([f"no dependency cycles: {' -> '.join([*path, d.name])}"])
        state[d.name] = 1
        for i in d.inputs:
            dep = producer.get(i)
            if dep is not None:
                visit(dep, [*path, d.name])
        state[d.name] = 2
        ordered.append(d)

    for d in sorted(descriptors, key=lambda x: x.name):
        visit(d, [])
    return ordered
