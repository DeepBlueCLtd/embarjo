/**
 * The EDR query bench (VV-14): a reader chooses a query type, sets its inputs on a map,
 * and sees the request, the real service's reply and the answer drawn. The service is the
 * one the tour uses: our Python, in this tab. Every value shown comes from a reply.
 */
import { ORIGIN } from '@embarjo/contracts';
import { startHost, type VerifyHost } from '../host';
import { ensureIsolated } from '../isolation';
import {
  bboxOf,
  cellAt,
  cellsOffShape,
  COLLECTION,
  colour,
  extent,
  halfCell,
  INPUT_OF,
  MONTH_NAMES,
  nullCount,
  num,
  QUERY_TYPES,
  readCoverage,
  requestPath,
  sameValues,
  valueAt,
  type Coverage,
  type Inputs,
  type LonLat,
  type QueryType,
} from './edr';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (text: string) => (el('state').textContent = text);
const ANSWERED: QueryType[] = ['position', 'area', 'cube'];

const HINTS: Record<QueryType, string> = {
  position: 'Tap the map to choose a place. The request is sent at each tap.',
  radius: 'Tap the map to choose a place. The service does not offer this type.',
  area: 'Tap the map to add the corners of a shape, three or more.',
  cube: 'Tap two opposite corners of a box.',
  trajectory: 'Tap the map to add points of a path. The service does not offer this type.',
  corridor: 'Tap the map to add points of a path. The service does not offer this type.',
  locations: 'No inputs. The service does not offer this type.',
  items: 'No inputs. The service does not offer this type.',
  instances: 'No inputs. The service does not offer this type.',
};

const inputs: Inputs = {
  type: 'position',
  point: [-20.3, 55.4],
  box: [
    [-30, 48],
    [-12, 60],
  ],
  shape: [
    [-32, 47],
    [-10, 50],
    [-18, 62],
  ],
  parameters: [],
  months: null,
};

interface Reply {
  path: string;
  status: number;
  bytes: number;
  ms: number;
  text: string;
  doc: unknown;
}

const view = { lon: -20, lat: 54, degPerPx: 0.12 };
let host: VerifyHost | null = null;
let coastline: LonLat[][] = [];
let gridExtent: number[] | null = null;
let coverage: Coverage | null = null;
/** The shape or box the drawn answer was asked for, and the cell a check found. */
let found: { x: number; y: number; hx: number; hy: number } | null = null;
let picked: { x: number; y: number } | null = null;
let boxTaps = 0;
let tapReads = false;
let traceSince = 0;
let sends = 0;
let rawText = '';

// Requests ------------------------------------------------------------------------------

async function get(path: string): Promise<Reply> {
  const began = performance.now();
  const out = await host!.call({
    method: 'GET',
    url: ORIGIN + encodeURI(path),
    headers: [],
    body: null,
  });
  const text = new TextDecoder().decode(out.body);
  let doc: unknown = null;
  try {
    doc = JSON.parse(text);
  } catch {
    // Not JSON: the raw text is shown as it came.
  }
  return {
    path,
    status: out.status,
    bytes: out.body.length,
    ms: performance.now() - began,
    text,
    doc,
  };
}

/** The service's own record of the last request to a path (contract §9), as one line. */
async function traced(path: string): Promise<string> {
  interface Event {
    kind: string;
    seq: number;
    method?: string;
    path?: string;
    query?: string;
    response?: { status: number; bytes: number };
  }
  const page = (await get(`/_trace?since=${traceSince}&limit=500`)).doc as {
    events: Event[];
    next: number;
  } | null;
  if (!page?.events) return '';
  traceSince = page.next;
  const route = path.split('?')[0];
  const e = page.events.filter((v) => v.kind === 'http' && v.path === route).pop();
  if (!e) return '';
  return `The service's own trace, event ${e.seq}: ${e.method} ${e.path}${
    e.query ? `?${decodeURIComponent(e.query)}` : ''
  } answered ${e.response?.status}, ${e.response?.bytes} bytes.`;
}

function note(kind: 'good' | 'bad' | 'see', text: string): void {
  const li = document.createElement('li');
  li.className = kind;
  li.textContent = text;
  el('notes').append(li);
}

