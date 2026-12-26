/**
 * The filter bench (VV-14): a reader sets conditions or draws an area on a recorded track
 * and sees which readings the real service keeps. The page imports its own small
 * synthetic trip, asks once for every reading, and after each filtered reply works the
 * filter out a second way (filter.ts) and says whether the two agree.
 */
import type { VerifyHost } from '../host';
import { CASES_FOLDER } from './casesTrip';
import {
  bucketOf,
  compareBuckets,
  compareReadings,
  evaluate,
  filterOf,
  inRing,
  LEVELS,
  NotChecked,
  OPERATOR_LABELS,
  OPERATORS,
  readBuckets,
  readIds,
  readReadings,
  type Area,
  type Bucket,
  type Choices,
  type Condition,
  type Expression,
  type Operator,
  type Reading,
  type Verdict,
} from './filter';
import { CASES, type Case } from './filterCases';
import { coastLines, createMap, type LonLat } from './map';
import { ask, el, note, say, showRefusal, showReply, start, tracer } from './page';

const PACK_COLOURS = ['#0b5cad', '#c8641e', '#1a7f4b', '#7a3fa8'];
const DROPPED = '#c3ccd5';
const WRONG = '#d11a2a';
const num = (v: number) => String(Math.round(v * 1e4) / 1e4);
const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 19);

const choices: Choices = {
  conditions: [],
  area: { kind: 'none', box: [], outer: [], hole: [] },
  join: 'and',
};
let level: (typeof LEVELS)[number] = LEVELS[0];
let exact = false;

let host: VerifyHost | null = null;
let traced: (path: string) => Promise<string> = async () => '';
let dataset = '';
let window_ = '';
/** Parameter name to whether it is numeric, in the order the service lists them. */
const parameters = new Map<string, boolean>();
let all: Reading[] = [];
let packs: string[] = [];

/** What the last reply showed. */
let keptIds = new Set<string>();
let keptBuckets: Bucket[] = [];
/** The readings the page's own working keeps (drawn on a level, where the reply has none). */
let mine = new Set<string>();
let verdict: Verdict | null = null;
let shownSeconds = 0;
let picked: Reading | null = null;
let ring: 'outer' | 'hole' = 'outer';
let tapReads = false;
let sends = 0;

// The request ---------------------------------------------------------------------------

function requestPath(hasFilter: boolean): string {
  const q = [`dataset=${dataset}`, `datetime=${window_}`, 'limit=200000'];
  // A filtered reply of readings need carry only which readings were kept.
  if (hasFilter && level.seconds === 0) q.push('properties=pack');
  if (hasFilter) q.push('filter-lang=cql2-json');
  if (hasFilter && exact && level.seconds > 0) q.push('raw-filter=true');
  return `/collections/${level.collection}/items?${q.join('&')}`;
}

/** Write the request for the choices, and send it. */
function changed(sendNow = true): void {
  const filter = filterOf(choices, (name) => parameters.get(name) ?? false);
  el<HTMLTextAreaElement>('request').value = requestPath(filter !== null);
  el<HTMLTextAreaElement>('body').value = filter === null ? '' : JSON.stringify(filter, null, 2);
  el('exact-label').hidden = level.seconds === 0;
  const shape = choices.area.kind === 'shape';
  el('ring-outer').hidden = el('ring-hole').hidden = !shape;
  el('undo').hidden = el('clear').hidden = choices.area.kind === 'none';
  el('ring-outer').setAttribute('aria-pressed', String(ring === 'outer'));
  el('ring-hole').setAttribute('aria-pressed', String(ring === 'hole'));
  map.draw();
  if (sendNow) void send();
}

