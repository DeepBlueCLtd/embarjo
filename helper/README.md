# helper/

The model helper library and command-line tool (C-12). Scientists write models as Python
source files against it; the service's build worker runs them through the same chunked
runner (FR-26). See [the scientist guide](../docs/scientist-guide.md).

| Module | What it does |
|---|---|
| `embarjo_helper/descriptor.py` | Descriptor, registration checks with reasons, dependency order (FR-19, FR-20, FR-22) |
| `embarjo_helper/chunk.py` | `Chunk`, `Result`, `Annotation`, `Context` (FR-22, FR-23) |
| `embarjo_helper/runner.py` | The chunked runner: time-cut chunks, per-pack and multi-pack scope, order, state, failure and skip, progress heartbeat (FR-22 to FR-25) |
| `embarjo_helper/align.py` | `align(chunk, tolerance=0.5)`: the one way multi-pack models match packs (FR-23, decision record 0007) |
| `embarjo_helper/loader.py` | Loads a script's `DESCRIPTOR`, `process` and `finish` |
| `embarjo_helper/hashing.py` | Code hash over the script, its local imports and the helper version (FR-19) |
| `embarjo_helper/testing.py` | Synthetic data and the chunk-size check (VV-03) |
| `embarjo_helper/cli.py` | `embarjo-model test`, `hash`, `register`, `disable`, `enable`, `remove`, `revert`, `list` |

It stays pure Python plus NumPy (pandas optional), so it also runs under Pyodide; a test
enforces this. Example models are in `helper/examples/models/`.

```
uv sync                      # from the repository root
uv run pytest                # helper tests
uv run embarjo-model test helper/examples/models/turn_rate.py --kind heading=circular
```
