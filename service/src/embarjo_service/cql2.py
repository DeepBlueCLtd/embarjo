"""CQL2-JSON evaluation (contract §5), vectorised over rows or overview buckets.

Raw rows: every value is an exact envelope (lo = hi), so ``could`` and ``must`` agree and
the result is exact. Overview levels: a bucket's envelope is ``min…max`` (continuous) or
the set of values present (categorical); a bucket is kept when any value in it **could**
satisfy the filter, so results over-include (FR-32). Mirrors mock/src/cql2eval.ts.
"""

from __future__ import annotations

import itertools
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np
import numpy.typing as npt

from .errors import ApiError
from .timeutil import from_iso

SUPPORTED = {
    "and", "or", "not", "=", "<>", "<", "<=", ">", ">=", "isNull",
    "like", "between", "in", "+", "-", "*", "/", "s_intersects",
    "t_intersects", "t_before", "t_after", "t_during", "t_overlaps", "t_contains",
}  # fmt: skip
TEMPORAL = {"t_intersects", "t_before", "t_after", "t_during", "t_overlaps", "t_contains"}

Bool = npt.NDArray[np.bool_]
Num = npt.NDArray[np.float64]


@dataclass
class NumEnv:
    lo: Num
    hi: Num
    #: Buckets only: true where some row of the bucket has no value (``isNull`` could hold).
    gaps: Bool | None = None


@dataclass
class SetEnv:
    #: One set of values per row or bucket.
    values: list[frozenset[str]]
    #: Buckets only: true where some row of the bucket has no value.
    gaps: Bool | None = None


@dataclass
class NullEnv:
    pass


Env = NumEnv | SetEnv | NullEnv
Lookup = Callable[[str], Env | None]


@dataclass
class Truth:
    """Three-valued (OQ-01): ``could`` = some value makes it true, ``must`` = every value
    makes it true, ``could_false`` = some value makes it false. A missing value is unknown
    (all three false), so ``not`` keeps it unknown and unknown rows do not match."""

    could: Bool
    must: Bool
    could_false: Bool


def known_truth(could: Bool, must: Bool, present: Bool | None = None) -> Truth:
    if present is None:
        return Truth(could, must, ~must)
    return Truth(could & present, must & present, ~must & present)


ORDERING = {"<", "<=", ">", ">=", "between"}


def is_expression(x: Any) -> bool:
    return isinstance(x, dict) and isinstance(x.get("op"), str) and isinstance(x.get("args"), list)


def first_unsupported(x: Any, allow_temporal: bool) -> str | None:
    if isinstance(x, list):
        for e in x:
            bad = first_unsupported(e, allow_temporal)
            if bad:
                return bad
        return None
    if is_expression(x):
        op = x["op"]
        if op not in SUPPORTED or (op in TEMPORAL and not allow_temporal):
            return str(op)
        return first_unsupported(x["args"], allow_temporal)
    return None


def _is_text(x: Any, text: set[str]) -> bool:
    if isinstance(x, str):
        return True
    return isinstance(x, dict) and len(x) == 1 and x.get("property") in text


def validate(
    filter_: Any, *, temporal: bool, known: set[str], text: set[str] | None = None
) -> dict[str, Any]:
    if not is_expression(filter_):
        raise ApiError(400, "InvalidFilter", "filter must be a CQL2-JSON expression")
    bad = first_unsupported(filter_, temporal)
    if bad:
        raise ApiError(400, "UnsupportedOperator", f'CQL2 operator "{bad}" is not supported')

    def check(x: Any) -> None:
        if isinstance(x, list):
            for e in x:
                check(e)
        elif isinstance(x, dict) and "property" in x and len(x) == 1:
            if x["property"] not in known:
                raise ApiError(
                    400, "UnknownProperty", f'property "{x["property"]}" is not queryable'
                )
        elif is_expression(x):
            op, args = x["op"], x["args"]
            if op in ("and", "or") and len(args) < 2:
                raise ApiError(400, "InvalidFilter", f'"{op}" needs at least two arguments')
            if op in ORDERING and any(_is_text(a, text or set()) for a in args):
                raise ApiError(
                    400, "InvalidFilter", f'"{op}" compares numbers and times only, not text'
                )
            check(args)

    check(filter_)
    return dict(filter_)