async function send(): Promise<void> {
  if (!host || !dataset) return;
  const turn = ++sends;
  const path = el<HTMLTextAreaElement>('request').value.trim();
  const bodyText = el<HTMLTextAreaElement>('body').value.trim();
  const status = el('status');
  status.className = '';
  status.textContent = 'Sending…';
  let filter: unknown = null;
  if (bodyText) {
    try {
      filter = JSON.parse(bodyText);
    } catch (e) {
      status.className = 'refused';
      status.textContent = `Not sent: the filter is not JSON (${String(e)}).`;
      return;
    }
  }
  const reply = await ask(host, bodyText ? 'POST' : 'GET', path, bodyText ? filter : undefined);
  if (turn !== sends) return;
  const ok = showReply(reply);
  keptIds = new Set();
  keptBuckets = [];
  mine = new Set();
  verdict = null;
  picked = null;

  const collection = /^\/collections\/([^/]+)\/items/.exec(path)?.[1];
  const asked = LEVELS.find((l) => l.collection === collection);
  shownSeconds = asked?.seconds ?? 0;
  if (!ok) showRefusal(reply);
  else if (!asked) el('summary').textContent = 'Shown raw only: not a collection of readings.';
  else {
    const matches = (r: Reading) => filter === null || evaluate(filter, r) === true;
    try {
      mine = new Set(all.filter(matches).map((r) => r.id));
    } catch (e) {
      if (!(e instanceof NotChecked)) throw e;
    }
    if (asked.seconds === 0) describeReadings(reply.doc, filter);
    else describeBuckets(reply.doc, filter, asked.seconds, reply.headers['x-uuv-filter-mode']);
  }
  el('trace').textContent = await traced(path);
  if (turn !== sends) return;
  drawStrip();
  map.draw();
  status.dataset.done = String(turn);
}

const byPack = (count: (pack: string) => number) => packs.map((p) => `${p} ${count(p)}`).join(', ');

function describeReadings(doc: unknown, filter: unknown): void {
  const ids = readIds(doc);
  keptIds = new Set(ids);
  const matched = (doc as { numberMatched?: number }).numberMatched;
  el('summary').textContent =
    `Kept ${ids.length} of ${all.length} readings ` +
    `(${byPack((p) => ids.filter((id) => id.split(':')[1] === p).length)}).`;
  if (matched !== ids.length)
    note('bad', `The reply counts ${matched} matches but holds ${ids.length}.`);
  if (filter === null) {
    const same = ids.length === all.length;
    return note(
      same ? 'good' : 'bad',
      same ? 'No filter: every reading is returned.' : 'No filter, yet readings are missing.',
    );
  }
  verdict = compareReadings(filter, all, ids);
  note(verdict.agrees === null ? 'see' : verdict.agrees ? 'good' : 'bad', verdict.text);
  edgeNote(filter);
  unknownNote(filter);
}

function describeBuckets(doc: unknown, filter: unknown, seconds: number, mode?: string): void {
  keptBuckets = readBuckets(doc);
  const every = new Set(all.map((r) => bucketOf(r, seconds))).size;
  el('summary').textContent =
    `Kept ${keptBuckets.length} of ${every} buckets ` +
    `(${byPack((p) => keptBuckets.filter((b) => b.pack === p).length)}), ` +
    (mode ? `filtered ${mode === 'exact' ? 'exactly' : 'by bucket'}.` : 'no filter.');
  if (filter === null || (mode !== 'bucket' && mode !== 'exact')) {
    const same = keptBuckets.length === every;
    return note(
      same ? 'good' : 'bad',
      same ? 'No filter: every bucket is returned.' : 'No filter, yet buckets are missing.',
    );
  }
  verdict = compareBuckets(filter, all, keptBuckets, seconds, mode);
  note(verdict.agrees === null ? 'see' : verdict.agrees ? 'good' : 'bad', verdict.text);
  if (mode === 'bucket' && keptBuckets.length === every && verdict.onlyService.length)
    note(
      'see',
      'Every bucket was kept. Tick "filter exactly" to have the readings filtered first.',
    );
  unknownNote(filter);
}

/** The areas of a filter, wherever they sit in it. */
function areasOf(e: unknown): unknown[] {
  const x = e as Expression | null;
  if (!x || !Array.isArray(x.args)) return [];
  return x.op === 's_intersects' ? [x.args[1]] : x.args.flatMap(areasOf);
}

