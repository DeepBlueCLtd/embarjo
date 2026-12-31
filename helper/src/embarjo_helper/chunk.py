"""What a model sees and returns (FR-22, FR-23)."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import numpy as np
import numpy.typing as npt

if TYPE_CHECKING:  # pragma: no cover
    import pandas as pd

FloatArray = npt.NDArray[np.float64]
#: ``climatology(variable, lat, lon, time) -> values`` (FR-27). Where the climatology has
#: depth levels a fifth argument, ``depth`` (metres, positive down), chooses the level
#: nearest each depth; without it the shallowest level answers.
ClimatologyFn = Callable[..., FloatArray]
#: Numeric columns are float64 with NaN for missing; categorical ones are object arrays
#: of str or None.
Column = npt.NDArray[Any]


#: The pack id used when data has no pack column (one pack).
DEFAULT_PACK = "pack1"


@dataclass
class Chunk:
    """A time-ordered chunk of pack readings (about 10 000 rows per pack).

    ``time`` is seconds since the epoch, UTC; ``pack`` is each row's sensor pack id.
    ``columns`` holds the inputs the model asked for, by parameter name. A model never
    sees rows after the chunk (FR-22).

    A per-pack model (scope ``pack``) gets one pack's rows. A multi-pack model (scope
    ``multi``) gets every pack's rows for the same time span, plus rows within the
    alignment tolerance either side; ``core`` marks the rows inside the span, and
    ``timeline`` names the pack whose rows its outputs follow (the first pack in id
    order). It matches packs only with ``align`` (FR-23).
    """

    time: FloatArray
    lat: FloatArray
    lon: FloatArray
    columns: Mapping[str, Column]
    pack: Column | None = None
    core: npt.NDArray[np.bool_] | None = None
    timeline: str | None = None

    def __post_init__(self) -> None:
        n = int(self.time.shape[0])
        if self.pack is None:
            self.pack = np.full(n, DEFAULT_PACK, dtype=object)
        if self.core is None:
            self.core = np.ones(n, dtype=bool)
        if self.timeline is None:
            present = sorted({str(p) for p in self.pack})
            self.timeline = present[0] if present else DEFAULT_PACK

    def __len__(self) -> int:
        return int(self.time.shape[0])

    def __getitem__(self, name: str) -> Column:
        return self.columns[name]

    @property
    def packs(self) -> list[str]:
        """The pack ids present in this chunk, in id order."""
        assert self.pack is not None
        return sorted({str(p) for p in self.pack})

    def frame(self) -> pd.DataFrame:
        """The chunk as a pandas DataFrame indexed by UTC time (needs pandas)."""
        import pandas as pd

        index = pd.to_datetime((self.time * 1e9).astype(np.int64), unit="ns", utc=True)
        data: dict[str, Any] = {
            "pack": self.pack,
            "lat": self.lat,
            "lon": self.lon,
            **self.columns,
        }
        return pd.DataFrame(data, index=index)


@dataclass
class Annotation:
    """A feature the model detected; becomes a model annotation (FR-47)."""

    time_start: float
    time_end: float
    note: str
    #: One of the descriptor's annotation types.
    type: str
    #: GeoJSON geometry, or None.
    geometry: dict[str, Any] | None = None


@dataclass
class Result:
    """Outputs by output name (one value per input row) and any annotations."""

    outputs: Mapping[str, Column]
    annotations: list[Annotation] = field(default_factory=list)


@dataclass
class Context:
    """Run context: the descriptor's seed, units from the mapping, reference data."""

    seed: int
    units: Mapping[str, str]
    #: ``climatology(variable, lat, lon, time[, depth]) -> values``; None when not available.
    climatology: ClimatologyFn | None = None
    rng: np.random.Generator = field(init=False)

    def __post_init__(self) -> None:
        self.rng = np.random.default_rng(self.seed)
