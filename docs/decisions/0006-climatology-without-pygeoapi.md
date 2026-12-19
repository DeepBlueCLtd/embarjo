# 0006. Climatology served by our own xarray reader (Spike 8 outcome)

**Status:** Proposed, 19 December 2026; needs the owner's sign-off.
**Decides:** how the climatology EDR collection is served once a real NetCDF is installed
(SRD FR-16, FR-27, AR-01, C-08), settling the time-box in decision record 0001.

## Context

Decision record 0001 kept pygeoapi only for the climatology, with its stock xarray EDR
provider mounted at `/collections/climatology/**`, time-boxed to Spike 8, with a
fallback of "reading the NetCDF directly with xarray behind the same paths" if the stock
provider could not meet the needs, including reloading after an install.

Spike 8 (19 December 2026) mounted pygeoapi 0.25.0 with the stock `xarray-edr` provider
over a synthetic 1° monthly NetCDF and ran the contract's queries (§2.8):

- **No `area` query.** The provider offers `position` and `cube` only; the contract and
  the client use `area`.
- **`cube` misses small boxes and then fails.** It selects cell centres inside the box,
  so a trip's box that lies within one cell (the usual case) selects nothing, and the
  provider then fails with an index error (HTTP 500). Our contract returns every cell the
  box touches.
- **Month semantics differ.** `datetime` selects stored time stamps; the contract treats
  any time as its calendar month and allows intervals that wrap past December.
- **No climatology version** in the collection description, which builds need to detect
  a climatology replaced under them (FR-16, FR-27); and units come back in another shape.
- **Reload** works only by reopening the file on every request (pygeoapi's configuration
  is fixed at import). On Windows an open file cannot be replaced, so installing over a
  file in use would fail.
- **Weight.** pygeoapi brings dozens of packages (Flask, SQLAlchemy, pyproj and others)
  into the portable folder for one collection.

Making it fit would mean a custom provider or patching responses: coupling to pygeoapi
internals, which decision record 0001 and `AGENTS.md` rule out.

## Decision

Take decision record 0001's fallback. Our service serves `/collections/climatology/**`
itself (as it already did for the synthetic field):

- `climatology-install` validates the NetCDF with **xarray** (netCDF4 engine) against the
  mapping: every climatology variable the mapping names must be present on
  time × latitude × longitude, in the parameter's unit (spelling variants such as `degC`
  for `°C` are the same unit); the grid must be regular; the time axis must hold the 12
  calendar months once each. 0–360 longitudes and descending latitudes are accepted as
  the same places.
- A valid file is copied into the user data folder (`climatology/<version>.nc`), read
  once into memory and swapped in under the service's lock: the collection reloads
  without a restart, and no file stays open. Its version is the file name and the first
  12 hex digits of its SHA-256.
- pygeoapi is not a dependency. xarray, netCDF4 and cftime are, pinned and hash-locked
  (NFR-12); no GDAL.

## Consequences

- We own EDR conformance for this collection, as we already do for the others. The
  contract tests are the evidence.
- The response shape, the `area` query and month semantics stay as the contract and the
  mock already have them (contract v0.7 records the install and error behaviour).
- `AGENTS.md`'s pygeoapi rule now has nothing to apply to. It stays, in case pygeoapi
  returns.
- **Open, for the scientists' file (R-01):** depth levels are rejected (surface monthly
  means only); a file above 20 million values is rejected [proposed]. Both can be
  revisited once the real file is known.
