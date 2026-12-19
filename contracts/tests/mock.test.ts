/** The contract suite against the mock, in-process (V-01: blocking). */
import { createMock } from '@embarjo/mock';
import { AREAS, defineContractTests } from './suite';

const mock = await createMock({
  seedDemo: false,
  stepDelayMs: 2,
  hangMs: 2000,
  verification: true,
});

defineContractTests({
  name: 'mock',
  raw: mock.handle,
  areas: new Set(AREAS),
  removeSourceFile: (folder, name) => mock.instrumentation.removeSourceFile(folder, name),
  fixtures: {
    goodModel: {
      path: 'models/turn_rate.js',
      descriptor: {
        name: 'turn_rate',
        version: '1.0.0',
        inputs: ['heading'],
        outputs: [
          { name: 'rate', unit: '°/s', kind: 'continuous' },
          { name: 'manoeuvre', unit: '', kind: 'categorical' },
        ],
        annotations: [],
        seed: 0,
      },
    },
    crashingModel: {
      path: 'models/bad_crash.js',
      descriptor: {
        name: 'bad_crash',
        version: '1.0.0',
        inputs: ['temperature'],
        outputs: [{ name: 'value', unit: '°C', kind: 'continuous' }],
        annotations: [],
        seed: 0,
      },
    },
  },
});
