/**
 * Placeholder panels: each takes the same input and gives the same output as its real
 * counterpart, in a few lines, so the flow inside the client can be read. They use the
 * analyst client's own store, filter model and data layer; none of them queries data
 * itself. Decision record 0008.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { climatologyCube, climatologyLevels } from '@client/api/api';
import { depthToAsk } from '@client/panels/map/heatmap';
import type { Columns } from '@client/api/api';
import { useContextData, useData } from '@client/data/dataLayer';
import { contextFilter, effectiveWindow, useStore } from '@client/state/store';
import { packCount, whyCollection } from './probe';
import { useSavedPresets } from '@client/persist/presetsStore';
import {
  applySaved,
  chipLabel,
  chipOn,
  chipValue,
  CONTEXT,
  loadFavourite,
  setChip,
  setWindow,
} from './view';
import { openInspector, setTour, useTour, useVisible } from './state';

const utc = (t: number) => new Date(t * 1000).toISOString().slice(11, 19);
const fixed = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '–');

function useView() {
  const view = useStore((s) => s.view);
  const ctx = view.contexts.find((c) => c.id === CONTEXT)!;
  return { view, ctx, window: effectiveWindow(view, ctx) };
}

function Panel(props: {
  name: string;
  needs?: string[];
  input: ReactNode;
  output: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article className="ve-panel" data-panel={props.name.toLowerCase()}>
      <h4>
        {props.name}
        {props.needs && <small>needs {props.needs.join(', ')}</small>}
      </h4>
      <p>
        <b>in</b> {props.input}
      </p>
      <p>
        <b>out</b> {props.output}
      </p>
      {props.children}
    </article>
  );
}

function FilterPanel() {
  const { view } = useView();
  const chips = view.filters.filter((f) => f.context === CONTEXT);
  const on = chipOn();
  const cql2 = contextFilter(view, CONTEXT);
  return (
    <Panel
      name="Filter"
      input={chips.length ? chips.map((c) => c.label).join(' AND ') : 'no chips'}
      output={cql2 ? <code>{JSON.stringify(cql2)}</code> : 'no filter is sent'}
    >
      <button type="button" onClick={() => setChip(!on)}>
        {on ? 'Remove the chip' : `Add chip: ${chipLabel(chipValue())}`}
      </button>
    </Panel>
  );
}

function TimePanel() {
  const { ctx, window } = useView();
  const set = setWindow;
  return (
    <Panel
      name="Time controller"
      input={window ? `window ${utc(window[0])} to ${utc(window[1])} UTC` : 'no window yet'}
      output={
        window
          ? whyCollection(window[1] - window[0], packCount(ctx.dataset))
          : 'nothing to choose yet'
      }
    >
      <button type="button" disabled={!window} onClick={() => set(600)}>
        First 10 minutes
      </button>
      <button type="button" disabled={!window} onClick={() => set(null)}>
        Whole trip
      </button>
    </Panel>
  );
}

/** The smallest and largest finite value of a slice of a column, or null if it has none. */
function range(values: Float64Array, from = 0, to = values.length): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = from; i < Math.min(values.length, to); i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo === Infinity ? null : [lo, hi];
}

/** A column drawn as a min and max envelope, at most `width` columns wide. */
function envelope(
  values: Float64Array,
  width: number,
): { d: string; min: number; max: number } | null {
  const all = range(values);
  if (!all) return null;
  const [min, max] = all;
  const per = Math.max(1, Math.ceil(values.length / width));
  const y = (v: number) => (38 - ((v - min) / (max - min || 1)) * 36).toFixed(1);
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = 0, x = 0; i < values.length; i += per, x++) {
    const part = range(values, i, i + per);
    if (!part) continue;
    top.push(`${x},${y(part[1])}`);
    bottom.unshift(`${x},${y(part[0])}`);
  }
  return { d: `M${top.join(' L')} L${bottom.join(' L')} Z`, min, max };
}

