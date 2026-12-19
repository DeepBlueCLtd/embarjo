/**
 * Data table (FR-35): exact values with linked selection. Rows inside the context's
 * selection are highlighted; clicking a row selects its time; the replay cursor row is
 * marked. Virtualised so 200 000 rows scroll smoothly.
 */
import { useMemo, useRef, useState } from 'react';
import { SUMMARY_FILTER_WARNING, useContextData } from '../../data/dataLayer';
import { textCanvas, usePanelExport } from '../../shell/png';
import { panelSetting, setPanelSetting, useStore } from '../../state/store';
import { formatTime } from '../../util/format';
import { ParameterPicker } from '../common/ParameterPicker';
import { keepPacks, PackSelector, shownPacks, usePacks } from '../common/packs';
import { useParameters } from '../common/params';
import { resolutionLabel } from '../common/series';
import { NO_DATASET, setSelection, useContext, useCursor, useElementSize } from '../common/view';
import type { PanelDefinition, PanelProps } from '../registry';

const NO_COLUMNS: string[] = [];
const ALL_PACKS = null as string[] | null;

const ROW = 22;
/** Exact stored value; missing values show as a dash (never 0). */
const exact = (v: number) => (Number.isFinite(v) ? String(v) : '—');

function TablePanel({ panelId, contextId }: PanelProps) {
  const chosen = useStore((s) => panelSetting<string[]>(s.view, panelId, 'columns', NO_COLUMNS));
  const params = useParameters(contextId);
  const ctx = useContext(contextId);
  const cursor = useCursor(contextId);
  const tz = useStore((s) => s.prefs.timeZone);
  const data = useContextData(panelId, contextId, chosen);
  const box = useRef<HTMLDivElement>(null);
  const size = useElementSize(box);
  const [scroll, setScroll] = useState(0);
  const packs = usePacks(contextId);
  const chosenPacks = useStore((s) => panelSetting(s.view, panelId, 'packs', ALL_PACKS));
  const shown = shownPacks(packs, chosenPacks);
  const result = data?.result?.columns ?? null;
  const cols = useMemo(() => (result ? keepPacks(result, shown) : null), [result, shown]);
  const columns = useMemo(() => {
    if (!cols) return [] as { name: string; get: (i: number) => string }[];
    const out: { name: string; get: (i: number) => string }[] = [
      {
        name: data?.collection === 'observations' ? 'time' : 'bucket_start',
        get: (i) => formatTime(cols.time[i]!, tz),
      },
      ...(cols.text.pack ? [{ name: 'pack', get: (i: number) => cols.text.pack![i] ?? '' }] : []),
      { name: 'lat', get: (i) => exact(cols.lat[i]!) },
      { name: 'lon', get: (i) => exact(cols.lon[i]!) },
    ];
    for (const p of chosen) {
      for (const [k, v] of Object.entries(cols.numeric))
        if (k === p || k.startsWith(`${p}_`)) out.push({ name: k, get: (i) => exact(v[i]!) });
      for (const [k, v] of Object.entries(cols.text))
        if (k !== 'pack' && (k === p || k.startsWith(`${p}_`)))
          out.push({ name: k, get: (i) => v[i] ?? '' });
    }
    return out;
  }, [cols, chosen, tz, data?.collection]);
  const n = cols?.length ?? 0;
  const first = Math.max(0, Math.floor(scroll / ROW) - 5);
  const last = Math.min(n, first + Math.ceil(size.height / ROW) + 10);
  const sel = ctx?.selection?.time ?? null;
  const cursorRow = useMemo(() => {
    if (!cols || cursor.time === null) return -1;
    let lo = 0;
    let hi = cols.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cols.time[mid]! < cursor.time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }, [cols, cursor.time]);
  const jump = (row: number) =>
    box.current?.scrollTo({ top: Math.max(0, row * ROW - size.height / 2) });

  usePanelExport(panelId, () =>
    cols
      ? textCanvas([
          columns.map((c) => c.name).join('   '),
          ...Array.from({ length: Math.min(40, last - first) }, (_, k) =>
            columns.map((c) => c.get(first + k)).join('   '),
          ),
        ])
      : null,
  );

  return (
    <div className="table-panel">
      <div className="panel-toolbar" data-tour="table-toolbar">
        <ParameterPicker
          label="Columns"
          multiple
          parameters={params}
          value={chosen}
          onChange={(v) => setPanelSetting(panelId, 'columns', v)}
          testId="table-columns"
        />
        <PackSelector
          packs={packs}
          value={shown}
          onChange={(v) => setPanelSetting(panelId, 'packs', v)}
        />
        <span className="spacer" />
        {cursorRow >= 0 && <button onClick={() => jump(cursorRow)}>Go to cursor</button>}
        {sel && cols && (
          <button
            onClick={() => {
              let i = 0;
              while (i < n && cols.time[i]! < sel[0]) i++;
              jump(i);
            }}
          >
            Go to selection
          </button>
        )}
      </div>
      <div className="plot-status muted small" data-tour="table-resolution">
        {data ? resolutionLabel(data.collection, data.bucketSeconds) : ''}
        {cols
          ? ` · ${n.toLocaleString()} ${data?.collection === 'observations' ? 'rows' : 'buckets'}`
          : ''}
        {data?.collection !== 'observations' && cols
          ? ' · zoom in to a shorter window for raw rows'
          : ''}
      </div>
      {data?.overInclusive && (
        <p className="filter-warning small" role="note">
          ⚠ {SUMMARY_FILTER_WARNING}
        </p>
      )}
      {!ctx?.dataset ? (
        <p className="empty-state" data-tour="table-grid">
          {NO_DATASET}
        </p>
      ) : chosen.length === 0 ? (
        <p className="empty-state" data-tour="table-grid">
          Choose columns to show.
        </p>
      ) : (
        <div
          className="table-scroll"
          ref={box}
          onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
          data-tour="table-grid"
          data-testid={`table-${panelId}`}
        >
          <table className="data-table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.name}>{c.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {first > 0 && <tr style={{ height: first * ROW }} />}
              {cols &&
                Array.from({ length: last - first }, (_, k) => {
                  const i = first + k;
                  const t = cols.time[i]!;
                  const inSel = sel && t >= sel[0] && t <= sel[1];
                  return (
                    <tr
                      key={i}
                      className={`${inSel ? 'selected' : ''} ${i === cursorRow ? 'cursor' : ''}`}
                      style={{ height: ROW }}
                      onClick={() =>
                        contextId &&
                        setSelection(contextId, {
                          time: [t, t],
                          area: ctx.selection?.area ?? null,
                          source: panelId,
                        })
                      }
                    >
                      {columns.map((c) => (
                        <td key={c.name}>{c.get(i)}</td>
                      ))}
                    </tr>
                  );
                })}
              {last < n && <tr style={{ height: (n - last) * ROW }} />}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'table',
  icon: 'M1.5 2.5h13v11h-13zM1.5 6h13M1.5 9.5h13M6 2.5v11',
  title: 'Data table',
  description: 'Exact values; pack column; linked selection',
  component: TablePanel,
  usesContext: true,
  tour: [
    {
      target: 'table-toolbar',
      title: 'Columns',
      body: 'Choose which parameters to show. Time, sensor pack and position are always shown.',
    },
    {
      target: 'pack-selector',
      title: 'Sensor packs',
      body: 'Each row is one reading of one sensor pack. Tick the packs to show.',
    },
    {
      target: 'table-grid',
      title: 'Exact values',
      body: 'Values are shown exactly as stored. Rows in the selection are highlighted; click a row to select its time in every linked panel.',
    },
    {
      target: 'table-resolution',
      title: 'Resolution',
      body: 'Long windows show overview buckets (mean, min, max). Zoom in to see raw rows.',
    },
  ],
};