/** How many readings lie exactly on an area's edge, and whether the service kept them. */
function edgeNote(filter: unknown): void {
  const areas = areasOf(filter);
  if (areas.length !== 1 || (filter as Expression).op !== 's_intersects') return;
  const a = areas[0] as { bbox?: number[]; coordinates?: LonLat[][] };
  const rings: LonLat[][] = a.bbox
    ? [
        [
          [a.bbox[0]!, a.bbox[1]!],
          [a.bbox[2]!, a.bbox[1]!],
          [a.bbox[2]!, a.bbox[3]!],
          [a.bbox[0]!, a.bbox[3]!],
        ],
      ]
    : (a.coordinates ?? []);
  const onEdge = all.filter((r) =>
    rings.some((ringOf) => inRing(ringOf, [r.lon, r.lat]) === 'edge'),
  );
  if (onEdge.length === 0) return;
  const kept = onEdge.filter((r) => keptIds.has(r.id)).length;
  note(
    kept === onEdge.length ? 'good' : 'bad',
    `${onEdge.length} readings lie exactly on an edge of the area` +
      (rings.length > 1 ? ' or of its hole' : '') +
      `; the service kept ${kept === onEdge.length ? 'all of them' : `${kept} of them`}. An edge is inside the area.`,
  );
}

/** How many readings the filter can say nothing about (a missing value, a zero divisor). */
function unknownNote(filter: unknown): void {
  let unknown = 0;
  try {
    for (const r of all) if (evaluate(filter, r) === null) unknown++;
  } catch {
    return;
  }
  if (unknown)
    note(
      'see',
      `For ${unknown} readings the filter is neither true nor false (a missing value, or a division by zero), so they are dropped; they would be dropped by the opposite filter too.`,
    );
}

// The map and the strip -----------------------------------------------------------------

const canvas = el<HTMLCanvasElement>('map');
const map = createMap(canvas, { lon: -16.125, lat: 48.526, degPerPx: 0.0006 }, { over, tap });
const colourOf = (pack: string) => PACK_COLOURS[packs.indexOf(pack) % PACK_COLOURS.length]!;
const onLevel = () => shownSeconds > 0;
/** Is a reading shown as kept: by the service's reply, or on a level by the page's working. */
const shownKept = (r: Reading) => (onLevel() ? mine.has(r.id) : keptIds.has(r.id));

