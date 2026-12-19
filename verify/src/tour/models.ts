/**
 * The registrations the tour sends, playing the part of the helper's command-line tool.
 * On the PC the tool reads the descriptor from the script; a test holds these to the
 * example scripts, so that the page sends what the tool would.
 */
export interface Registered {
  path: string;
  descriptor: {
    name: string;
    version: string;
    inputs: string[];
    outputs: { name: string; unit: string; kind: string }[];
    annotations: string[];
    seed: number;
  };
}

export const TURN_RATE: Registered = {
  path: 'models/turn_rate.py',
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
};

export const BAD_HANG: Registered = {
  path: 'models/bad_hang.py',
  descriptor: {
    name: 'bad_hang',
    version: '1.0.0',
    inputs: ['temperature'],
    outputs: [{ name: 'value', unit: '°C', kind: 'continuous' }],
    annotations: [],
    seed: 0,
  },
};
