// Model runner conformance fixtures (docs/spec/models/fixtures/) against the mock's
// JavaScript model runner. The service's Python runner runs them in
// service/tests/test_spec_models.py. Fixture behaviours are implemented here natively.
import { align, nearest } from '../../../mock/src/align.ts';
import { chunkSpans, orderModels, runModels } from '../../../mock/src/models.ts';
import { runSlice } from '../../spec/run.mjs';

const zeros = (n) => new Float64Array(n);

/** A model for a fixture descriptor and its behaviour (see the slice README). */
function fixtureModel({ behaviour = { kind: 'scale', factor: 1 }, ...descriptor }) {
  let chunkNo = 0;
  const out = descriptor.outputs[0]?.name;
  const input = descriptor.inputs[0];
  const process = (chunk, state) => {
    chunkNo += 1;
    const n = chunk.time.length;
    const x = chunk.columns[input];
    switch (behaviour.kind) {
      case 'scale':
        return { outputs: { [out]: Float64Array.from(x, (v) => v * behaviour.factor) } };
      case 'cumsum': {
        let sum = state.sum ?? 0;
        const o = Float64Array.from(x, (v) => (sum += v));
        state.sum = sum;
        return { outputs: { [out]: o } };
      }
      case 'fail':
        if (chunkNo === behaviour.atChunk) throw new Error('fixture failure');
        return { outputs: { [out]: zeros(n) } };
      case 'packSum': {
        // A multi-pack model: the sum of every pack's aligned input, missing ones skipped.
        const al = align(chunk);
        const o = new Float64Array(al.time.length);
        for (const p of Object.keys(al.values))
          al.values[p][input].forEach((v, i) => {
            if (Number.isFinite(v)) o[i] += v;
          });
        return { outputs: { [out]: o } };
      }
      case 'annotate':
        return {
          outputs: { [out]: zeros(n) },
          annotations: [
            { time_start: 0, time_end: 0, geometry: null, note: '', type: behaviour.type },
          ],
        };
      default:
        throw new Error(`unknown fixture behaviour ${behaviour.kind}`);
    }
  };
  return { descriptor, path: '', source: '', process };
}

function columnSet({ time, lat, lon, columns, pack }) {
  const numeric = {};
  for (const [k, v] of Object.entries(columns)) numeric[k] = Float64Array.from(v);
  return {
    time: Float64Array.from(time),
    pack: pack ?? time.map(() => 'pack1'),
    lat: Float64Array.from(lat),
    lon: Float64Array.from(lon),
    numeric,
    text: {},
  };
}

runSlice(
  'models',
  '[FR-22] [FR-23] [FR-25]',
  {
    orderModels: ({ models }) => {
      const descriptors = models.map((m) => ({
        name: m.name,
        version: '1',
        inputs: m.inputs,
        outputs: m.outputs.map((name) => ({ name, unit: '', kind: 'continuous' })),
        annotations: [],
        seed: 0,
      }));
      try {
        return {
          result: orderModels(descriptors.map((d) => fixtureModel(d))).map(
            (m) => m.descriptor.name,
          ),
        };
      } catch (e) {
        if (String(e.message).includes('cycle')) return { error: 'cycle' };
        throw e;
      }
    },
    nearest: ({ target, source, tolerance }) =>
      [...nearest(target, source, tolerance)].map((i) => (i < 0 ? null : i)),
    chunkSpans: ({ rows, chunkRows }) =>
      chunkSpans(columnSet({ ...rows, lat: [], lon: [], columns: {} }), chunkRows),
    runModels: async ({ rows, chunkRows, models }) => {
      const r = await runModels(
        columnSet(rows),
        models.map(fixtureModel),
        {},
        {
          hangMs: 10_000,
          chunkRows,
        },
      );
      const annotations = {};
      for (const a of r.annotations) annotations[a.model] = (annotations[a.model] ?? 0) + 1;
      return {
        outputs: Object.fromEntries(
          Object.entries(r.derived).map(([k, v]) => [
            k,
            [...v].map((x) => (Number.isFinite(x) ? x : null)),
          ]),
        ),
        outcomes: r.outcomes.map((o) => [o.name, o.outcome]),
        annotations,
      };
    },
  },
  { whole: ['orderModels'] },
);
