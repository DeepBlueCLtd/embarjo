# Scientist guide: writing models

Models turn a trip's measured data into derived parameters and annotations. They run when
a trip is imported or rebuilt, and on a cold start; never during replay or from the
analyst's browser. This guide covers writing, testing and registering one.

Every model also needs a model document, so that it can be reimplemented and verified:
see [Documenting a model](models/README.md) for the template, guidance and samples.

## 1. A model is one Python file

```python
import numpy as np
from embarjo_helper import Chunk, Context, Result

DESCRIPTOR = {
    "name": "surface_temp",          # lower case, digits, single underscores
    "version": "1.0.0",               # you set it; bump it when behaviour changes
    "inputs": ["temperature", "pressure"],
    "outputs": [{"name": "temperature", "unit": "°C", "kind": "continuous"}],
    "annotations": [],                # annotation types the model may emit
    "seed": 0,                        # seeds ctx.rng
}

def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    t, p = chunk["temperature"], chunk["pressure"]
    return Result(outputs={"temperature": t + 3 * (1 - np.exp(-p / 1.0094 / 80))})
```

- **Inputs** are parameter names. Measured ones are the normalised column name, the same
  in every sensor pack (for example `temperature`); another model's output is `{model}__{output}` (for example
  `surface_temp__temperature`). Models run in dependency order.
- **Chunks** arrive in time order, cut by time, at most 10 000 rows of any one pack.
  `chunk.time` is seconds since the epoch, UTC; `chunk.pack` names each row's pack;
  `chunk.lat`, `chunk.lon` and each input are NumPy arrays. Use `chunk.frame()` for a
  pandas DataFrame.
- **Scope** (descriptor `"scope"`): `"pack"` (the default) runs your model once per
  sensor pack, with separate state per pack, so a chunk holds one pack's rows and your
  outputs land on them. `"multi"` gives you every pack's rows for the span, plus a few
  rows either side (`chunk.core` marks the span's own rows); call `align(chunk)` to line
  the packs up and return one value per row of the result. Outputs land on the rows of
  the first pack in id order. Pack ids differ between trips, so never write one into a
  model.
- **`align(chunk, tolerance=0.5)`** is the only way to match packs: for each reading of
  the first pack it gives every pack's nearest reading within the tolerance (the earlier
  one on a tie), with NaN or None where a pack has no reading near enough. Read values
  as `aligned[pack, name]`, packs from `aligned.packs`. Nothing is interpolated.
- **State** is your own dict, kept between chunks. Keep anything you need from earlier
  rows there. You never see later rows, so results must not depend on where chunks
  split; `embarjo-model test` checks this.
- **Missing values** are NaN (numeric) or None (categorical). Pass them through; never
  fill them.
- **Outputs** have one value per input row. Kinds: `continuous`, `circular` (degrees),
  `categorical` (strings). Units must be known to the mapping.
- **Annotations**: return `Annotation(time_start, time_end, note, type, geometry)` in
  `Result.annotations` for detected features, using a type listed in the descriptor.
  Define `finish(state, ctx)` to close a feature still open at the end of the trip.
  Model annotations carry the model's name and version (and, for a per-pack model, the
  pack) and are regenerated on rebuild.
- **Reference data**: `ctx.units` gives units from the mapping.
  `ctx.climatology(variable, lat, lon, time)` gives climatology values at each row's
  position and UTC month (nearest grid cell; NaN where the climatology has no value).
  If the installed climatology has depth levels, pass each row's depth in metres as a
  fifth argument, `ctx.climatology(variable, lat, lon, time, depth)`: each row takes the
  level nearest its depth (the deeper of two equally near; NaN below the deepest level
  or where the depth is missing). Without it you get the shallowest level.
  It reads the app's climatology EDR collection (`/collections/climatology`) once per
  build and keeps it in memory, so call it as often as you like. Never open a
  climatology file yourself (FR-27). `embarjo-model test` reads it from the running app
  (`--service`); with the app closed, a model that asks for climatology fails and says
  so.

## 2. Test it from the command line

```
uv run embarjo-model test models/front_detector.py --with models/surface_temp.py
```

This runs your model on synthetic data through the same chunked runner the import uses,
prints a summary of each output, and checks the results are the same at chunk sizes of
997, 4 000 and 10 000 rows. Use `--kind heading=circular` for circular inputs.

## 3. Register it

With the app running:

```
uv run embarjo-model register models/front_detector.py
```

Keep scripts in `models/` in the user data folder; a script elsewhere is accepted with a
warning that it is not covered by backup or upgrade. Registration checks the descriptor
(required fields, inputs that exist, known units, no cycles, no duplicate outputs) and
runs the model on a synthetic chunk; each failed check is reported with its reason.
Registering marks affected datasets stale; the analyst chooses when to rebuild.

Other commands: `embarjo-model disable|enable|remove NAME`, `embarjo-model revert NAME
VERSION`, `embarjo-model list`, `embarjo-model hash SCRIPT`.

## 4. Code hash

At registration the tool records a hash of your script, every local module it imports,
and the helper version. If you edit the script afterwards, builds that need it stop with
"model X changed since registration; re-register or revert". Re-register to accept the
change.

## 5. When a model fails

A model that raises fails alone: its outputs are dropped, models that need them are
skipped, and the other models' results are kept. The analyst decides whether to keep the
partial build. A model that makes no progress for 120 s [proposed] is treated as hung.

## 6. Reference data: the mapping and the climatology

Both are installed from the command line, with the app running, and each install is
checked first: a rejected file changes nothing and says why. A valid install marks
datasets built on the old reference data stale; the analyst chooses when to rebuild.

**Mapping** (FR-17). The user data folder holds `mapping.csv`, your editable copy of the
mapping in force (written on first start, never overwritten by the app or an upgrade).
Edit it, then:

```
uv run embarjo-model mapping-install            # uses <user data>/mapping.csv
uv run embarjo-model mapping-install other.csv  # or name a file
```

Errors come back with their line and reason, for example an unknown kind, a missing unit,
or a climatology variable the installed climatology does not have, or has in another unit.

**Climatology** (FR-16). Drop the NetCDF file anywhere (the user data folder is a good
place), then:

```
uv run embarjo-model climatology-install climatology/new-climatology.nc
```

The file must hold, for every climatology variable the mapping names, monthly values on
time × latitude × longitude, or on time × depth × latitude × longitude with depths in
metres below the surface (positive down, any spacing), in the parameter's unit (spellings such as
`degC` for `°C` are accepted); a regular latitude/longitude grid (0–360 longitudes are
fine); and the 12 calendar months once each. The app keeps its own copy in
`climatology/` and serves it at once, without a restart.

## Examples

`helper/examples/models/` holds the demo models: `surface_temp.py`,
`front_detector.py`, `turn_rate.py`, and two deliberately bad ones, `bad_crash.py` and
`bad_hang.py`. Each of the first three has a model document in
`docs/models/`.
