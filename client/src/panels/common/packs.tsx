/**
 * Sensor packs in panels (FR-05, FR-35, decision record 0007). Every query result holds
 * one row per pack reading (or one bucket per pack), tagged by a `pack` column and ordered
 * by time then pack. Panels show the packs the analyst picks, and colour by pack by default.
 */
import { useMemo } from 'react';
import type { Columns } from '../../api/api';
import { RAILS } from '../../shell/rails/flag';
import { useStore } from '../../state/store';
import { categorical } from './colour';

const NO_PACKS: string[] = [];

/** The context dataset's pack ids, in id order, from the `pack` queryable's values. */
export function usePacks(contextId: string | null): string[] {
  const dataset = useStore((s) => s.view.contexts.find((c) => c.id === contextId)?.dataset ?? null);
  const q = useStore((s) => (dataset ? s.session.queryables[dataset] : undefined));
  return useMemo(() => {
    const values = q?.properties.pack?.enum;
    return values ? [...values].sort() : NO_PACKS;
  }, [q]);
}

/** The packs to show: the saved choice, kept to those in the dataset, or all of them. */
export function shownPacks(all: string[], chosen: string[] | null | undefined): string[] {
  if (!chosen) return all;
  const keep = all.filter((p) => chosen.includes(p));
  return keep.length > 0 ? keep : all;
}

/** Colour for a pack, by its place in the dataset's pack list (colour by pack, FR-35). */
export const packColour = (all: string[], pack: string) => {
  const i = Math.max(0, all.indexOf(pack));
  // Rails shell prototype: context colours frame panels, so packs keep clear of them.
  return RAILS ? PACK_COLOURS[i % PACK_COLOURS.length]! : categorical(i);
};

/** Teal, violet, lime, rose, grey: none is a context colour's blue or orange. */
const PACK_COLOURS = ['#2fc4ad', '#b98cf5', '#a8c937', '#f2708f', '#9aa3ad'];

/** Row indexes per pack, in pack id order. A result with no pack column is one pack, ''. */
export function rowsByPack(c: Columns): Map<string, Int32Array> {
  const packs = c.text.pack;
  if (!packs) return new Map([['', Int32Array.from({ length: c.length }, (_x, i) => i)]]);
  const lists = new Map<string, number[]>();
  for (let i = 0; i < c.length; i++) {
    const p = packs[i] ?? '';
    let l = lists.get(p);
    if (!l) lists.set(p, (l = []));
    l.push(i);
  }
  return new Map([...lists.keys()].sort().map((k) => [k, Int32Array.from(lists.get(k)!)]));
}

/** The rows at the given indexes, as a result of their own. */
export function takeRows(c: Columns, idx: Int32Array): Columns {
  const pick = (a: Float64Array) => {
    const out = new Float64Array(idx.length);
    for (let k = 0; k < idx.length; k++) out[k] = a[idx[k]!]!;
    return out;
  };
  const numeric: Record<string, Float64Array> = {};
  for (const [k, v] of Object.entries(c.numeric)) numeric[k] = pick(v);
  const text: Record<string, (string | null)[]> = {};
  for (const [k, v] of Object.entries(c.text)) text[k] = Array.from(idx, (i) => v[i] ?? null);
  return {
    length: idx.length,
    time: pick(c.time),
    lon: pick(c.lon),
    lat: pick(c.lat),
    numeric,
    text,
  };
}

/** Only the rows of the shown packs (all rows when every pack is shown). */
export function keepPacks(c: Columns, shown: string[]): Columns {
  const packs = c.text.pack;
  if (!packs) return c;
  const want = new Set(shown);
  let all = true;
  for (let i = 0; i < c.length && all; i++) if (!want.has(packs[i] ?? '')) all = false;
  if (all) return c;
  const idx: number[] = [];
  for (let i = 0; i < c.length; i++) if (want.has(packs[i] ?? '')) idx.push(i);
  return takeRows(c, Int32Array.from(idx));
}

/** Tick boxes for the packs to show; nothing when the dataset has one pack. */
export function PackSelector({
  packs,
  value,
  onChange,
}: {
  packs: string[];
  value: string[];
  onChange: (v: string[] | null) => void;
}) {
  if (packs.length < 2) return null;
  return (
    <span
      className="pack-selector"
      data-tour="pack-selector"
      role="group"
      aria-label="Sensor packs"
    >
      {packs.map((p) => {
        const on = value.includes(p);
        return (
          <label key={p} className="pack-choice" title={`Show sensor pack ${p}`}>
            <input
              type="checkbox"
              checked={on}
              disabled={on && value.length === 1}
              onChange={() => {
                const next = on ? value.filter((x) => x !== p) : [...value, p].sort();
                onChange(next.length === packs.length ? null : next);
              }}
            />
            <span className="swatch" style={{ background: packColour(packs, p) }} /> {p}
          </label>
        );
      })}
    </span>
  );
}
