// Import conformance fixtures (docs/spec/import/fixtures/) against the mock's import
// steps. The service runs the same fixtures in service/tests/test_spec_import.py.
import { toIso } from '../../../contracts/src/rules.ts';
import { datasetId } from '../../../mock/src/core.ts';
import {
  combinePacks,
  groupFiles,
  parsePack,
  quickLook,
  tripShapeProblem,
} from '../../../mock/src/ingest.ts';
import { runSlice } from '../../spec/run.mjs';

/**
 * A fixture file as the mock holds it: text. A file given as hex (not UTF-8 text) is read
 * the way a browser reads one, which leaves U+FFFD wherever the bytes are not UTF-8.
 */
const asText = (f) =>
  'hex' in f
    ? { name: f.name, text: new TextDecoder().decode(Uint8Array.from(Buffer.from(f.hex, 'hex'))) }
    : f;

const nullIfNaN = (v) => (typeof v === 'number' && Number.isNaN(v) ? null : v);

/** A pack holding only its times. */
const series = (pack, times) => ({
  pack,
  files: [],
  time: Float64Array.from(times),
  lat: new Float64Array(times.length),
  lon: new Float64Array(times.length),
  numeric: {},
  text: {},
});

runSlice('import', '[FR-02] [FR-03] [FR-04] [FR-05] [FR-06]', {
  quickLook: ({ files }) => quickLook(files),
  groupFiles: ({ names }) =>
    Object.fromEntries(
      [...groupFiles(names.map((name) => ({ name, text: '' })))].map(([s, f]) => [
        s,
        f.map((x) => x.name),
      ]),
    ),
  datasetId: ({ hashes }) => datasetId(hashes),
  tripShape: ({ files }) => tripShapeProblem(files.map(asText))?.code ?? null,
  parsePack: async ({ pack, files, kinds }) => {
    const mapping = new Map(Object.entries(kinds).map(([k, kind]) => [k, { kind }]));
    const q = [];
    const d = [];
    const b = [];
    const s = await parsePack(pack, files.map(asText), mapping, q, d, b);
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
  combinePacks: ({ packs }) => {
    const list = Object.keys(packs)
      .sort()
      .map((k) => series(k, packs[k]));
    const r = combinePacks(list);
    return {
      rows: r.pack.map((p, i) => [p, r.time[i]]),
      spans: list.map((p) => ({
        id: p.pack,
        first: p.time.length ? p.time[0] : null,
        last: p.time.length ? p.time[p.time.length - 1] : null,
        rows: p.time.length,
      })),
    };
  },
});