class Evaluator:
    def __init__(self, n: int, lookup: Lookup) -> None:
        self.n = n
        self.lookup = lookup
        self.T = np.ones(n, dtype=bool)
        self.F = np.zeros(n, dtype=bool)

    def true(self) -> Truth:
        return Truth(self.T, self.T, self.F)

    def false(self) -> Truth:
        return Truth(self.F, self.F, self.T)

    def unknown(self) -> Truth:
        return Truth(self.F, self.F, self.F)

    def const(self, v: float) -> NumEnv:
        a = np.full(self.n, float(v))
        return NumEnv(a, a)

    def operand(self, x: Any) -> Env | list[Env]:
        if x is None:
            return NullEnv()
        if isinstance(x, bool):
            return SetEnv([frozenset([str(x).lower()])] * self.n)
        if isinstance(x, int | float):
            return self.const(x)
        if isinstance(x, str):
            return SetEnv([frozenset([x])] * self.n)
        if isinstance(x, list):
            return [self.operand(e) for e in x]  # type: ignore[misc]
        if isinstance(x, dict):
            if "property" in x and len(x) == 1:
                return self.lookup(x["property"]) or NullEnv()
            if "timestamp" in x:
                return self.const(from_iso(x["timestamp"]))
            if "interval" in x:
                a, b = x["interval"]
                return NumEnv(self._end(a, -np.inf, True), self._end(b, np.inf, False))
            if is_expression(x):
                return self.arithmetic(x)
        raise ApiError(400, "InvalidFilter", "unsupported operand")

    def _end(self, v: Any, open_: float, low: bool) -> Num:
        if v == "..":
            return np.full(self.n, open_)
        if isinstance(v, str):
            return np.full(self.n, from_iso(v))
        if isinstance(v, dict) and "property" in v:
            e = self.lookup(v["property"])
            if isinstance(e, NumEnv):
                return e.lo if low else e.hi
        return np.full(self.n, np.nan)

    def arithmetic(self, e: dict[str, Any]) -> Env:
        a, b = (self.operand(x) for x in e["args"][:2])
        if not isinstance(a, NumEnv) or not isinstance(b, NumEnv):
            return NullEnv()
        op = e["op"]
        if op == "+":
            return NumEnv(a.lo + b.lo, a.hi + b.hi)
        if op == "-":
            return NumEnv(a.lo - b.hi, a.hi - b.lo)
        if op in ("*", "/"):
            with np.errstate(divide="ignore", invalid="ignore"):
                if op == "*":
                    c = np.stack([a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi])
                else:
                    c = np.stack([a.lo / b.lo, a.lo / b.hi, a.hi / b.lo, a.hi / b.hi])
            lo, hi = c.min(axis=0), c.max(axis=0)
            if op == "/":
                # A divisor range that includes zero and other values could give any
                # quotient. A divisor that is only zero gives no value, like a missing
                # operand (FB-40).
                spans_zero = (b.lo <= 0) & (b.hi >= 0)
                none = ((b.lo == 0) & (b.hi == 0)) | np.isnan(a.lo) | np.isnan(b.lo)
                lo = np.where(none, np.nan, np.where(spans_zero, -np.inf, lo))
                hi = np.where(none, np.nan, np.where(spans_zero, np.inf, hi))
            return NumEnv(lo, hi)
        raise ApiError(400, "InvalidFilter", f'"{op}" is not an arithmetic operator')

    def compare(self, op: str, a: Env | list[Env], b: Env | list[Env]) -> Truth:
        if isinstance(a, NumEnv) and isinstance(b, NumEnv):
            present = ~(np.isnan(a.lo) | np.isnan(b.lo))
            with np.errstate(invalid="ignore"):
                if op == "=":
                    could = (a.lo <= b.hi) & (b.lo <= a.hi)
                    must = (a.lo == a.hi) & (b.lo == b.hi) & (a.lo == b.lo)
                elif op == "<>":
                    could = ~((a.lo == a.hi) & (b.lo == b.hi) & (a.lo == b.lo))
                    must = (a.hi < b.lo) | (b.hi < a.lo)
                elif op == "<":
                    could, must = a.lo < b.hi, a.hi < b.lo
                elif op == "<=":
                    could, must = a.lo <= b.hi, a.hi <= b.lo
                elif op == ">":
                    could, must = a.hi > b.lo, a.lo > b.hi
                elif op == ">=":
                    could, must = a.hi >= b.lo, a.lo >= b.hi
                else:
                    return self.false()
            return known_truth(could, must, present)
        if isinstance(a, NullEnv) or isinstance(b, NullEnv):
            return self.unknown()
        if isinstance(a, SetEnv) and isinstance(b, SetEnv) and op in ("=", "<>"):
            could = np.zeros(self.n, dtype=bool)
            must = np.zeros(self.n, dtype=bool)
            present = np.zeros(self.n, dtype=bool)
            for i, (vals, lits) in enumerate(zip(a.values, b.values, strict=True)):
                lit = next(iter(lits), None)
                if lit is None or not vals:
                    continue
                present[i] = True
                if op == "=":
                    could[i], must[i] = lit in vals, vals == {lit}
                else:
                    could[i], must[i] = vals != {lit}, lit not in vals
            return known_truth(could, must, present)
        return self.false()

    def evaluate(self, e: dict[str, Any]) -> Truth:
        op, args = e["op"], e["args"]
        if op in ("and", "or"):
            parts = [self.evaluate(x) for x in args]
            if op == "and":
                return Truth(
                    np.logical_and.reduce([p.could for p in parts]),
                    np.logical_and.reduce([p.must for p in parts]),
                    np.logical_or.reduce([p.could_false for p in parts]),
                )
            return Truth(
                np.logical_or.reduce([p.could for p in parts]),
                np.logical_or.reduce([p.must for p in parts]),
                np.logical_and.reduce([p.could_false for p in parts]),
            )
        if op == "not":
            r = self.evaluate(args[0])
            return Truth(r.could_false, ~r.could & r.could_false, r.could)
        if op == "isNull":
            v = self.operand(args[0])
            if isinstance(v, NullEnv):
                return self.true()
            if isinstance(v, NumEnv | SetEnv):
                if isinstance(v, NumEnv):
                    empty = np.isnan(v.lo)
                else:
                    empty = np.array([not s for s in v.values], dtype=bool)
                if v.gaps is None:
                    return known_truth(empty, empty)
                # A bucket with some rows that have a value and some that do not: missing
                # could hold, and could fail. With no value at all it must hold.
                return Truth(empty | v.gaps, empty, ~empty)
            return self.false()
        if op == "like":
            v = self.operand(args[0])
            if isinstance(v, NullEnv):
                return self.unknown()
            if not isinstance(v, SetEnv) or not isinstance(args[1], str):
                return self.false()
            rx = _like(args[1])
            could = np.array([any(rx.match(s) for s in vals) for vals in v.values], dtype=bool)
            must = np.array([all(rx.match(s) for s in vals) for vals in v.values], dtype=bool)
            present = np.array([bool(vals) for vals in v.values], dtype=bool)
            return known_truth(could, must, present)
        if op == "between":
            v, lo, hi = (self.operand(x) for x in args[:3])
            a, b = self.compare(">=", v, lo), self.compare("<=", v, hi)
            return Truth(a.could & b.could, a.must & b.must, a.could_false | b.could_false)
        if op == "in":
            v = self.operand(args[0])
            lst = self.operand(args[1])
            if isinstance(v, NullEnv):
                return self.unknown()
            if not isinstance(lst, list):
                return self.false()
            if isinstance(v, SetEnv):
                lits = {s for e2 in lst if isinstance(e2, SetEnv) for s in e2.values[0]}
                could = np.array([bool(vals & lits) for vals in v.values], dtype=bool)
                must = np.array([vals <= lits for vals in v.values], dtype=bool)
                present = np.array([bool(vals) for vals in v.values], dtype=bool)
                return known_truth(could, must, present)
            rs = [self.compare("=", v, x) for x in lst]
            if not rs:
                return self.false()
            return Truth(
                np.logical_or.reduce([r.could for r in rs]),
                np.logical_or.reduce([r.must for r in rs]),
                np.logical_and.reduce([r.could_false for r in rs]),
            )
        if op == "s_intersects":
            return self.spatial(args[1])
        if op in TEMPORAL:
            a2, b2 = self.operand(args[0]), self.operand(args[1])
            if isinstance(a2, NullEnv) or isinstance(b2, NullEnv):
                return self.unknown()
            if not isinstance(a2, NumEnv) or not isinstance(b2, NumEnv):
                return self.false()
            with np.errstate(invalid="ignore"):
                tr = {
                    "t_intersects": (a2.lo <= b2.hi) & (b2.lo <= a2.hi),
                    "t_before": a2.hi < b2.lo,
                    "t_after": a2.lo > b2.hi,
                    "t_during": (a2.lo > b2.lo) & (a2.hi < b2.hi),
                    "t_overlaps": (a2.lo < b2.lo) & (a2.hi > b2.lo) & (a2.hi < b2.hi),
                    "t_contains": (b2.lo > a2.lo) & (b2.hi < a2.hi),
                }[op]
            return known_truth(tr, tr, ~np.isnan(a2.lo) & ~np.isnan(b2.lo))
        return self.compare(op, self.operand(args[0]), self.operand(args[1]))

    def spatial(self, g: Any) -> Truth:
        """A point against a box or a polygon; an edge counts as inside. A bucket holds
        rows at many positions and records only their mean, so it could match any area:
        it is kept, never left out (FR-66)."""
        x = self.lookup("__lon")
        y = self.lookup("__lat")
        if not isinstance(x, NumEnv) or not isinstance(y, NumEnv) or not isinstance(g, dict):
            return self.false()
        if "bbox" in g:
            w, s, e, n = g["bbox"][:4]
            r = (x.lo >= w) & (x.lo <= e) & (y.lo >= s) & (y.lo <= n)
        elif g.get("type") == "Polygon":
            r = points_in_polygon(x.lo, y.lo, g["coordinates"])
        else:
            return self.false()
        point = ~(np.isinf(x.lo) & np.isinf(x.hi))
        return Truth(r | ~point, r & point, ~r | ~point)