function PlotPanel() {
  const needs = ['temperature'];
  const data = useContextData('plot', CONTEXT, needs);
  const column = data?.result?.columns.numeric.temperature;
  const env = column ? envelope(column, 240) : null;
  return (
    <Panel
      name="Plot"
      needs={needs}
      input={
        data?.result
          ? `${data.result.columns.length.toLocaleString('en-GB')} rows from ${data.collection}`
          : 'waiting for data'
      }
      output={
        env
          ? `min and max envelope, ${fixed(env.min)} to ${fixed(env.max)} °C`
          : 'nothing drawn yet'
      }
    >
      {env && (
        <svg
          viewBox="0 0 240 40"
          preserveAspectRatio="none"
          className="ve-spark"
          data-testid="plot"
        >
          <path d={env.d} />
        </svg>
      )}
    </Panel>
  );
}

function TablePanel() {
  const needs = ['depth', 'temperature'];
  const data = useContextData('table', CONTEXT, needs);
  const c = data?.result?.columns;
  return (
    <Panel
      name="Table"
      needs={needs}
      input={
        c
          ? `the same result as the plot (${c.length.toLocaleString('en-GB')} rows)`
          : 'waiting for data'
      }
      output={c ? 'rows in time order; the first three are below' : 'no rows yet'}
    >
      {c && (
        <table className="ve-facts">
          <tbody>
            {[0, 1, 2]
              .filter((i) => i < c.length)
              .map((i) => (
                <tr key={i}>
                  <td>{new Date(c.time[i]! * 1000).toISOString().slice(11, 23)}</td>
                  <td>{c.text.pack?.[i] ?? ''}</td>
                  <td>{fixed(c.numeric.depth?.[i] ?? NaN)} m</td>
                  <td>{fixed(c.numeric.temperature?.[i] ?? NaN)} °C</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function track(c: Columns): { d: string; bbox: [number, number, number, number] } | null {
  const lon = range(c.lon);
  const lat = range(c.lat);
  if (!lon || !lat) return null;
  const [w, e] = lon;
  const [s, n] = lat;
  const per = Math.max(1, Math.ceil(c.length / 200));
  const points: string[] = [];
  for (let i = 0; i < c.length; i += per)
    points.push(
      `${(((c.lon[i]! - w) / (e - w || 1)) * 236 + 2).toFixed(1)},${(38 - ((c.lat[i]! - s) / (n - s || 1)) * 36).toFixed(1)}`,
    );
  return { d: `M${points.join(' L')}`, bbox: [w, s, e, n] };
}

function MapPanel() {
  const needs = ['speed'];
  const data = useContextData('map', CONTEXT, needs);
  const { window } = useView();
  const c = data?.result?.columns;
  const drawn = c ? track(c) : null;
  const [slice, setSlice] = useState<string | null>(null);
  const asked = useTour((s) => s.mapSlice);
  const bboxKey = drawn?.bbox.join(',');
  const start = window?.[0];
  useEffect(() => {
    if (!asked || !bboxKey || start === undefined) {
      setSlice(null);
      return;
    }
    const [w, s, e, n] = bboxKey.split(',').map(Number) as [number, number, number, number];
    let live = true;
    // The same requests the real map makes for its climatology layer: the levels, then a
    // horizontal slice at the shallowest.
    climatologyLevels()
      .then((levels) =>
        climatologyCube(
          [
            Math.floor(w) - 3,
            Math.max(-89, Math.floor(s) - 3),
            Math.ceil(e) + 3,
            Math.min(89, Math.ceil(n) + 3),
          ],
          'temperature',
          new Date(start * 1000).toISOString().replace('.000Z', 'Z'),
          depthToAsk(levels, null),
        ),
      )
      .then((cov) => {
        const cells = (cov.ranges.temperature?.values ?? []).filter((v): v is number => v !== null);
        if (live)
          setSlice(
            `${cov.domain.axes.x.values.length} × ${cov.domain.axes.y.values.length} cells, ${fixed(Math.min(...cells))} to ${fixed(Math.max(...cells))} °C`,
          );
      })
      .catch((err: unknown) => live && setSlice(`refused: ${String(err)}`));
    return () => void (live = false);
  }, [asked, bboxKey, start]);
  return (
    <Panel
      name="Map"
      needs={needs}
      input={c ? 'position and speed from the same result' : 'waiting for data'}
      output={
        drawn
          ? `track from ${drawn.bbox[0].toFixed(3)}, ${drawn.bbox[1].toFixed(3)} to ${drawn.bbox[2].toFixed(3)}, ${drawn.bbox[3].toFixed(3)}${slice ? `; climatology slice ${slice}` : ''}`
          : 'nothing drawn yet'
      }
    >
      {drawn && (
        <svg viewBox="0 0 240 40" preserveAspectRatio="none" className="ve-spark ve-track">
          <path d={drawn.d} />
        </svg>
      )}
      <label>
        <input
          type="checkbox"
          checked={asked}
          disabled={!drawn}
          onChange={(e) => setTour({ mapSlice: e.target.checked })}
        />
        Climatology slice (the map is the only panel that asks for one)
      </label>
    </Panel>
  );
}

/** The chain from the panels' needs to the request that fed them. */
function DataLayer() {
  const needs = useData((s) => s.needs);
  const data = useData((s) => s.byContext[CONTEXT]);
  const { ctx, window } = useView();
  const request = useVisible()
    .filter(
      (e) =>
        e.kind === 'http' && /^\/collections\/observations[^/]*\/items$/.test(e.path as string),
    )
    .at(-1);
  const merged = [...new Set(Object.values(needs).flatMap((n) => n.params))].sort();
  return (
    <article className="ve-panel ve-chain" data-panel="data-layer">
      <h4>
        Data layer <small>{ctx.name}</small>
      </h4>
      <ol>
        <li>
          <b>Needs</b>{' '}
          {Object.entries(needs)
            .map(([panel, n]) => `${panel}: ${n.params.join(', ')}`)
            .join(' · ')}
          . Merged: <code>{merged.join(', ')}</code>
        </li>
        <li>
          <b>Pump</b>{' '}
          {window && ctx.dataset
            ? whyCollection(window[1] - window[0], packCount(ctx.dataset))
            : 'no dataset in this context yet, so nothing is asked for'}
          {data?.overInclusive && ' The filter keeps whole buckets, so it may over-include.'}
        </li>
        <li>
          <b>Queue</b> {data?.loading ? 'one query is running; any other waits' : 'idle'}
        </li>
        <li>
          <b>Request</b>{' '}
          {request ? (
            <button
              type="button"
              className="ve-open"
              onClick={() => openInspector({ tab: 'message', id: request.id })}
            >
              {request.method as string} {request.path as string}
            </button>
          ) : (
            'none yet'
          )}
        </li>
        <li data-testid="result">
          <b>Result</b>{' '}
          {data?.result
            ? `${data.result.columns.length.toLocaleString('en-GB')} rows stored for ${ctx.name}${data.result.filterMode ? `, filtered (${data.result.filterMode})` : ''}`
            : (data?.error ?? 'none yet')}
        </li>
      </ol>
    </article>
  );
}

/** What the client offers from browser storage: the lists the real menus are filled from. */
function SavedPanel() {
  const queries = useSavedPresets((s) => s.queries);
  const presets = useSavedPresets((s) => s.presets);
  const list = (names: string[]) => (names.length ? names.join(', ') : 'none');
  return (
    <Panel
      name="Saved"
      input="what the client read from browser storage when it started, and has saved since"
      output={`favourites: ${list(queries.map((q) => q.name))} · layouts: ${list(presets.map((p) => p.name))}`}
    >
      {queries.map((q) => (
        <button key={q.id} type="button" onClick={() => loadFavourite(q)}>
          Load favourite: {q.name}
        </button>
      ))}
      {presets.map((p) => (
        <button key={p.id} type="button" onClick={() => applySaved(p)}>
          Apply layout: {p.name}
        </button>
      ))}
    </Panel>
  );
}

export function Placeholders() {
  return (
    <section className="ve-client" aria-label="Inside the client">
      <h3>
        Inside the client <small>placeholder panels over the real data layer</small>
      </h3>
      <FilterPanel />
      <TimePanel />
      <DataLayer />
      <PlotPanel />
      <TablePanel />
      <MapPanel />
      <SavedPanel />
    </section>
  );
}