function over(g: CanvasRenderingContext2D): void {
  for (const pass of [false, true])
    for (const r of all) {
      if (shownKept(r) !== pass) continue;
      const [x, y] = map.px(r.lon, r.lat);
      g.fillStyle = pass ? colourOf(r.pack) : DROPPED;
      g.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  // A level's buckets, at the positions the reply gave: filled when a reading in the
  // bucket matches by the page's own working, hollow when none does.
  const full = new Set(all.filter((r) => mine.has(r.id)).map((r) => bucketOf(r, shownSeconds)));
  for (const b of keptBuckets) {
    const [x, y] = map.px(b.lon, b.lat);
    g.beginPath();
    g.arc(x, y, 6, 0, Math.PI * 2);
    g.fillStyle = full.has(`${b.pack} ${b.start}`) ? colourOf(b.pack) : '#fff';
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = colourOf(b.pack);
    g.stroke();
  }
  // Where the two methods differ.
  if (verdict && !onLevel()) {
    const wrong = new Set([...verdict.onlyService, ...verdict.onlyPage]);
    g.strokeStyle = WRONG;
    g.lineWidth = 2;
    for (const r of all)
      if (wrong.has(r.id)) {
        const [x, y] = map.px(r.lon, r.lat);
        g.strokeRect(x - 5, y - 5, 10, 10);
      }
  }
  // The area.
  const a = choices.area;
  g.strokeStyle = g.fillStyle = '#d6246e';
  g.lineWidth = 2;
  const path = (points: LonLat[], close: boolean) => {
    if (!points.length) return;
    g.beginPath();
    points.forEach((p, i) => {
      const [x, y] = map.px(...p);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    if (close) g.closePath();
    g.stroke();
    for (const p of points) {
      const [x, y] = map.px(...p);
      g.beginPath();
      g.arc(x, y, 4, 0, Math.PI * 2);
      g.fill();
    }
  };
  if (a.kind === 'box' && a.box.length === 2) {
    const [p, q] = a.box as [LonLat, LonLat];
    path([p, [q[0], p[1]], q, [p[0], q[1]]], true);
  } else if (a.kind === 'box') path(a.box, false);
  if (a.kind === 'shape') {
    path(a.outer, a.outer.length >= 3);
    g.setLineDash([5, 4]);
    path(a.hole, a.hole.length >= 3);
    g.setLineDash([]);
  }
  if (picked) {
    const [x, y] = map.px(picked.lon, picked.lat);
    g.strokeStyle = '#1b2733';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, 8, 0, Math.PI * 2);
    g.stroke();
  }
}

/** Time along the trip, one row for each pack: colour where kept, grey where dropped. */
function drawStrip(): void {
  const strip = el<HTMLCanvasElement>('strip');
  const w = strip.clientWidth;
  const h = strip.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  strip.width = Math.round(w * ratio);
  strip.height = Math.round(h * ratio);
  const g = strip.getContext('2d')!;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (!all.length) return;
  const t0 = all[0]!.time;
  const t1 = all[all.length - 1]!.time + 1;
  const rowHeight = h / Math.max(1, packs.length);
  const x = (t: number) => ((t - t0) / (t1 - t0)) * w;
  const wide = Math.max(1, w / (t1 - t0));
  for (const pass of [false, true])
    for (const r of all) {
      if (shownKept(r) !== pass) continue;
      g.fillStyle = pass ? colourOf(r.pack) : DROPPED;
      g.fillRect(x(r.time), packs.indexOf(r.pack) * rowHeight + 2, wide, rowHeight - 9);
    }
  // A level's kept buckets, as a line under their span of time.
  for (const b of keptBuckets) {
    g.fillStyle = '#1b2733';
    const from = x(Math.max(b.start, t0));
    g.fillRect(
      from,
      (packs.indexOf(b.pack) + 1) * rowHeight - 5,
      x(Math.min(b.start + shownSeconds, t1)) - from - 1,
      3,
    );
  }
  el('legend').textContent =
    `Time from ${clock(t0)} to ${clock(t1)} UTC, a row for each pack (${packs.join(', ')}): colour where a reading ` +
    (onLevel()
      ? 'matches by the page\u2019s own working, grey where it does not; a dark line under each bucket the service kept. On the map a kept bucket is a circle, hollow when no reading in it matches.'
      : 'was kept, grey where it was dropped.');
}

function tap(x: number, y: number): void {
  const p = map.place(x, y).map((v) => Number(num(v))) as LonLat;
  if (tapReads) {
    let best: Reading | null = null;
    let near = 18;
    for (const r of all) {
      const [rx, ry] = map.px(r.lon, r.lat);
      const d = Math.hypot(rx - x, ry - y);
      if (d < near) [best, near] = [r, d];
    }
    picked = best;
    el('readout').textContent = best ? describe(best) : 'No reading there.';
    return map.draw();
  }
  const a = choices.area;
  if (a.kind === 'none') {
    el('readout').textContent = 'Choose a kind of area below the map first, then tap its corners.';
    return;
  }
  if (a.kind === 'box') a.box = a.box.length === 1 ? [a.box[0]!, p] : [p];
  else a[ring].push(p);
  changed();
}

/** One reading in words: its values, what the service did, and the page's own result. */
function describe(r: Reading): string {
  const values = Object.entries(r.values)
    .filter(([name]) => parameters.has(name) && !name.includes('__'))
    .map(([name, v]) => `${name} ${v === null ? 'missing' : String(v)}`)
    .join(', ');
  let own = '';
  const body = el<HTMLTextAreaElement>('body').value.trim();
  if (body)
    try {
      const result = evaluate(JSON.parse(body), r);
      own = ` The page's own result for it: ${result === null ? 'neither true nor false' : String(result)}.`;
    } catch {
      own = '';
    }
  const did = onLevel()
    ? `Its bucket was ${keptBuckets.some((b) => `${b.pack} ${b.start}` === bucketOf(r, shownSeconds)) ? 'kept' : 'dropped'} by the service.`
    : `The service ${keptIds.has(r.id) ? 'kept' : 'dropped'} it.`;
  return `${r.pack} at ${clock(r.time)}, ${num(r.lon)}, ${num(r.lat)}: ${values}. ${did}${own}`;
}

// Controls ------------------------------------------------------------------------------

const option = (value: string, text: string) =>
  Object.assign(document.createElement('option'), { value, text });

function conditionRow(c: Condition): HTMLElement {
  const row = document.createElement('div');
  row.className = 'condition';
  const numeric = parameters.get(c.parameter) ?? false;
  const not = Object.assign(document.createElement('input'), { type: 'checkbox', checked: c.not });
  const notLabel = Object.assign(document.createElement('label'), { className: 'check' });
  notLabel.append(not, 'not');
  const parameter = document.createElement('select');
  parameter.setAttribute('aria-label', 'Parameter');
  parameter.append(...[...parameters.keys()].map((name) => option(name, name)));
  parameter.value = c.parameter;
  const over = document.createElement('select');
  over.setAttribute('aria-label', 'Divided by');
  over.append(
    option('', 'as it is'),
    ...[...parameters].filter(([, n]) => n).map(([name]) => option(name, `÷ ${name}`)),
  );
  over.value = c.over;
  over.hidden = !numeric;
  const operator = document.createElement('select');
  operator.setAttribute('aria-label', 'Comparison');
  operator.append(
    ...OPERATORS.filter((o) => numeric || ['=', '<>', 'missing'].includes(o)).map((o) =>
      option(o, OPERATOR_LABELS[o]),
    ),
  );
  operator.value = c.operator;
  const input = (key: 'value' | 'value2') => {
    const box = Object.assign(document.createElement('input'), { type: 'text', value: c[key] });
    box.setAttribute('aria-label', key === 'value' ? 'Value' : 'Upper value');
    if (numeric) box.inputMode = 'decimal';
    box.onchange = () => {
      c[key] = box.value;
      changed();
    };
    return box;
  };
  const value = input('value');
  const value2 = input('value2');
  value.hidden = c.operator === 'missing';
  value2.hidden = c.operator !== 'between';
  const remove = Object.assign(document.createElement('button'), { textContent: '✕' });
  remove.setAttribute('aria-label', 'Remove the condition');
  const redo = () => {
    renderConditions();
    changed();
  };
  not.onchange = () => {
    c.not = not.checked;
    changed();
  };
  parameter.onchange = () => {
    c.parameter = parameter.value;
    if (!parameters.get(c.parameter)) {
      c.over = '';
      if (!['=', '<>', 'missing'].includes(c.operator)) c.operator = '=';
    }
    redo();
  };
  over.onchange = () => {
    c.over = over.value;
    changed();
  };
  operator.onchange = () => {
    c.operator = operator.value as Operator;
    redo();
  };
  remove.onclick = () => {
    choices.conditions.splice(choices.conditions.indexOf(c), 1);
    redo();
  };
  row.append(notLabel, parameter, over, operator, value, value2, remove);
  return row;
}

const renderConditions = () =>
  el('conditions').replaceChildren(...choices.conditions.map(conditionRow));

/** Put a case's choices on the page and send it. */
function apply(c: Case): void {
  choices.conditions = c.conditions.map((x) => ({ ...x }));
  choices.area = structuredClone(c.area) as Area;
  choices.join = c.join ?? 'and';
  level = LEVELS.find((l) => l.collection === c.collection) ?? LEVELS[0];
  exact = c.exact ?? false;
  ring = 'outer';
  el<HTMLSelectElement>('level').value = level.collection;
  el<HTMLInputElement>('exact').checked = exact;
  el<HTMLSelectElement>('join').value = choices.join;
  el<HTMLSelectElement>('area-kind').value = choices.area.kind;
  el('case-note').textContent = c.note;
  for (const b of el('cases').querySelectorAll('button'))
    b.setAttribute('aria-pressed', String(b.dataset.case === c.id));
  renderConditions();
  changed();
}

function controls(): void {
  for (const c of CASES) {
    const b = Object.assign(document.createElement('button'), { textContent: c.label });
    b.dataset.case = c.id;
    b.onclick = () => apply(c);
    el('cases').append(b);
  }
  const levelSelect = el<HTMLSelectElement>('level');
  levelSelect.append(...LEVELS.map((l) => option(l.collection, l.label)));
  levelSelect.onchange = () => {
    level = LEVELS.find((l) => l.collection === levelSelect.value) ?? LEVELS[0];
    changed();
  };
  el<HTMLInputElement>('exact').onchange = () => {
    exact = el<HTMLInputElement>('exact').checked;
    changed();
  };
  el<HTMLSelectElement>('join').onchange = () => {
    choices.join = el<HTMLSelectElement>('join').value as 'and' | 'or';
    changed();
  };
  el('add').onclick = () => {
    const first = [...parameters].find(([, numeric]) => numeric)?.[0] ?? '';
    choices.conditions.push({
      parameter: first,
      over: '',
      operator: '>',
      value: '',
      value2: '',
      not: false,
    });
    renderConditions();
  };
  const kind = el<HTMLSelectElement>('area-kind');
  kind.onchange = () => {
    choices.area = { kind: kind.value as Area['kind'], box: [], outer: [], hole: [] };
    ring = 'outer';
    changed();
  };
  const setRing = (to: 'outer' | 'hole') => () => {
    ring = to;
    changed(false);
  };
  el('ring-outer').onclick = setRing('outer');
  el('ring-hole').onclick = setRing('hole');
  el('undo').onclick = () => {
    const a = choices.area;
    (a.kind === 'box' ? a.box : a[ring]).pop();
    changed();
  };
  el('clear').onclick = () => {
    choices.area = { kind: choices.area.kind, box: [], outer: [], hole: [] };
    changed();
  };
  const mode = (reads: boolean) => {
    tapReads = reads;
    el('mode-set').setAttribute('aria-pressed', String(!reads));
    el('mode-read').setAttribute('aria-pressed', String(reads));
  };
  el('mode-set').onclick = () => mode(false);
  el('mode-read').onclick = () => mode(true);
  el('send').onclick = () => void send();
  el('zin').onclick = () => map.zoom(0.6);
  el('zout').onclick = () => map.zoom(1 / 0.6);
  el('fit').onclick = fitTrack;
  new ResizeObserver(drawStrip).observe(el('strip'));
}

function fitTrack(): void {
  if (!all.length) return;
  const lons = all.map((r) => r.lon);
  const lats = all.map((r) => r.lat);
  map.fit(Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats), 0.01);
}

// Starting ------------------------------------------------------------------------------

/** Import the page's own synthetic trip, as the analyst client would, and wait for it. */
async function importTrip(h: VerifyHost): Promise<string> {
  const folder = `${h.manifest.tripRoot}/${CASES_FOLDER}`;
  const accepted = await ask(h, 'POST', '/processes/trip-import/execution', {
    inputs: { folder, label: 'Filter cases (synthetic)', on_existing: 'rebuild' },
  });
  const job = (accepted.doc as { jobID?: string } | null)?.jobID;
  if (!job) throw new Error(`the import was refused: ${accepted.text}`);
  for (;;) {
    const state = (await ask(h, 'GET', `/jobs/${job}`)).doc as {
      status: string;
      message: string;
      dataset: string;
    };
    if (state.status === 'successful') return state.dataset;
    if (!['accepted', 'queued', 'running'].includes(state.status))
      throw new Error(`the import ${state.status}: ${state.message}`);
    say(`Importing the synthetic trip: ${state.message}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function main(): Promise<void> {
  controls();
  host = await start();
  if (!host) return;
  const ready = el('state').textContent;
  traced = tracer(host);
  Object.assign(window, { embarjoBench: { host } });
  dataset = await importTrip(host);
  const catalogue = (await ask(host, 'GET', '/collections/datasets/items')).doc as {
    features: { id: string; properties: { time_start: string; time_end: string } }[];
  };
  const d = catalogue.features.find((f) => f.id === dataset)!.properties;
  window_ = `${d.time_start}/${d.time_end}`;
  const queryables = (
    (await ask(host, 'GET', `/collections/observations/queryables?dataset=${dataset}`)).doc as {
      properties: Record<string, { type: string }>;
    }
  ).properties;
  for (const [name, q] of Object.entries(queryables))
    if (name !== 'time' && name !== 'geometry') parameters.set(name, q.type === 'number');
  // Every reading, once, without a filter: what the page's own working reads.
  all = readReadings((await ask(host, 'GET', requestPath(false))).doc);
  packs = [...new Set(all.map((r) => r.pack))].sort();
  map.coastline = coastLines((await ask(host, 'GET', '/collections/ne-coastline/items')).doc);
  say(`${ready} Imported a synthetic trip of ${all.length} readings from ${packs.length} packs.`);
  fitTrack();
  el<HTMLButtonElement>('send').disabled = false;
  apply(CASES[0]!);
}

main().catch((err: unknown) => say(`Failed: ${String(err)}`));
