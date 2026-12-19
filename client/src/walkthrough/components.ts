/**
 * The sub-systems the walkthrough draws (architecture §1 and §3), and one layout per
 * process: where each component sits, and the connections messages travel along. A
 * process shows only the components it uses; the rest are hidden. Layouts have two rows
 * so the page stays shallow (it fits a tablet held landscape).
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
  group: 'browser' | 'service' | 'files';
}

/** The frame layouts are drawn in. */
export const WIDTH = 1200;
export const HEIGHT = 400;
/** Centre lines of the two rows, and the channel between them where connectors turn. */
export const ROW_Y = [76, 324] as const;
export const CHANNEL_Y = (ROW_Y[0] + ROW_Y[1]) / 2;

export const NODES: NodeDef[] = [
  { id: 'client', title: 'Analyst client', detail: 'Browser · panels · replay', group: 'browser' },
  { id: 'cli', title: 'Scientist command line', detail: 'helper/ CLI', group: 'browser' },
  { id: 'api', title: 'Service API', detail: 'OGC API · local-request guard', group: 'service' },
  { id: 'edr', title: 'Climatology', detail: 'EDR collection', group: 'service' },
  {
    id: 'catalogue',
    title: 'Catalogue and model registry',
    detail: 'user.sqlite',
    group: 'files',
  },
  {
    id: 'jobs',
    title: 'Job queue and build worker',
    detail: 'One build at a time',
    group: 'service',
  },
  { id: 'store', title: 'Dataset store', detail: 'datasets/*.sqlite · disposable', group: 'files' },
  { id: 'csv', title: 'Trip CSV folder', detail: 'Kept in place, never changed', group: 'files' },
  {
    id: 'import',
    title: 'Import and verification',
    detail: 'Order · check · quarantine · tag pack',
    group: 'service',
  },
  { id: 'runner', title: 'Model runner', detail: 'Chunks of 10 000 rows', group: 'service' },
  {
    id: 'levels',
    title: 'Overview levels',
    detail: '10 s · 1 min · 10 min · 1 h',
    group: 'service',
  },
];

export const NODE = Object.fromEntries(NODES.map((n) => [n.id, n])) as Record<NodeId, NodeDef>;

export type LayoutId = 'overview' | 'import' | 'explore' | 'scientist';

export interface Layout {
  /** Each shown component: its centre x, and its row (0 top, 1 bottom). */
  at: Partial<Record<NodeId, [number, 0 | 1]>>;
  /** Connections drawn at all times while the layout is shown. */
  edges: [NodeId, NodeId][];
  /** Where a step's work lands when it names a component this layout hides. */
  fold: NodeId;
}

const col = (c: number) => 100 + 200 * c;

const FULL: Layout['at'] = {
  client: [col(0), 0],
  api: [col(1), 0],
  jobs: [col(2), 0],
  catalogue: [col(3), 0],
  edr: [col(4), 0],
  cli: [col(0), 1],
  csv: [col(1), 1],
  import: [col(2), 1],
  runner: [col(3), 1],
  levels: [col(4), 1],
  store: [col(5), 1],
};

const BUILD_EDGES: [NodeId, NodeId][] = [
  ['client', 'api'],
  ['api', 'jobs'],
  ['jobs', 'catalogue'],
  ['csv', 'api'],
  ['csv', 'import'],
  ['jobs', 'import'],
  ['import', 'runner'],
  ['catalogue', 'runner'],
  ['edr', 'runner'],
  ['runner', 'levels'],
  ['levels', 'store'],
  ['api', 'catalogue'],
];

export const LAYOUTS: Record<LayoutId, Layout> = {
  overview: {
    at: FULL,
    edges: [...BUILD_EDGES, ['cli', 'api']],
    fold: 'jobs',
  },
  import: {
    at: { ...FULL, cli: undefined },
    edges: BUILD_EDGES,
    fold: 'jobs',
  },
  explore: {
    at: {
      client: [250, 0],
      api: [600, 0],
      store: [950, 0],
      catalogue: [600, 1],
    },
    edges: [
      ['client', 'api'],
      ['api', 'store'],
      ['api', 'catalogue'],
    ],
    fold: 'api',
  },
  scientist: {
    // The rebuild at the end is shown on the build worker as a whole; the import process
    // shows its inside.
    at: {
      cli: [150, 0],
      api: [450, 0],
      client: [750, 0],
      catalogue: [150, 1],
      runner: [450, 1],
      jobs: [750, 1],
      store: [1050, 1],
    },
    edges: [
      ['cli', 'api'],
      ['api', 'client'],
      ['api', 'runner'],
      ['api', 'catalogue'],
      ['api', 'jobs'],
      ['catalogue', 'runner'],
      ['runner', 'jobs'],
      ['jobs', 'store'],
      ['jobs', 'catalogue'],
    ],
    fold: 'jobs',
  },
};

export const shown = (layout: Layout, id: NodeId) => layout.at[id] !== undefined;

// Routing -------------------------------------------------------------------------------

export interface Route {
  a: NodeId;
  b: NodeId;
  /** SVG path from a to b: horizontal and vertical runs joined by rounded corners. */
  d: string;
}

const RADIUS = 14;
const LANES = [0, -12, 12, -24, 24, -36, 36];

/** A path through points, with each corner rounded. */
export function roundedPath(points: [number, number][]): string {
  const pts = points.filter(
    (p, i) => i === 0 || p[0] !== points[i - 1]![0] || p[1] !== points[i - 1]![1],
  );
  let d = `M ${pts[0]![0]} ${pts[0]![1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1]!;
    const [x, y] = pts[i]!;
    const [nx, ny] = pts[i + 1]!;
    const r = Math.min(RADIUS, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    const inX = x - Math.sign(x - px) * r;
    const inY = y - Math.sign(y - py) * r;
    const outX = x + Math.sign(nx - x) * r;
    const outY = y + Math.sign(ny - y) * r;
    d += ` L ${inX} ${inY} Q ${x} ${y} ${outX} ${outY}`;
  }
  const last = pts.at(-1)!;
  return `${d} L ${last[0]} ${last[1]}`;
}

/**
 * Orthogonal routes for a layout's connections. Neighbours in a row join straight;
 * components above each other join with a vertical line; everything else turns in the
 * channel between the rows, each connection in its own lane so lines do not overlap.
 */
export function routeLayout(layout: Layout): Route[] {
  const at = layout.at;
  let lane = 0;
  const routes: Route[] = [];
  for (const [a, b] of layout.edges) {
    const pa = at[a];
    const pb = at[b];
    if (!pa || !pb) continue;
    const [ax, ar] = pa;
    const [bx, br] = pb;
    const ay = ROW_Y[ar];
    const by = ROW_Y[br];
    let points: [number, number][];
    const between = Object.values(at).some(
      (p) => p && p[1] === ar && p[0] > Math.min(ax, bx) && p[0] < Math.max(ax, bx),
    );
    if (ar === br && !between) {
      points = [
        [ax, ay],
        [bx, by],
      ];
    } else if (ax === bx) {
      points = [
        [ax, ay],
        [bx, by],
      ];
    } else {
      // Leave and arrive a little off centre, towards each other, so a connection that
      // turns does not run on top of a straight vertical one.
      const k = lane++;
      const off = Math.sign(bx - ax) * (26 + 10 * (k % 3));
      const y = CHANNEL_Y + LANES[k % LANES.length]!;
      points = [
        [ax + off, ay],
        [ax + off, y],
        [bx - off, y],
        [bx - off, by],
      ];
    }
    routes.push({ a, b, d: roundedPath(points) });
  }
  return routes;
}
