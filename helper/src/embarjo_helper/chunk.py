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
#: ``climatology(variable, lat, lon, time) -> values`` (FR-27).
ClimatologyFn = Callable[[str, FloatArray, FloatArray, FloatArray], FloatArray]
#: Numeric columns are float64 with NaN for missing; categorical ones are object arrays
#: of str or None.
Column = npt.NDArray[Any]


@dataclass
class Chunk:
    """A time-ordered chunk of the paired data (about 10 000 rows).

    ``time`` is seconds since the epoch, UTC. ``columns`` holds the inputs the model
    asked for, by parameter name. A model never sees rows after the chunk (FR-22).
    """

    time: FloatArray
    lat: FloatArray
    lon: FloatArray
    columns: Mapping[str, Column]

    def __len__(self) -> int:
        return int(self.time.shape[0])

    def __getitem__(self, name: str) -> Column:
        return self.columns[name]

    def frame(self) -> pd.DataFrame:
        """The chunk as a pandas DataFrame indexed by UTC time (needs pandas)."""
        import pandas as pd

        index = pd.to_datetime((self.time * 1e9).astype(np.int64), unit="ns", utc=True)
        data: dict[str, Any] = {"lat": self.lat, "lon": self.lon, **self.columns}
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
    #: ``climatology(variable, lat, lon, time) -> values``; None when not available.
    climatology: ClimatologyFn | None = None
    rng: np.random.Generator = field(init=False)

    def __post_init__(self) -> None:
        self.rng = np.random.default_rng(self.seed)
