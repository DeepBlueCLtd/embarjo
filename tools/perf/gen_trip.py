"""Write a long SYNTHETIC trip for import timing (docs/spikes/import-performance.md).

    python tools/perf/gen_trip.py <out-dir> --days 240 --packs 2

One file per pack per day (86 400 rows at 1 Hz), written a day at a time so a trip of any
length fits in memory. Same header and number formats as the demo trips; values are
invented (a slow drifting track, smooth temperature with a step now and then). Clean data
only: no gaps, repeats or bad lines.
"""

from __future__ import annotations

import argparse
import datetime as dt
from pathlib import Path

import numpy as np

HEADER = "Time,Latitude,Longitude,Temperature,Conductivity,Pressure,Heading,Speed,Depth,Mode"
MODES = ("survey", "transit", "loiter")
DAY = 86_400
CLOCK = [f"T{h:02d}:{m:02d}:{s:02d}Z" for h in range(24) for m in range(60) for s in range(60)]


def day_lines(start: dt.date, day: int, pack: int, rng: np.random.Generator) -> list[str]:
    t = day * DAY + np.arange(DAY, dtype=np.float64)
    lat = 45 + 5 * np.sin(t / 2.0e6) + pack * 2e-6
    lon = -20 + 10 * np.sin(t / 3.1e6)
    step = 1.5 * (np.floor(t / 40_000) % 2)  # a planted step every ~11 h
    temp = 13 + 2 * np.sin(t / 5.0e5) + step + rng.normal(0, 0.01, DAY) + pack * 0.02
    cond = 38 + 0.28 * temp + rng.normal(0, 0.005, DAY)
    depth = 10 + 5 * np.sin(t / 900) + rng.normal(0, 0.02, DAY)
    pres = depth * 1.01 + rng.normal(0, 0.01, DAY)
    head = (90 + 60 * np.sin(t / 7200) + rng.normal(0, 0.05, DAY)) % 360
    speed = 1.5 + 0.2 * np.sin(t / 3600) + rng.normal(0, 0.01, DAY)
    mode = (np.floor(t / 5400) % 3).astype(int)
    date = (start + dt.timedelta(days=day)).isoformat()
    return [
        f"{date}{c},{a:.6f},{b:.6f},{te:.4f},{co:.4f},{pr:.2f},{he:.2f},{sp:.3f},{de:.2f},{MODES[mo]}"
        for c, a, b, te, co, pr, he, sp, de, mo in zip(
            CLOCK,
            lat.tolist(),
            lon.tolist(),
            temp.tolist(),
            cond.tolist(),
            pres.tolist(),
            head.tolist(),
            speed.tolist(),
            depth.tolist(),
            mode.tolist(),
            strict=True,
        )
    ]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("out", type=Path)
    ap.add_argument("--days", type=int, required=True)
    ap.add_argument("--packs", type=int, default=2)
    ap.add_argument("--start", default="2026-01-01")
    args = ap.parse_args()
    start = dt.date.fromisoformat(args.start)
    args.out.mkdir(parents=True, exist_ok=True)
    for pack in range(args.packs):
        rng = np.random.default_rng(1000 + pack)
        for day in range(args.days):
            lines = day_lines(start, day, pack, rng)
            path = args.out / f"PACK{pack + 1}_{day + 1:04d}.csv"
            path.write_text(HEADER + "\n" + "\n".join(lines) + "\n", encoding="utf-8")
    rows = args.days * DAY * args.packs
    print(f"{args.out}: {args.days * args.packs} files, {rows} rows")


if __name__ == "__main__":
    main()
