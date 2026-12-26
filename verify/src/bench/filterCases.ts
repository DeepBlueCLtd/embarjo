/**
 * The filter bench's ready-made cases: each sets a filter on the bench's synthetic trip
 * that shows one awkward point of filtering, with a line on what to look for. Several
 * are where independent checks found faults in the service in December 2026.
 */
import type { Area, Condition } from './filter';

export interface Case {
  id: string;
  label: string;
  note: string;
  collection: string;
  exact?: boolean;
  join?: 'and' | 'or';
  conditions: Condition[];
  area: Area;
}

const NO_AREA: Area = { kind: 'none', box: [], outer: [], hole: [] };
const condition = (
  c: Partial<Condition> & Pick<Condition, 'parameter' | 'operator'>,
): Condition => ({
  over: '',
  value: '',
  value2: '',
  not: false,
  ...c,
});
/** A box whose sides run along legs of the survey and through readings' own positions. */
const BOX: Area = {
  kind: 'box',
  box: [
    [-16.15, 48.51],
    [-16.1, 48.53],
  ],
  outer: [],
  hole: [],
};

export const CASES: Case[] = [
  {
    id: 'warm',
    label: 'A plain condition',
    note: 'Temperature above 12 °C: the warm patch in the middle of the survey. Readings with no temperature are dropped, and the note under the reply counts them.',
    collection: 'observations',
    conditions: [condition({ parameter: 'temperature', operator: '>', value: '12' })],
    area: NO_AREA,
  },
  {
    id: 'edge',
    label: 'Readings on an edge',
    note: 'The box\u2019s south and north sides run along two legs of pack 1, and its west and east sides pass through readings. An edge is inside the area, so every one of those readings must be kept.',
    collection: 'observations',
    conditions: [],
    area: BOX,
  },
  {
    id: 'hole',
    label: 'A hole in an area',
    note: 'A shape with a hole (dashed). Readings inside the hole must be dropped; readings on the hole\u2019s own edge are still in the area and must be kept.',
    collection: 'observations',
    conditions: [],
    area: {
      kind: 'shape',
      box: [],
      outer: [
        [-16.18, 48.505],
        [-16.07, 48.505],
        [-16.07, 48.545],
        [-16.18, 48.545],
      ],
      hole: [
        [-16.15, 48.515],
        [-16.1, 48.515],
        [-16.1, 48.535],
        [-16.15, 48.535],
      ],
    },
  },
  {
    id: 'missing',
    label: 'Missing values',
    note: 'Not (temperature above 11.5 °C). A reading with no temperature is neither above nor not above, so it is dropped here as well as by the plain condition. Pack 1 has a minute without temperature and pack 2 single gaps.',
    collection: 'observations',
    conditions: [condition({ parameter: 'temperature', operator: '>', value: '11.5', not: true })],
    area: NO_AREA,
  },
  {
    id: 'zero',
    label: 'Dividing by zero',
    note: 'Depth divided by speed, above 30. The speed is exactly zero for five seconds at the start of each leg: there the division has no value, and the readings are dropped by this filter and by its opposite.',
    collection: 'observations',
    conditions: [condition({ parameter: 'depth', over: 'speed', operator: '>', value: '30' })],
    area: NO_AREA,
  },
  {
    id: 'level-area',
    label: 'An area on a summary level',
    note: 'The same box, asked of one-minute summaries. A bucket records only the mean position of its readings, so the service cannot tell which buckets reach into the box and keeps them all. Tick "filter exactly" to see only the buckets with a reading inside.',
    collection: 'observations-1m',
    conditions: [],
    area: BOX,
  },
  {
    id: 'level-missing',
    label: 'Missing values on a summary level',
    note: 'Temperature is missing, asked of one-minute summaries. A bucket in which only some readings lack a temperature must still be kept, or a matching reading would be left out.',
    collection: 'observations-1m',
    conditions: [condition({ parameter: 'temperature', operator: 'missing' })],
    area: NO_AREA,
  },
];