def _on_ring(x: Num, y: Num, ring: Sequence[Sequence[float]]) -> Bool:
    on = np.zeros(x.shape, dtype=bool)
    for (xi, yi), (xj, yj) in itertools.pairwise([(p[0], p[1]) for p in ring]):
        with np.errstate(invalid="ignore"):
            cross = (xj - xi) * (y - yi) - (yj - yi) * (x - xi)
        within = (x >= min(xi, xj)) & (x <= max(xi, xj)) & (y >= min(yi, yj)) & (y <= max(yi, yj))
        on |= (np.abs(cross) <= 1e-12) & within
    return on


def _in_ring(x: Num, y: Num, ring: Sequence[Sequence[float]]) -> Bool:
    inside = np.zeros(x.shape, dtype=bool)
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        with np.errstate(divide="ignore", invalid="ignore"):
            cross = ((yi > y) != (yj > y)) & (x < (xj - xi) * (y - yi) / (yj - yi) + xi)
        inside ^= cross
        j = i
    return inside


def points_in_polygon(x: Num, y: Num, rings: Sequence[Sequence[Sequence[float]]]) -> Bool:
    """Inside the outer ring or on its edge, and not strictly inside a hole."""
    inside = _in_ring(x, y, rings[0]) | _on_ring(x, y, rings[0])
    for hole in rings[1:]:
        inside &= ~_in_ring(x, y, hole) | _on_ring(x, y, hole)
    return inside


def _like(pattern: str) -> re.Pattern[str]:
    out = "".join(".*" if c == "%" else "." if c == "_" else re.escape(c) for c in pattern)
    return re.compile(f"^{out}$", re.S)