function showRaw(all = false): void {
  const limit = 20_000;
  const cut = !all && rawText.length > limit;
  el('raw').textContent = cut ? `${rawText.slice(0, limit)}\n…` : rawText;
  el('raw-all').hidden = !cut;
}

async function send(): Promise<void> {
  if (!host) return;
  const mine = ++sends;
  const path = el<HTMLTextAreaElement>('request').value.trim();
  const type = QUERY_TYPES.find((t) => path.split('?')[0] === `${COLLECTION}/${t}`);
  const shape = [...inputs.shape];
  const status = el('status');
  status.className = '';
  status.textContent = 'Sending…';
  const reply = await get(path);
  if (mine !== sends) return;

  const ok = reply.status >= 200 && reply.status < 300;
  status.className = ok ? 'ok' : 'refused';
  status.textContent = `${reply.status} ${ok ? 'OK' : 'refused'} · ${reply.bytes} bytes · ${reply.ms.toFixed(0)} ms`;
  status.dataset.status = String(reply.status);
  rawText = reply.doc === null ? reply.text : JSON.stringify(reply.doc, null, 2);
  showRaw();
  el('notes').replaceChildren();
  el('series').replaceChildren();
  el('summary').textContent = '';
  el('readout').textContent = '';
  coverage = null;
  found = null;
  picked = null;

  if (!ok) {
    const problem = reply.doc as { code?: string; description?: string } | null;
    el('summary').textContent = problem?.code
      ? `${problem.code}: ${problem.description ?? ''}`
      : 'The service refused the request.';
    if (type && !ANSWERED.includes(type))
      note(
        'see',
        `The service has no ${type} query: this is its refusal, not a fault of the page.`,
      );
  } else {
    const c = readCoverage(reply.doc);
    if (typeof c === 'string') el('summary').textContent = `Shown raw only: ${c}.`;
    else {
      coverage = c;
      describe(c, type, shape);
      if (c.kind === 'PointSeries') await crossCheck(c, path, mine);
    }
  }
  if (mine !== sends) return;
  el('trace').textContent = await traced(path);
  setDrawControls();
  draw();
  status.dataset.done = String(mine);
}

function describe(c: Coverage, type: QueryType | undefined, shape: LonLat[]): void {
  const names = Object.keys(c.values);
  const months = c.months.map((m) => MONTH_NAMES[m - 1]).join(', ');
  if (c.kind === 'PointSeries') {
    el('summary').textContent =
      `A series at one place: ${c.times.length} month${c.times.length === 1 ? '' : 's'} ` +
      `(${months}) of ${names.join(' and ')}.`;
    drawSeries(c);
  } else {
    const cells = c.xs.length * c.ys.length;
    el('summary').textContent =
      `A grid: ${c.xs.length} across × ${c.ys.length} up = ${cells} cells, ` +
      `× ${c.times.length} month${c.times.length === 1 ? '' : 's'} (${months}), ` +
      `for ${names.join(' and ')}.`;
    if (cells === 0) note('see', 'No cell of the grid meets what was asked for.');
    if (type === 'area' && cells > 0 && shape.length >= 3) {
      const off = cellsOffShape(c, shape);
      if (off > 0)
        note(
          'see',
          `${off} of the ${cells} cells returned lie wholly outside the shape. ` +
            'The service answers the box around the shape, not the shape itself.',
        );
      else note('good', 'Every cell returned touches the shape.');
    }
  }
  const nulls = nullCount(c);
  if (nulls > 0)
    note('see', `${nulls} of the values are null: the climatology has no value there.`);
}

/**
 * A second question to the service about a position answer: the cube query for the same
 * spot names the cell, and must give the same values.
 */
