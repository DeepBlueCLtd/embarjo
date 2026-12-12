# Example models

Demo models for the SYNTHETIC demo trips, written against `embarjo_helper`. They match
the mock's JavaScript models (`mock/src/demo-models.ts`) so both backends produce the same
derived parameters and annotations. `bad_crash.py` and `bad_hang.py` are deliberately bad,
to show that a failing model fails alone (FR-25, V-05).

Try one through the same chunked runner the import uses:

```
uv run embarjo-model test helper/examples/models/front_detector.py --with helper/examples/models/surface_temp.py
```
