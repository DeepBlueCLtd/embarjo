/**
 * The contract suite against the real service over HTTP (V-01). Runs when
 * EMBARJO_SERVICE_URL is set; areas the service does not yet implement are skipped and
 * reported, from contracts/service-areas.json (the list only grows).
 */
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { describe, test } from 'vitest';
import type { Transport } from '../src/transport';
import { ORIGIN, httpTransport } from '../src/transport';
import type { Area } from './suite';
import { defineContractTests } from './suite';

const base = process.env.EMBARJO_SERVICE_URL;
const areas = new Set<Area>(
  JSON.parse(readFileSync(new URL('../service-areas.json', import.meta.url), 'utf8')).implemented,
);

/**
 * fetch cannot set a Host header, so a request addressed to another host (the NFR-11
 * guard test) is sent with node:http to the service, carrying that Host.
 */
function serviceTransport(base: string): Transport {
  const fetchTransport = httpTransport(base);
  return async (req) => {
    const url = new URL(req.url);
    if (url.host === new URL(ORIGIN).host) return fetchTransport(req);
    const target = new URL(url.pathname + url.search, base);
    const body = req.body ? Buffer.from(await req.arrayBuffer()) : undefined;
    return new Promise((resolve, reject) => {
      const r = httpRequest(
        target,
        { method: req.method, headers: { ...Object.fromEntries(req.headers), host: url.host } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () =>
            resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500 })),
          );
        },
      );
      r.on('error', reject);
      r.end(body);
    });
  };
}

if (base) {
  defineContractTests({
    name: 'service',
    raw: serviceTransport(base),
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
