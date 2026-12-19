import type { TripSpec } from './generator';

/**
 * The demo trips for the mock and the project site (D-12). All SYNTHETIC: invented
 * positions, times and values, with planted fronts (ground truth) and awkward cases,
 * including three sensor packs with one starting late and one 0.4 s behind.
 */
export const DEMO_TRIPS: TripSpec[] = [
  {
    folder: 'demo-trips/north-atlantic-short',
    label: 'Synthetic: mid-latitude, 6 h',
    start: '2026-03-02T06:00:00Z',
    durationSeconds: 6 * 3600,
    lat: 48.5,
    lon: -16.2,
    heading: 250,
    speed: 1.5,
    rowsPerFile: 3600,
    packs: 3,
    packOffsets: [0.4, 0],
    seed: 101,
    fronts: [
      { kind: 'front', at: 5400, deltaT: -1.6, width: 300 },
      { kind: 'front', at: 15000, deltaT: 1.1, width: 240 },
    ],
    awkward: {
      lateStart: 95,
      gapAfterFile: { file: 2, seconds: 40 },
      exactRepeatsAfterFile: { file: 4, rows: 3 },
      badLines: [
        {
          file: 3,
          afterRow: 1200,
          text: '2026-03-02T08:20:00Z,48.4,-16.3,abc,41.2,50.1,250.00,1.500,50.00,survey',
        },
        { file: 5, afterRow: 10, text: '###recorder note###' },
      ],
      outOfOrder: { file: 2, afterRow: 500 },
    },
  },
  {
    folder: 'demo-trips/far-north',
    label: 'Synthetic: far north, 30 h',
    start: '2026-07-14T00:00:00Z',
    durationSeconds: 30 * 3600,
    lat: 79.2,
    lon: 5.5,
    heading: 20,
    speed: 1.2,
    rowsPerFile: 7200,
    packs: 2,
    seed: 202,
    fronts: [
      { kind: 'front', at: 20_000, deltaT: -2.0, width: 600 },
      { kind: 'front', at: 70_000, deltaT: 1.4, width: 400 },
      { kind: 'front', at: 95_000, deltaT: -0.9, width: 300 },
    ],
    awkward: { lateStart: 12 },
  },
  {
    folder: 'demo-trips/long-transect',
    label: 'Synthetic: mid-latitude, 3 days',
    start: '2026-05-10T00:00:00Z',
    durationSeconds: 72 * 3600,
    lat: 41.0,
    lon: -30.0,
    heading: 90,
    speed: 1.8,
    rowsPerFile: 14_400,
    packs: 2,
    seed: 303,
    fronts: [
      { kind: 'front', at: 50_000, deltaT: -1.2, width: 500 },
      { kind: 'front', at: 180_000, deltaT: 1.8, width: 700 },
    ],
    awkward: { lateStart: 3 },
  },
];
