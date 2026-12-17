// Import conformance fixtures (docs/spec/import/fixtures/) against the mock's import
// steps. The service runs the same fixtures in service/tests/test_spec_import.py.
import { toIso } from '../../../contracts/src/rules.ts';
import { datasetId } from '../../../mock/src/core.ts';
import { quarantineLimit } from '../../../mock/src/build.ts';
import { groupFiles, pairSensors, parseSensor } from '../../../mock/src/ingest.ts';
import { runSlice } from '../../spec/run.mjs';

const nullIfNaN = (v) => (typeof v === 'number' && Number.isNaN(v) ? null : v);

/** A sensor whose only parameter holds each row's index, so pairs can be read back. */
const series = (sensor, times) => ({
  sensor,
  files: [],
  time: Float64Array.from(times),
  lat: new Float64Array(times.length),
  lon: new Float64Array(times.length),
  numeric: { [`${sensor}_i`]: Float64Array.from(times.map((_t, i) => i)) },
  text: {},
});

runSlice('import', '[FR-03] [FR-04] [FR-05] [FR-06]', {
  groupFiles: ({ names }) =>
    Object.fromEntries(
      [...groupFiles(names.map((name) => ({ name, text: '' })))].map(([s, f]) => [
        s,
        f.map((x) => x.name),
      ]),
    ),
  datasetId: ({ hashes }) => datasetId(hashes),
  quarantineLimit: ({ total }) => quarantineLimit(total),
  parseSensor: async ({ sensor, files, kinds }) => {
    const mapping = new Map(Object.entries(kinds).map(([k, kind]) => [k, { kind }]));
    const q = [];
    const d = [];
    const b = [];
    const s = await parseSensor(sensor, files, mapping, q, d, b);
    return {
      times: [...s.time].map(toIso),
      quarantined: q.map((x) => [x.file, x.line]),
      dropped: d.map((x) => [x.file, x.line]),
      boundaries: b,
      rows: Object.fromEntries(s.files.map((f) => [f.name, f.rows])),
      columns: {
        ...Object.fromEntries(
          Object.entries(s.numeric).map(([k, v]) => [k, [...v].map(nullIfNaN)]),
        ),
        ...s.text,
      },
    };
  },
  pairSensors: ({ a, b }) => {
    const p = pairSensors(b ? [series('a', a), series('b', b)] : [series('a', a)]);
    const ia = p.numeric.a_i;
    const ib = p.numeric.b_i;
    return {
      pairs: [...ia].map((v, k) => [nullIfNaN(v), ib ? nullIfNaN(ib[k]) : null]),
      offsetStart: p.spans[0].offset_start,
      offsetEnd: p.spans[0].offset_end,
      warning: p.offsetWarning !== null,
    };
  },
});
