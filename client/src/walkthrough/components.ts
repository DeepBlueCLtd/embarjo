/**
 * The sub-systems the walkthrough draws (architecture §1 and §3), where they sit on the
 * stage, and the connections messages travel along. Positions are in a 1200 x 680 frame.
 */
export type NodeId =
  | 'client'
  | 'cli'
  | 'api'
  | 'edr'
  | 'catalogue'
  | 'jobs'
  | 'store'
  | 'csv'
  | 'import'
  | 'runner'
  | 'levels';

export interface NodeDef {
  id: NodeId;
  title: string;
  detail: string;
  x: number;
  y: number;
  group: 'browser' | 'service' | 'files';
}

export const WIDTH = 1200;
export const HEIGHT = 680;

export const NODES: NodeDef[] = [
  {
    id: 'client',
    title: 'Analyst client',
    detail: 'Browser · panels · replay',
    x: 600,
    y: 70,
    group: 'browser',
  },
  {
    id: 'cli',
    title: 'Scientist command line',
    detail: 'helper/ CLI',
    x: 150,
    y: 230,
    group: 'browser',
  },
  {
    id: 'api',
    title: 'Service API',
    detail: 'OGC API · local-request guard',
    x: 600,
    y: 230,
    group: 'service',
  },
  { id: 'edr', title: 'Climatology', detail: 'EDR collection', x: 1050, y: 230, group: 'service' },
  {
    id: 'catalogue',
    title: 'Catalogue and model registry',
    detail: 'user.sqlite',
    x: 150,
    y: 400,
    group: 'files',
  },
  {
    id: 'jobs',
    title: 'Job queue and build worker',
    detail: 'One build at a time',
    x: 600,
    y: 400,
    group: 'service',
  },
  {
    id: 'store',
    title: 'Dataset store',
    detail: 'datasets/*.sqlite · disposable',
    x: 1050,
    y: 400,
    group: 'files',
  },
  {
    id: 'csv',
    title: 'Trip CSV folder',
    detail: 'Kept in place, never changed',
    x: 150,
    y: 590,
    group: 'files',
  },
  {
    id: 'import',
    title: 'Import and verification',
    detail: 'Order · check · quarantine · pair',
    x: 450,
    y: 590,
    group: 'service',
  },
  {
    id: 'runner',
    title: 'Model runner',
    detail: 'Chunks of 10 000 rows',
    x: 750,
    y: 590,
    group: 'service',
  },
  {
    id: 'levels',
    title: 'Overview levels',
    detail: '10 s · 1 min · 10 min · 1 h',
    x: 1050,
    y: 590,
    group: 'service',
  },
];

export const NODE = Object.fromEntries(NODES.map((n) => [n.id, n])) as Record<NodeId, NodeDef>;

/** Connections drawn faintly at all times; messages travel along these. */
export const EDGES: [NodeId, NodeId][] = [
  ['client', 'api'],
  ['cli', 'api'],
  ['api', 'edr'],
  ['api', 'catalogue'],
  ['api', 'jobs'],
  ['api', 'store'],
  ['jobs', 'import'],
  ['csv', 'import'],
  ['import', 'runner'],
  ['catalogue', 'runner'],
  ['edr', 'runner'],
  ['runner', 'levels'],
  ['levels', 'store'],
  ['jobs', 'catalogue'],
];

export const hasEdge = (a: NodeId, b: NodeId) =>
  EDGES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