async function crossCheck(c: Coverage, path: string, mine: number): Promise<void> {
  const [x, y] = [c.xs[0], c.ys[0]];
  if (x === undefined || y === undefined) return;
  const rest = (path.split('?')[1] ?? '')
    .split('&')
    .filter((p) => p.startsWith('parameter-name=') || p.startsWith('datetime='));
  const cubePath = `${COLLECTION}/cube?${[`bbox=${[x, y, x, y].map(num).join(',')}`, ...rest].join('&')}`;
  const cube = readCoverage((await get(cubePath)).doc);
  if (mine !== sends) return;
  if (typeof cube === 'string')
    return note('bad', `The cube query for the same spot failed: ${cube}.`);
  const cells = cube.xs.length * cube.ys.length;
  if (cells === 0) {
    const empty = nullCount(c) === Object.values(c.values).flat().length;
    return note(
      empty ? 'good' : 'bad',
      `Checked with ${cubePath}: no cell of the grid holds this place` +
        (empty
          ? ', and the position answer has no value.'
          : ', yet the position answer has values.'),
    );
  }
  if (cells > 1)
    return note(
      'see',
      `Checked with ${cubePath}: the place is on an edge, so the cube returned ${cells} cells.`,
    );
  found = {
    x: cube.xs[0]!,
    y: cube.ys[0]!,
    hx: halfCell(cube.xs),
    hy: halfCell(cube.ys),
  };
  const same = sameValues(c, cube);
  note(
    same ? 'good' : 'bad',
    `Checked with ${cubePath}: the value comes from the cell centred at ` +
      `${num(found.x)}, ${num(found.y)} (outlined), and that cell's values are ` +
      (same ? 'the same.' : 'DIFFERENT.'),
  );
}

// The answer drawn -----------------------------------------------------------------------

/** A position answer: one small chart of months for each parameter, values labelled. */
function drawSeries(c: Coverage): void {
  const W = 340;
  const H = 120;
  for (const [name, list] of Object.entries(c.values)) {
    const range = extent(c, name);
    const unit = c.parameters[name]?.unit ?? '';
    const title = document.createElement('p');
    title.className = 'muted';
    title.textContent = `${name}${unit && unit !== '1' ? ` (${unit})` : ''}`;
    const n = list.length;
    const step = (W - 16) / n;
    const pad = range ? Math.max((range[1] - range[0]) * 0.15, 1e-6) : 1;
    const y = (v: number) =>
      range
        ? 22 + (1 - (v - (range[0] - pad)) / (range[1] - range[0] + 2 * pad)) * (H - 44)
        : H / 2;
    const marks = list
      .map((v, i) => {
        const cx = 8 + step * (i + 0.5);
        const label = `<text x="${cx}" y="${H - 4}" text-anchor="middle" font-size="9" fill="#5a6b7a">${MONTH_NAMES[c.months[i]! - 1]}</text>`;
        if (v === null)
          return `${label}<text x="${cx}" y="${H / 2}" text-anchor="middle" font-size="9" fill="#a12a1c">null</text>`;
        return (
          `${label}<circle cx="${cx}" cy="${y(v)}" r="3.5" fill="${colour(v, range!)}" stroke="#1b2733" stroke-width="0.6"/>` +
          `<text x="${cx}" y="${y(v) - 7}" text-anchor="middle" font-size="${n > 8 ? 7.5 : 9}" fill="#1b2733">${v}</text>`
        );
      })
      .join('');
    const line = list
      .map((v, i) => (v === null ? null : `${8 + step * (i + 0.5)},${y(v)}`))
      .filter(Boolean)
      .join(' ');
    const holder = document.createElement('div');
    holder.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${name} by month"><polyline points="${line}" fill="none" stroke="#9fb0bf" stroke-width="1"/>${marks}</svg>`;
    el('series').append(title, holder);
  }
}

function setDrawControls(): void {
  const grid = coverage?.kind === 'Grid' && coverage.xs.length * coverage.ys.length > 0;
  el('draw').hidden = !grid;
  if (!grid || !coverage) return;
  const fill = (select: HTMLSelectElement, options: [string, string][]) => {
    const before = select.value;
    select.replaceChildren(
      ...options.map(([value, text]) =>
        Object.assign(document.createElement('option'), { value, text }),
      ),
    );
    if (options.some(([v]) => v === before)) select.value = before;
  };
  fill(
    el<HTMLSelectElement>('show-param'),
    Object.keys(coverage.values).map((n) => [n, n]),
  );
  fill(
    el<HTMLSelectElement>('show-month'),
    coverage.months.map((m, i) => [String(i), MONTH_NAMES[m - 1]!]),
  );
}

