/**
 * Map panel (FR-35, FR-18, FR-16, FR-45): small always-visible toolbar for projection and
 * overlays; Natural Earth basemap; track; climatology heatmap as polygons; annotations;
 * draw an area to select or annotate. Track points use WebGL when available and fall back
 * to canvas without it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import OlMap from 'ol/Map';
import View from 'ol/View';
import Feature from 'ol/Feature';
import { LineString, Point, Polygon } from 'ol/geom';
import type { Geometry as OlGeometry } from 'ol/geom';
import VectorLayer from 'ol/layer/Vector';
import WebGLPointsLayer from 'ol/layer/WebGLPoints';
import Graticule from 'ol/layer/Graticule';
import VectorSource from 'ol/source/Vector';
import Draw from 'ol/interaction/Draw';
import { Circle as CircleStyle, Fill, Stroke, Style, Text } from 'ol/style';
import { transform } from 'ol/proj';
import 'ol/ol.css';
import type { Geometry } from '@embarjo/contracts';
import type { Coverage } from '../../api/api';
import { climatologyCube, climatologyLevels, getBasemap } from '../../api/api';
import { depthToAsk, heatmapCells, valueRange } from './heatmap';
import { contiguousRuns, useContextData } from '../../data/dataLayer';
import { keepPacks, packColour, shownPacks, usePacks } from '../common/packs';
import { usePanelExport } from '../../shell/png';
import { useStore } from '../../state/store';
import { annotationTimes, useDatasetAnnotations } from '../common/annotations';
import { extent, viridis } from '../common/colour';
import { tickLabel } from '../common/canvas';
import { ParameterPicker } from '../common/ParameterPicker';
import { isNumericKind, useParameters } from '../common/params';
import { numericSeries, resolutionLabel, typicalStep } from '../common/series';
import { NO_DATASET, setSelection, useContext, useCursor, useWindow } from '../common/view';
import type { PanelDefinition, PanelProps } from '../registry';
import { panelSetting, setPanelSetting } from '../../state/store';
import type { ProjectionId } from './projections';
import {
  PROJECTIONS,
  autoProjection,
  drawable,
  registerProjections,
  webglAvailable,
} from './projections';

/** Stable fallback, so the store selector does not return a new object each time. */
const NONE = {};

registerProjections();

interface MapSettings {
  projection: ProjectionId | null;
  graticule: boolean;
  track: boolean;
  annotations: boolean;
  climatology: 'off' | 'temperature' | 'salinity';
  /** The depth level of the climatology overlay, in metres; null is the shallowest. */
  climatologyDepth: number | null;
  colourBy: string | null;
  /** The sensor pack whose track and values are drawn; null is the first in id order. */
  pack: string | null;
}
const DEFAULTS: MapSettings = {
  projection: null,
  graticule: true,
  track: true,
  annotations: true,
  climatology: 'off',
  climatologyDepth: null,
  colourBy: null,
  pack: null,
};

type Basemap = { land: [number, number][][][]; coast: [number, number][][] };
let basemapCache: Promise<Basemap> | null = null;
function loadBasemap(): Promise<Basemap> {
  basemapCache ??= Promise.all([getBasemap('ne-land'), getBasemap('ne-coastline')]).then(
    ([land, coast]) => ({
      land: land.flatMap((f) =>
        f.geometry.type === 'Polygon'
          ? [f.geometry.coordinates]
          : (f.geometry as unknown as { type: string; coordinates: [number, number][][][] })
                .type === 'MultiPolygon'
            ? (f.geometry as unknown as { coordinates: [number, number][][][] }).coordinates
            : [],
      ),
      coast: coast.flatMap((f) =>
        f.geometry.type === 'LineString'
          ? [f.geometry.coordinates]
          : (f.geometry as unknown as { type: string; coordinates: [number, number][][] }).type ===
              'MultiLineString'
            ? (f.geometry as unknown as { coordinates: [number, number][][] }).coordinates
            : [],
      ),
    }),
  );
  basemapCache.catch(() => (basemapCache = null));
  return basemapCache;
}

const tf = (proj: string) => (c: [number, number]) =>
  transform(c, 'EPSG:4326', proj) as [number, number];

