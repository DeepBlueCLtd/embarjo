/**
 * The contract suite against the real service over HTTP (V-01). Runs when
 * EMBARJO_SERVICE_URL is set; areas the service does not yet implement are skipped and
 * reported, from contracts/service-areas.json (the list only grows).
 */
import { readFileSync } from 'node:fs';
import { describe, test } from 'vitest';
import { httpTransport } from '../src/transport';
import type { Area } from './suite';
import { defineContractTests } from './suite';

const base = process.env.EMBARJO_SERVICE_URL;
const areas = new Set<Area>(
  JSON.parse(readFileSync(new URL('../service-areas.json', import.meta.url), 'utf8')).implemented,
);

if (base) {
  defineContractTests({
    name: 'service',
    raw: httpTransport(base),
    areas,
    fixtures: {
      goodModel: {
        path: 'models/turn_rate.py',
        descriptor: {
          name: 'turn_rate',
          version: '1.0.0',
          inputs: ['nav_heading'],
          outputs: [
            { name: 'rate', unit: '°/s', kind: 'continuous' },
            { name: 'manoeuvre', unit: '', kind: 'categorical' },
          ],
          annotations: [],
          seed: 0,
        },
      },
      crashingModel: {
        path: 'models/bad_crash.py',
        descriptor: {
          name: 'bad_crash',
          version: '1.0.0',
          inputs: ['ctd_temperature'],
          outputs: [{ name: 'value', unit: '°C', kind: 'continuous' }],
          annotations: [],
          seed: 0,
        },
      },
    },
  });
} else {
  describe('service contract tests', () => {
    test.skip('EMBARJO_SERVICE_URL not set: real-service contract tests skipped and reported', () => {});
  });
}