const canvas = el<HTMLCanvasElement>('map');
const px = (lon: number, lat: number): [number, number] => [
  canvas.clientWidth / 2 + (lon - view.lon) / view.degPerPx,
  canvas.clientHeight / 2 - (lat - view.lat) / view.degPerPx,
];
const place = (x: number, y: number): LonLat => [
  view.lon + (x - canvas.clientWidth / 2) * view.degPerPx,
  view.lat - (y - canvas.clientHeight / 2) * view.degPerPx,
];

function draw(): void {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const g = canvas.getContext('2d')!;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.fillStyle = '#eaf2f8';
  g.fillRect(0, 0, w, h);
  const rect = (x: number, y: number, hx: number, hy: number): [number, number, number, number] => {
    const [l, t] = px(x - hx, y + hy);
    const [r, b] = px(x + hx, y - hy);
    return [l, t, r - l, b - t];
  };

  // The answer's cells, coloured by the reply's values for the parameter and month chosen.
  const c = coverage;
  if (c?.kind === 'Grid') {
    const name = el<HTMLSelectElement>('show-param').value;
    const t = Number(el<HTMLSelectElement>('show-month').value) || 0;
    const range = extent(c, name);
    const hx = halfCell(c.xs, c.ys);
    const hy = halfCell(c.ys, c.xs);
    c.ys.forEach((y, yi) =>
      c.xs.forEach((x, xi) => {
        const v = valueAt(c, name, t, yi, xi);
        g.fillStyle = v === null || !range ? '#b8c2cc' : colour(v, range);
        const [l, top, cw, ch] = rect(x, y, hx, hy);
        g.fillRect(l, top, cw + 0.5, ch + 0.5);
      }),
    );
    const unit = c.parameters[name]?.unit ?? '';
    const suffix = unit && unit !== '1' ? ` ${unit}` : '';
    el('lo').textContent = range ? `${range[0]}${suffix}` : 'no values';
    el('hi').textContent = range ? `${range[1]}${suffix}` : '';
    if (picked) {
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      g.strokeRect(...rect(c.xs[picked.x]!, c.ys[picked.y]!, hx, hy));
      g.strokeStyle = '#1b2733';
      g.lineWidth = 1.5;
      g.strokeRect(...rect(c.xs[picked.x]!, c.ys[picked.y]!, hx, hy));
    }
  }

  // Graticule, with labels.
  const span = w * view.degPerPx;
  const step = [1, 2, 5, 10, 20, 30, 60].find((s) => span / s <= 8) ?? 60;
  g.strokeStyle = 'rgba(27, 39, 51, 0.18)';
  g.fillStyle = '#5a6b7a';
  g.lineWidth = 1;
  g.font = '10px system-ui, sans-serif';
  const [west, north] = place(0, 0);
  const [east, south] = place(w, h);
  for (let lon = Math.ceil(west / step) * step; lon <= east; lon += step) {
    const [x] = px(lon, 0);
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
    g.fillText(`${lon}°`, x + 2, h - 3);
  }
  for (let lat = Math.ceil(south / step) * step; lat <= north; lat += step) {
    const [, y] = px(0, lat);
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
    g.fillText(`${lat}°`, 2, y - 2);
  }

  // The coastline, from the service's own basemap collection.
  g.strokeStyle = '#3b4a58';
  g.lineWidth = 1;
  for (const line of coastline) {
    g.beginPath();
    line.forEach(([lon, lat], i) => {
      const [x, y] = px(lon, lat);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    g.stroke();
  }

  // The extent the collection reports.
  if (gridExtent) {
    const [l, top] = px(gridExtent[0]!, gridExtent[3]!);
    const [r, b] = px(gridExtent[2]!, gridExtent[1]!);
    g.setLineDash([6, 4]);
    g.strokeStyle = '#8a4a00';
    g.strokeRect(l, top, r - l, b - top);
    g.setLineDash([]);
  }

  // The cell a position answer came from.
  if (found) {
    g.strokeStyle = '#1b2733';
    g.lineWidth = 2;
    g.strokeRect(...rect(found.x, found.y, found.hx, found.hy));
  }

  // What was asked for.
  const kind = INPUT_OF[inputs.type];
  g.strokeStyle = '#d6246e';
  g.fillStyle = '#d6246e';
  g.lineWidth = 2;
  const dot = (p: LonLat) => {
    const [x, y] = px(...p);
    g.beginPath();
    g.arc(x, y, 4, 0, Math.PI * 2);
    g.fill();
  };
  if (kind === 'point') {
    const [x, y] = px(...inputs.point);
    g.beginPath();
    g.moveTo(x - 10, y);
    g.lineTo(x + 10, y);
    g.moveTo(x, y - 10);
    g.lineTo(x, y + 10);
    g.stroke();
  }
  if (kind === 'box') {
    if (boxTaps === 1) dot(inputs.box[0]);
    else {
      const [bw, bs, be, bn] = bboxOf(inputs.box);
      const [l, top] = px(bw, bn);
      const [r, b] = px(be, bs);
      g.strokeRect(l, top, r - l, b - top);
    }
  }
  if (kind === 'shape' && inputs.shape.length) {
    g.beginPath();
    inputs.shape.forEach((p, i) => {
      const [x, y] = px(...p);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    if (inputs.type === 'area') g.closePath();
    g.stroke();
    inputs.shape.forEach(dot);
  }
}

// Inputs --------------------------------------------------------------------------------

function ready(): boolean {
  const kind = INPUT_OF[inputs.type];
  if (kind === 'box') return boxTaps !== 1;
  if (kind === 'shape') return inputs.shape.length >= (inputs.type === 'area' ? 3 : 2);
  return true;
}

/** Write the request for the inputs, and send it when the inputs are complete. */
function changed(sendNow = true): void {
  for (const b of el('types').querySelectorAll('button'))
    b.setAttribute('aria-pressed', String(b.dataset.type === inputs.type));
  const kind = INPUT_OF[inputs.type];
  el('hint').textContent = HINTS[inputs.type];
  el('undo').hidden = el('clear').hidden = kind !== 'shape';
  el<HTMLTextAreaElement>('request').value = requestPath(inputs);
  draw();
  if (sendNow && ready()) void send();
}

function tap(x: number, y: number): void {
  const [lon, lat] = place(x, y);
  if (tapReads) {
    const c = coverage;
    const cell = c?.kind === 'Grid' ? cellAt(c, lon, lat) : null;
    picked = cell;
    if (!c || !cell)
      el('readout').textContent = 'No returned cell there. Tap a coloured cell of a grid answer.';
    else {
      const t = Number(el<HTMLSelectElement>('show-month').value) || 0;
      const values = Object.keys(c.values)
        .map((n) => `${n} ${String(valueAt(c, n, t, cell.y, cell.x))}`)
        .join(', ');
      el('readout').textContent =
        `Cell centred at ${num(c.xs[cell.x]!)}, ${num(c.ys[cell.y]!)}, ` +
        `${MONTH_NAMES[c.months[t]! - 1]}: ${values}.`;
    }
    return draw();
  }
  const p: LonLat = [Number(num(lon)), Number(num(lat))];
  const kind = INPUT_OF[inputs.type];
  if (kind === 'point') inputs.point = p;
  if (kind === 'box') {
    if (boxTaps === 1) inputs.box = [inputs.box[0], p];
    else inputs.box = [p, p];
    boxTaps = boxTaps === 1 ? 2 : 1;
  }
  if (kind === 'shape') inputs.shape.push(p);
  if (kind !== 'none') changed();
}

function zoom(factor: number, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2): void {
  const before = place(x, y);
  view.degPerPx = Math.min(1.2, Math.max(0.002, view.degPerPx * factor));
  const after = place(x, y);
  view.lon += before[0] - after[0];
  view.lat += before[1] - after[1];
  draw();
}

function fit(w: number, s: number, e: number, n: number): void {
  view.lon = (w + e) / 2;
  view.lat = (s + n) / 2;
  view.degPerPx = Math.min(
    1.2,
    Math.max(
      0.002,
      (Math.max(e - w, 1) * 1.3) / canvas.clientWidth,
      (Math.max(n - s, 1) * 1.3) / canvas.clientHeight,
    ),
  );
  draw();
}

function fitAnswer(): void {
  const c = coverage;
  if (c && c.xs.length && c.ys.length) {
    const hx = c.kind === 'Grid' ? halfCell(c.xs, c.ys) : 3;
    const hy = c.kind === 'Grid' ? halfCell(c.ys, c.xs) : 3;
    fit(
      Math.min(...c.xs) - hx,
      Math.min(...c.ys) - hy,
      Math.max(...c.xs) + hx,
      Math.max(...c.ys) + hy,
    );
  }
}

function gestures(): void {
  const down = new Map<number, { x: number; y: number }>();
  let moved = 0;
  let spread = 0;
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (down.size === 0) moved = 0;
    down.set(e.pointerId, at(e));
    spread = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    const was = down.get(e.pointerId);
    if (!was) return;
    const now = at(e);
    down.set(e.pointerId, now);
    if (down.size === 1) {
      moved += Math.abs(now.x - was.x) + Math.abs(now.y - was.y);
      if (moved > 8) {
        view.lon -= (now.x - was.x) * view.degPerPx;
        view.lat += (now.y - was.y) * view.degPerPx;
        draw();
      }
    } else if (down.size === 2) {
      moved = 99;
      const [a, b] = [...down.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      if (spread > 0 && d > 0) zoom(spread / d, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
      spread = d;
    }
  });
  const up = (e: PointerEvent) => {
    const was = down.get(e.pointerId);
    down.delete(e.pointerId);
    spread = 0;
    if (was && e.type === 'pointerup' && down.size === 0 && moved <= 8) tap(was.x, was.y);
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const p = at(e as unknown as PointerEvent);
      zoom(e.deltaY > 0 ? 1.25 : 0.8, p.x, p.y);
    },
    { passive: false },
  );
}

function controls(): void {
  for (const type of QUERY_TYPES) {
    const b = document.createElement('button');
    b.textContent = type;
    b.dataset.type = type;
    if (!ANSWERED.includes(type)) {
      b.className = 'refused';
      b.title = 'Not offered by the service: its refusal is shown';
    }
    b.onclick = () => {
      inputs.type = type;
      boxTaps = 0;
      changed();
    };
    el('types').append(b);
  }
  const month = (select: HTMLSelectElement) =>
    select.append(
      Object.assign(document.createElement('option'), { value: '', text: 'all' }),
      ...MONTH_NAMES.map((text, i) =>
        Object.assign(document.createElement('option'), { value: String(i + 1), text }),
      ),
    );
  const from = el<HTMLSelectElement>('from');
  const to = el<HTMLSelectElement>('to');
  month(from);
  month(to);
  const months = (edited: HTMLSelectElement) => {
    if (!edited.value) from.value = to.value = '';
    else if (!from.value || !to.value) from.value = to.value = edited.value;
    inputs.months = from.value ? [Number(from.value), Number(to.value)] : null;
    changed();
  };
  from.onchange = () => months(from);
  to.onchange = () => months(to);

  el('send').onclick = () => void send();
  el('zin').onclick = () => zoom(0.6);
  el('zout').onclick = () => zoom(1 / 0.6);
  el('world').onclick = () => fit(-180, -90, 180, 90);
  el('fit').onclick = fitAnswer;
  el('undo').onclick = () => {
    inputs.shape.pop();
    changed();
  };
  el('clear').onclick = () => {
    inputs.shape = [];
    changed();
  };
  const mode = (reads: boolean) => {
    tapReads = reads;
    el('mode-set').setAttribute('aria-pressed', String(!reads));
    el('mode-read').setAttribute('aria-pressed', String(reads));
  };
  el('mode-set').onclick = () => mode(false);
  el('mode-read').onclick = () => mode(true);
  el('show-param').onchange = draw;
  el('show-month').onchange = draw;
  const turn = (by: number) => {
    const select = el<HTMLSelectElement>('show-month');
    const n = select.options.length;
    if (n) select.value = String((Number(select.value) + by + n) % n);
    draw();
  };
  el('prev').onclick = () => turn(-1);
  el('next').onclick = () => turn(1);
  el('raw-all').onclick = () => showRaw(true);
  new ResizeObserver(draw).observe(canvas);
}

// The collection ------------------------------------------------------------------------

/** Read what the service says of its climatology collection, and offer its parameters. */
async function collection(): Promise<void> {
  const doc = (await get(COLLECTION)).doc as {
    title?: string;
    extent?: { spatial?: { bbox?: number[][] } };
    parameter_names?: Record<string, unknown>;
    'x-uuv-climatology-version'?: string;
    description?: string;
  } | null;
  const names = Object.keys(doc?.parameter_names ?? {});
  gridExtent = doc?.extent?.spatial?.bbox?.[0] ?? null;
  el('field').textContent = doc?.title
    ? `${doc.title}. Version ${doc['x-uuv-climatology-version']}. Extent ${gridExtent?.join(', ')} ` +
      `(dashed on the map). Parameters: ${names.join(', ')}. Read from ${COLLECTION}.`
    : `The service has no climatology: ${doc?.description ?? 'no reply'}`;
  el('field').dataset.version = doc?.['x-uuv-climatology-version'] ?? '';
  inputs.parameters = inputs.parameters.filter((n) => names.includes(n));
  el('params').replaceChildren(
    ...names.map((name) => {
      const label = document.createElement('label');
      label.className = 'check';
      const box = Object.assign(document.createElement('input'), {
        type: 'checkbox',
        checked: inputs.parameters.length === 0 || inputs.parameters.includes(name),
      });
      box.onchange = () => {
        const on = [...el('params').querySelectorAll('input')]
          .map((b, i) => (b.checked ? names[i]! : null))
          .filter((n): n is string => n !== null);
        // Every parameter ticked is the request without the parameter.
        inputs.parameters = on.length === names.length ? [] : on;
        changed(on.length > 0);
      };
      label.append(box, name);
      return label;
    }),
  );
}

/** Install the bundle's synthetic NetCDF file as the command-line tool would (FR-16). */
async function install(file: string): Promise<void> {
  const button = el<HTMLButtonElement>('install');
  button.disabled = true;
  const out = await host!.call({
    method: 'POST',
    url: `${ORIGIN}/processes/climatology-install/execution`,
    headers: [['content-type', 'application/json']],
    body: new TextEncoder().encode(JSON.stringify({ inputs: { path: file } })),
  });
  const doc = JSON.parse(new TextDecoder().decode(out.body)) as {
    ok?: boolean;
    reasons?: string[];
  };
  if (!doc.ok) {
    say(`The file was refused: ${(doc.reasons ?? [`status ${out.status}`]).join('; ')}`);
    button.disabled = false;
    return;
  }
  button.textContent = 'Synthetic NetCDF file installed';
  await collection();
  changed();
}

async function main(): Promise<void> {
  controls();
  gestures();
  changed(false);
  if (!(await ensureIsolated(say))) return;
  const began = performance.now();
  host = await startHost({
    // The site keeps one copy of Pyodide for every preview (VITE_PYODIDE_URL).
    pyodide: (import.meta.env.VITE_PYODIDE_URL as string | undefined) ?? 'pyodide/',
    onLog: (text) => console.log(text),
  });
  Object.assign(window, { embarjoBench: { host } });
  say(
    `Ready in ${((performance.now() - began) / 1000).toFixed(1)} s. The service is answering ` +
      `(Pyodide ${host.manifest.pyodideVersion}).`,
  );
  await collection();
  const coast = (await get('/collections/ne-coastline/items')).doc as {
    features?: { geometry?: { type: string; coordinates: LonLat[] | LonLat[][] } }[];
  } | null;
  coastline = (coast?.features ?? []).flatMap((f) =>
    f.geometry?.type === 'LineString'
      ? [f.geometry.coordinates as LonLat[]]
      : f.geometry?.type === 'MultiLineString'
        ? (f.geometry.coordinates as LonLat[][])
        : [],
  );
  const file = host.manifest.userFiles.find((name) => name.endsWith('.nc'));
  if (file) {
    el('install').hidden = el('install-note').hidden = false;
    el<HTMLButtonElement>('install').disabled = false;
    el('install').onclick = () => void install(file);
  }
  el<HTMLButtonElement>('send').disabled = false;
  changed();
}

main().catch((err: unknown) => say(`Failed: ${String(err)}`));
