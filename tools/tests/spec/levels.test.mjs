// Overview level conformance fixtures (docs/spec/levels/fixtures/) against the shared
// contract rules and the mock's level builder. The service runs them in
// service/tests/test_spec_levels.py.
import {
  bucketStart,
  chooseCollection,
  circularStats,
  modeWithCounts,
} from '../../../contracts/src/rules.ts';
import { buildLevel } from '../../../mock/src/dataset.ts';
import { runSlice } from '../../spec/run.mjs';

const num = (v) => (v === null ? null : Number.isNaN(v) ? null : v);

function levelRows(rows, kinds) {
  const { time, lat, lon, pack, ...params } = rows;
  const numeric = {};
  const text = {};
  for (const [k, v] of Object.entries(params)) {
    if (kinds[k] === 'categorical' || kinds[k] === 'text') text[k] = v;
    else numeric[k] = Float64Array.from(v.map((x) => (x === null ? NaN : x)));
  }
  return {
    time: Float64Array.from(time),
    pack: pack ?? time.map(() => ''),
    lat: Float64Array.from(lat),
    lon: Float64Array.from(lon),
    numeric,
    text,
  };
}

runSlice('levels', '[FR-31] [FR-34]', {
  chooseResolution: ({ windowSeconds, packs }) => chooseCollection(windowSeconds, packs).collection,
  bucketStart: ({ t, seconds }) => bucketStart(t, seconds),
  circularStats: ({ degrees }) => circularStats(degrees.map((d) => (d === null ? NaN : d))),
  modeWithCounts: ({ values }) => modeWithCounts(values),
  buildLevel: ({ seconds, rows, kinds }) => {
    const lv = buildLevel(levelRows(rows, kinds), kinds, seconds);
    return [...lv.start].map((start, g) => {
      const b = { start, n: lv.n[g], lat: lv.lat[g], lon: lv.lon[g] };
      if (rows.pack) b.pack = lv.pack[g];
      for (const [name, c] of Object.entries(lv.columns)) {
        if (c.kind === 'continuous')
          b[name] = { min: num(c.min[g]), max: num(c.max[g]), mean: num(c.mean[g]) };
        else if (c.kind === 'circular')
          b[name] = { cmean: num(c.cmean[g]), cspread: num(c.cspread[g]) };
        else b[name] = { mode: c.mode[g], counts: c.counts[g] };
      }
      return b;
    });
  },
});