function olGeometry(g: Geometry, proj: string): OlGeometry | null {
  const t = tf(proj);
  if (g.type === 'Point') return new Point(t(g.coordinates));
  if (g.type === 'LineString') return new LineString(g.coordinates.map(t));
  if (g.type === 'Polygon') return new Polygon(g.coordinates.map((r) => r.map(t)));
  return null;
}

function MapPanel({ panelId, contextId }: PanelProps) {
  const settings = {
    ...DEFAULTS,
    ...useStore((s) => panelSetting<Partial<MapSettings>>(s.view, panelId, 'map', NONE)),
  };
  const set = (patch: Partial<MapSettings>) =>
    setPanelSetting(panelId, 'map', {
      ...panelSetting<Partial<MapSettings>>(useStore.getState().view, panelId, 'map', {}),
      ...patch,
    });
  const ctx = useContext(contextId);
  const window = useWindow(contextId);
  const cursor = useCursor(contextId);
  const theme = useStore((s) => s.prefs.theme);
  const params = useParameters(contextId).filter((p) => isNumericKind(p.kind));
  const data = useContextData(
    panelId,
    contextId,
    settings.colourBy ? [settings.colourBy] : params.slice(0, 1).map((p) => p.name),
  );
  const annotations = useDatasetAnnotations(ctx?.dataset ?? null, ctx?.variant ?? null);
  const feature = useStore((s) => s.session.datasets.find((d) => d.id === ctx?.dataset));
  const bboxKey =
    feature?.geometry?.type === 'Polygon' ? JSON.stringify(feature.geometry.coordinates[0]) : '';
  const dataset = useMemo(() => {
    if (!bboxKey) return null;
    const ring = JSON.parse(bboxKey) as [number, number][];
    const xs = ring.map((c) => c[0]);
    const ys = ring.map((c) => c[1]);
    return {
      bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [
        number,
        number,
        number,
        number,
      ],
    };
  }, [bboxKey]);
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<OlMap | null>(null);
  const layers = useRef<Record<string, VectorSource>>({});
  const [basemap, setBasemap] = useState<Basemap | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [gl] = useState(webglAvailable);
  const [climRange, setClimRange] = useState<[number, number] | null>(null);
  /** What the level drawn holds, said in the legend where the scale spans every level. */
  const [climLevelNote, setClimLevelNote] = useState('');
  /** The last answer holding every level, kept so that choosing a depth asks nothing. */
  const climWhole = useRef<{ key: string; cov: Coverage } | null>(null);
  /** The installed climatology's depth levels; none when it is surface only. */
  const [climLevels, setClimLevels] = useState<number[] | null>(null);
  const climDepth = climLevels ? depthToAsk(climLevels, settings.climatologyDepth ?? null) : null;
  const midLat = dataset?.bbox ? (dataset.bbox[1] + dataset.bbox[3]) / 2 : 0;
  const projection: ProjectionId = settings.projection ?? autoProjection(midLat);
  // Every pack rides on the same vehicle, so the map draws one pack's track (FR-05).
  const packs = usePacks(contextId);
  const pack = shownPacks(packs, settings.pack ? [settings.pack] : null)[0] ?? null;
  const result = data?.result?.columns ?? null;
  const cols = useMemo(() => (result && pack ? keepPacks(result, [pack]) : result), [result, pack]);

  useEffect(() => {
    loadBasemap().then(setBasemap, (e: Error) =>
      useStore.getState().notify('error', `Basemap failed to load: ${e.message}`),
    );
  }, []);

  // Create the map once per projection.
  useEffect(() => {
    if (!el.current) return;
    const src = (z: number, style: Style | ((f: Feature) => Style)) => {
      const s = new VectorSource();
      return { s, l: new VectorLayer({ source: s, style: style as Style, zIndex: z }) };
    };
    const land = src(
      0,
      new Style({ fill: new Fill({ color: theme === 'dark' ? '#2a3140' : '#e4e0d4' }) }),
    );
    const coast = src(
      1,
      new Style({
        stroke: new Stroke({ color: theme === 'dark' ? '#6b7688' : '#8a8577', width: 1 }),
      }),
    );
    const clim = src(
      2,
      (f: Feature) =>
        new Style({
          fill: new Fill({
            color: (f.get('colour') as string).replace('rgb', 'rgba').replace(')', ',0.55)'),
          }),
        }),
    );
    const track = src(
      4,
      new Style({
        stroke: new Stroke({
          // The frame carries the context colour, the track the pack's.
          color: pack ? packColour(packs, pack) : (ctx?.colour ?? '#4e9af1'),
          width: 2,
        }),
      }),
    );
    const ann = src(
      5,
      (f: Feature) =>
        new Style({
          stroke: new Stroke({ color: f.get('model') ? '#CC79A7' : '#56B4E9', width: 2 }),
          fill: new Fill({ color: f.get('model') ? '#CC79A733' : '#56B4E933' }),
          text: new Text({
            text: f.get('label') as string,
            fill: new Fill({ color: theme === 'dark' ? '#e6e9ee' : '#1b1f24' }),
            overflow: true,
          }),
        }),
    );
    const sel = src(
      6,
      new Style({
        stroke: new Stroke({ color: '#80a0ff', width: 2, lineDash: [6, 4] }),
        fill: new Fill({ color: 'rgba(128,160,255,0.12)' }),
      }),
    );
    const cur = src(
      7,
      new Style({
        image: new CircleStyle({
          radius: 6,
          stroke: new Stroke({ color: '#ff5555', width: 2 }),
          fill: new Fill({ color: '#ff555544' }),
        }),
      }),
    );
    const points = new VectorSource();
    const pointLayer = gl
      ? new WebGLPointsLayer({
          source: points,
          zIndex: 3,
          style: {
            'circle-radius': 3,
            'circle-fill-color': [
              'interpolate',
              ['linear'],
              ['get', 'v'],
              0,
              '#440154',
              0.25,
              '#3b528b',
              0.5,
              '#21918c',
              0.75,
              '#5ec962',
              1,
              '#fde725',
            ],
          },
        })
      : new VectorLayer({
          source: points,
          zIndex: 3,
          style: (f) =>
            new Style({
              image: new CircleStyle({
                radius: 2.5,
                fill: new Fill({ color: viridis(f.get('v') as number) }),
              }),
            }),
        });
    const grat = new Graticule({
      strokeStyle: new Stroke({
        color: theme === 'dark' ? 'rgba(200,210,230,0.25)' : 'rgba(40,50,70,0.25)',
        width: 1,
      }),
      showLabels: true,
      wrapX: false,
      zIndex: 8,
    });
    layers.current = {
      land: land.s,
      coast: coast.s,
      clim: clim.s,
      track: track.s,
      ann: ann.s,
      sel: sel.s,
      cur: cur.s,
      points,
    };
    const m = new OlMap({
      target: el.current,
      layers: [land.l, coast.l, clim.l, pointLayer, track.l, ann.l, sel.l, cur.l, grat],
      view: new View({
        projection,
        center: transform([0, midLat], 'EPSG:4326', projection),
        zoom: 2,
      }),
      controls: [],
      pixelRatio: devicePixelRatio,
    });
    m.set('graticule', grat);
    m.set('track', track.l);
    map.current = m;
    return () => {
      m.setTarget(undefined);
      m.dispose();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projection, theme, gl, ctx?.colour, pack, packs]);

  // Basemap.
  useEffect(() => {
    const { land, coast } = layers.current;
    if (!basemap || !land || !coast) return;
    const t = tf(projection);
    land.clear();
    coast.clear();
    land.addFeatures(
      basemap.land
        .filter((p) =>
          drawable(
            projection,
            p[0]!.map((c) => c[1]),
          ),
        )
        .map((p) => new Feature(new Polygon(p.map((r) => r.map(t))))),
    );
    coast.addFeatures(
      basemap.coast
        .filter((l) =>
          drawable(
            projection,
            l.map((c) => c[1]),
          ),
        )
        .map((l) => new Feature(new LineString(l.map(t)))),
    );
  }, [basemap, projection, theme]);

  // Overlay visibility.
  useEffect(() => {
    const m = map.current;
    (m?.get('graticule') as Graticule | undefined)?.setVisible(settings.graticule);
    (m?.get('track') as VectorLayer | undefined)?.setVisible(settings.track);
  }, [settings.graticule, settings.track, projection, theme]);

  // Track: one line per contiguous run, never bridging gaps or excluded data (FR-32).
  const runs = useMemo(
    () =>
      cols
        ? contiguousRuns(
            cols.time,
            data?.collection === 'observations'
              ? typicalStep(cols.time)
              : (data?.bucketSeconds ?? 1),
          )
        : [],
    [cols, data?.collection, data?.bucketSeconds],
  );
  useEffect(() => {
    const { track, points } = layers.current;
    if (!track || !points) return;
    track.clear();
    points.clear();
    if (!cols) return;
    const t = tf(projection);
    const upTo = cursor.upTo && cursor.time !== null ? cursor.time : Infinity;
    for (const [a, b] of runs) {
      const coords: [number, number][] = [];
      for (let i = a; i < b && cols.time[i]! <= upTo; i++)
        if (Number.isFinite(cols.lon[i]!) && Number.isFinite(cols.lat[i]!))
          coords.push(t([cols.lon[i]!, cols.lat[i]!]));
      if (coords.length > 1) track.addFeature(new Feature(new LineString(coords)));
    }
    const v = settings.colourBy ? numericSeries(cols, settings.colourBy)?.value : null;
    const e = v ? extent(v) : null;
    if (v && e) {
      const stride = Math.max(1, Math.floor(cols.length / 20000));
      const feats: Feature[] = [];
      for (let i = 0; i < cols.length; i += stride) {
        if (cols.time[i]! > upTo || !Number.isFinite(v[i]!)) continue;
        const f = new Feature(new Point(t([cols.lon[i]!, cols.lat[i]!])));
        f.set('v', (v[i]! - e[0]) / (e[1] - e[0] || 1));
        feats.push(f);
      }
      points.addFeatures(feats);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cols,
    runs,
    projection,
    theme,
    settings.colourBy,
    cursor.upTo,
    cursor.upTo ? cursor.time : null,
    gl,
  ]);

  // Fit to the trip when the dataset or projection changes.
  const fitKey = `${ctx?.dataset}|${projection}|${theme}|${!!cols}`;
  const fitted = useRef('');
  useEffect(() => {
    const m = map.current;
    const src = layers.current.track;
    if (!m || !src || fitted.current === fitKey || src.getFeatures().length === 0) return;
    fitted.current = fitKey;
    const ext = src.getExtent();
    if (ext) m.getView().fit(ext, { padding: [40, 40, 40, 40], maxZoom: 11 });
  });

  // Cursor marker (FR-42).
  useEffect(() => {
    const src = layers.current.cur;
    if (!src) return;
    src.clear();
    if (!cols || cursor.time === null) return;
    let lo = 0;
    let hi = cols.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cols.time[mid]! < cursor.time) lo = mid + 1;
      else hi = mid;
    }
    if (Number.isFinite(cols.lon[lo]!))
      src.addFeature(new Feature(new Point(tf(projection)([cols.lon[lo]!, cols.lat[lo]!]))));
  }, [cursor.time, cols, projection, theme]);

  // Annotations with an area, plus temporal ones drawn along the track.
  useEffect(() => {
    const src = layers.current.ann;
    if (!src) return;
    src.clear();
    if (!settings.annotations) return;
    for (const a of annotations) {
      const label =
        a.properties.source === 'model' ? (a.properties.model ?? '') : a.properties.tags.join(', ');
      let g = a.geometry ? olGeometry(a.geometry, projection) : null;
      const times = annotationTimes(a);
      if (!g && times && cols) {
        const coords: [number, number][] = [];
        for (let i = 0; i < cols.length; i++)
          if (
            cols.time[i]! >= times[0] &&
            cols.time[i]! <= times[1] &&
            Number.isFinite(cols.lon[i]!)
          )
            coords.push(tf(projection)([cols.lon[i]!, cols.lat[i]!]));
        if (coords.length > 1) g = new LineString(coords);
      }
      if (!g) continue;
      const f = new Feature(g);
      f.set('label', label);
      f.set('model', a.properties.source === 'model');
      src.addFeature(f);
    }
  }, [annotations, settings.annotations, projection, cols, theme]);

  // Selection (linked across panels).
  useEffect(() => {
    const src = layers.current.sel;
    if (!src) return;
    src.clear();
    if (ctx?.selection?.area)
      src.addFeature(new Feature(new Polygon([ctx.selection.area.map(tf(projection))])));
  }, [ctx?.selection?.area, projection, theme]);

  // Climatology heatmap as polygons (FR-16), over the trip's area and month.
  useEffect(() => {
    const src = layers.current.clim;
    if (!src) return;
    src.clear();
    if (settings.climatology === 'off' || !dataset?.bbox || !window || !climLevels) return;
    const [w, s, e, n] = dataset.bbox;
    const bbox: [number, number, number, number] = [
      Math.floor(w) - 3,
      Math.max(-89, Math.floor(s) - 3),
      Math.ceil(e) + 3,
      Math.min(89, Math.ceil(n) + 3),
    ];
    let cancelled = false;
    const parameter = settings.climatology;
    const month = new Date(window[0] * 1000).toISOString().replace('.000Z', 'Z');
    // Every level is asked for at once and kept, so that all of them are coloured on one
    // scale and a deeper level looks different from a shallower one. Each level on its
    // own smallest and largest would look the same wherever the levels are alike in
    // pattern. If every level is too much to ask for, the level drawn is asked for alone.
    const key = `${parameter} ${bbox.join(',')} ${month.slice(0, 7)} ${climLevels.join(',')}`;
    const kept = climWhole.current?.key === key ? climWhole.current.cov : null;
    const whole = kept
      ? Promise.resolve(kept)
      : climatologyCube(bbox, parameter, month).then((cov) => {
          climWhole.current = { key, cov };
          return cov;
        });
    whole
      .catch((err: Error) => {
        if (climDepth === null) throw err;
        return climatologyCube(bbox, parameter, month, climDepth);
      })
      .then((cov) => {
        if (cancelled) return;
        const cells = heatmapCells(cov, parameter, climDepth);
        const ex = valueRange(cov, parameter);
        setClimRange(ex);
        const own = extent(cells.map((c) => c.value));
        setClimLevelNote(
          (cov.domain.axes.z?.values.length ?? 1) < 2
            ? ''
            : own
              ? ` (${tickLabel(own[0])} to ${tickLabel(own[1])})`
              : ' (no values here)',
        );
        if (!ex) return;
        const t = tf(projection);
        src.addFeatures(
          cells.map((c) => {
            const f = new Feature(new Polygon([c.ring.map(t)]));
            f.set('colour', viridis((c.value - ex[0]) / (ex[1] - ex[0] || 1)));
            return f;
          }),
        );
      })
      .catch((err: Error) =>
        useStore.getState().notify('error', `Climatology failed: ${err.message}`),
      );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.climatology, climLevels, climDepth, dataset?.bbox, window?.[0], projection, theme]);

  // The depth levels of the climatology in use, read when the overlay is switched on and
  // again when the trip in view changes or is marked stale (as an install marks it).
  const overlay = settings.climatology !== 'off';
  const builtOn = `${ctx?.dataset} ${feature?.properties.climatology_version} ${feature?.properties.stale}`;
  useEffect(() => {
    if (!overlay) return;
    let cancelled = false;
    climatologyLevels()
      .then((levels) => !cancelled && setClimLevels(levels))
      .catch(() => !cancelled && setClimLevels([]));
    return () => {
      cancelled = true;
    };
  }, [overlay, builtOn]);

  // Draw an area to select (FR-45).
  useEffect(() => {
    const m = map.current;
    if (!m || !drawing || !contextId) return;
    const draw = new Draw({ type: 'Polygon', source: new VectorSource() });
    draw.on('drawend', (ev) => {
      const g = ev.feature.getGeometry() as Polygon;
      const ring = g
        .getCoordinates()[0]!
        .map((c) => transform(c, projection, 'EPSG:4326') as [number, number]);
      setSelection(contextId, {
        time:
          useStore.getState().view.contexts.find((c) => c.id === contextId)?.selection?.time ??
          null,
        area: ring,
        source: panelId,
      });
      setDrawing(false);
    });
    m.addInteraction(draw);
    return () => void m.removeInteraction(draw);
  }, [drawing, projection, contextId, panelId, theme]);

  usePanelExport(panelId, () => {
    const canvases = el.current?.querySelectorAll('canvas');
    if (!canvases?.length) return null;
    const first = canvases[0]!;
    const out = document.createElement('canvas');
    out.width = first.width;
    out.height = first.height;
    const g = out.getContext('2d')!;
    canvases.forEach((c) => g.drawImage(c, 0, 0));
    return out;
  });

  const colourExtent =
    cols && settings.colourBy ? extent(numericSeries(cols, settings.colourBy)?.value ?? []) : null;
  return (
    <div className="map-panel">
      <div className="panel-toolbar map-toolbar" data-tour="map-toolbar">
        <select
          value={projection}
          onChange={(e) => set({ projection: e.target.value as ProjectionId })}
          aria-label="Projection"
          data-tour="map-projection"
        >
          {PROJECTIONS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <span className="overlay-toggles" data-tour="map-overlays">
          <label>
            <input
              type="checkbox"
              checked={settings.track}
              onChange={(e) => set({ track: e.target.checked })}
            />{' '}
            Track
          </label>
          <label>
            <input
              type="checkbox"
              checked={settings.graticule}
              onChange={(e) => set({ graticule: e.target.checked })}
            />{' '}
            Grid
          </label>
          <label>
            <input
              type="checkbox"
              checked={settings.annotations}
              onChange={(e) => set({ annotations: e.target.checked })}
            />{' '}
            Annotations
          </label>
          <select
            value={settings.climatology}
            onChange={(e) => set({ climatology: e.target.value as MapSettings['climatology'] })}
            aria-label="Climatology overlay"
          >
            <option value="off">No climatology</option>
            <option value="temperature">Climatology: temperature</option>
            <option value="salinity">Climatology: salinity</option>
          </select>
          {settings.climatology !== 'off' && climDepth !== null && (
            <select
              value={String(climDepth)}
              onChange={(e) => set({ climatologyDepth: Number(e.target.value) })}
              aria-label="Climatology depth"
            >
              {climLevels!.map((level) => (
                <option key={level} value={String(level)}>
                  at {level} m
                </option>
              ))}
            </select>
          )}
        </span>
        <ParameterPicker
          label="Colour"
          parameters={params}
          value={settings.colourBy ? [settings.colourBy] : []}
          onChange={(v) => set({ colourBy: v[0] === settings.colourBy ? null : (v[0] ?? null) })}
          testId="map-colour"
        />
        {packs.length > 1 && (
          <select
            value={pack ?? ''}
            onChange={(e) => set({ pack: e.target.value })}
            aria-label="Sensor pack"
            title="The sensor pack whose track and values are drawn"
          >
            {packs.map((p) => (
              <option key={p} value={p}>
                Pack {p}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        <button
          className={drawing ? 'keep active' : 'keep'}
          onClick={() => setDrawing(!drawing)}
          data-tour="map-draw"
          title="Draw an area on the map: click points, double-click to finish"
        >
          {drawing ? 'Drawing… (double-click ends)' : 'Draw area'}
        </button>
      </div>
      <div className="map-wrap">
        <div
          className="map-canvas"
          ref={el}
          data-tour="map-canvas"
          data-testid={`map-${panelId}`}
        />
        {!ctx?.dataset && <p className="empty-state overlay">{NO_DATASET}</p>}
        <div className="map-status muted small">
          {gl ? 'WebGL' : 'Canvas (no WebGL)'} ·{' '}
          {data ? resolutionLabel(data.collection, data.bucketSeconds) : ''}
          {data?.loading ? ' · loading…' : ''}
        </div>
        {colourExtent && (
          <div className="colour-bar map-legend">
            <span>{tickLabel(colourExtent[0])}</span>
            <span className="ramp" />
            <span>{tickLabel(colourExtent[1])}</span>
          </div>
        )}
        {settings.climatology !== 'off' && climRange && (
          <div className="colour-bar map-legend clim">
            <span>
              Climatology {settings.climatology}
              {climDepth !== null && ` at ${climDepth} m`}
              {climLevelNote}
            </span>
            <span>{tickLabel(climRange[0])}</span>
            <span className="ramp" />
            <span>{tickLabel(climRange[1])}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'map',
  icon: 'M1.5 3.5l4-1.5 5 2 4-1.5v10l-4 1.5-5-2-4 1.5zM5.5 2v10M10.5 4v10',
  title: 'Map',
  description: 'Track, basemap, climatology, annotations; polar projections',
  component: MapPanel,
  usesContext: true,
  tour: [
    {
      target: 'map-projection',
      title: 'Projection',
      body: 'Switch projection at any time, including polar stereographic for high-latitude trips.',
    },
    {
      target: 'map-overlays',
      title: 'Overlays',
      body: 'Turn the track, grid, annotations and the climatology heatmap on and off.',
    },
    {
      target: 'map-draw',
      title: 'Select an area',
      body: 'Draw an area to select it for the context, then annotate it.',
    },
    {
      target: 'map-canvas',
      title: 'The map',
      body: 'The track breaks at gaps and never joins across excluded data. The red ring is the replay cursor.',
    },
  ],
};
