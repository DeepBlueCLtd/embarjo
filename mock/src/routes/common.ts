/** Landing page, conformance, OpenAPI, collections and queryables (contract §1, §3). */
import type { Collection, Queryables, QueryableProperty } from '@embarjo/contracts';
import { API_VERSION, LEVELS } from '@embarjo/contracts';
import type { MockCore } from '../core';
import type { Router } from '../http';
import { HttpError, json } from '../http';

export const CONFORMANCE = [
  'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core',
  'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson',
  'http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/queryables',
  'http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/filter',
  'http://www.opengis.net/spec/ogcapi-features-4/1.0/conf/create-replace-delete',
  'http://www.opengis.net/spec/cql2/1.0/conf/basic-cql2',
  'http://www.opengis.net/spec/cql2/1.0/conf/advanced-comparison-operators',
  'http://www.opengis.net/spec/cql2/1.0/conf/basic-spatial-functions',
  'http://www.opengis.net/spec/cql2/1.0/conf/basic-spatial-functions-plus',
  'http://www.opengis.net/spec/cql2/1.0/conf/property-property',
  'http://www.opengis.net/spec/cql2/1.0/conf/arithmetic',
  'http://www.opengis.net/spec/cql2/1.0/conf/temporal-functions',
  'http://www.opengis.net/spec/cql2/1.0/conf/cql2-json',
  'http://www.opengis.net/spec/cql2/1.0/conf/cql2-text',
  'http://www.opengis.net/spec/ogcapi-edr-1/1.0/conf/core',
  'http://www.opengis.net/spec/ogcapi-edr-1/1.0/conf/covjson',
  'http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/core',
  'http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/json',
  'http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/job-list',
  'http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/dismiss',
  'http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/async-execute',
];

const link = (href: string, rel: string, title?: string) => ({
  href,
  rel,
  type: 'application/json',
  ...(title ? { title } : {}),
});

export const COLLECTIONS: Collection[] = [
  {
    id: 'datasets',
    title: 'Dataset catalogue',
    description: 'One feature per imported trip',
    itemType: 'feature',
    links: [],
  },
  {
    id: 'observations',
    title: 'Observations (one row per sensor pack reading)',
    itemType: 'feature',
    links: [],
  },
  ...LEVELS.map((l) => ({
    id: l.collection,
    title: `Observations, ${l.seconds} s overview level`,
    itemType: 'feature',
    links: [],
  })),
  { id: 'annotations', title: 'Annotations', itemType: 'feature', links: [] },
  { id: 'tags', title: 'Tag vocabulary', itemType: 'feature', links: [] },
  { id: 'models', title: 'Model registry', itemType: 'feature', links: [] },
  {
    id: 'ne-coastline',
    title: 'Natural Earth coastline (low detail)',
    itemType: 'feature',
    links: [],
  },
  { id: 'ne-land', title: 'Natural Earth land (low detail)', itemType: 'feature', links: [] },
  {
    id: 'climatology',
    title: 'Climatology (EDR)',
    description: 'Monthly means; synthetic in the mock',
    links: [],
  },
].map((c) => ({
  ...c,
  links: [
    link(`/collections/${c.id}`, 'self'),
    ...(c.id === 'climatology' ? [] : [link(`/collections/${c.id}/items`, 'items')]),
  ],
}));

export function registerCommon(router: Router, core: MockCore): void {
  router.add('GET', '/', () =>
    json({
      title: 'UUV Display Retrofit (mock backend, synthetic data)',
      description: 'Browser mock implementing the API contract over SYNTHETIC demo trips',
      'x-uuv-api-version': API_VERSION,
      'x-uuv-verification': core.opts.verification === true,
      links: [
        link('/', 'self'),
        link('/conformance', 'conformance'),
        link('/collections', 'data'),
        link('/openapi', 'service-desc'),
        link('/processes', 'http://www.opengis.net/def/rel/ogc/1.0/processes'),
      ],
    }),
  );
  router.add('GET', '/conformance', () => json({ conformsTo: CONFORMANCE }));
  router.add('GET', '/openapi', () =>
    json({
      openapi: '3.0.3',
      info: { title: 'UUV Display Retrofit API (mock)', version: API_VERSION },
      paths: Object.fromEntries(
        [
          '/',
          '/conformance',
          '/collections',
          '/collections/{collectionId}',
          '/collections/{collectionId}/items',
          '/collections/{collectionId}/queryables',
          '/processes',
          '/processes/{processId}/execution',
          '/jobs',
          '/jobs/{jobId}',
        ].map((p) => [p, {}]),
      ),
    }),
  );
  router.add('GET', '/collections', () =>
    json({ collections: COLLECTIONS, links: [link('/collections', 'self')] }),
  );
  router.add('GET', '/collections/{id}', (_r, { id }) => {
    const c = COLLECTIONS.find((x) => x.id === id);
    if (!c) throw new HttpError(404, 'NotFound', `collection ${id} not found`);
    return json(c);
  });
  router.add('GET', '/collections/{id}/queryables', (_r, { id }, url) =>
    json(queryables(core, id!, url.searchParams.get('dataset'))),
  );
}

function queryables(core: MockCore, id: string, dataset: string | null): Queryables {
  const props: Record<string, QueryableProperty> = {};
  const base = {
    $schema: 'https://json-schema.org/draft/2019-09/schema',
    $id: `/collections/${id}/queryables`,
    type: 'object' as const,
    title: id,
  };
  if (id === 'observations' || LEVELS.some((l) => l.collection === id)) {
    props.time = { type: 'string', format: 'date-time', title: 'Time (UTC)' };
    props.geometry = { type: 'string', format: 'geometry-point', title: 'Position' };
    const records = Object.values(core.state.datasets).filter(
      (d) => d.status !== 'deleted_annotations_retained' && (!dataset || d.id === dataset),
    );
    if (dataset && records.length === 0)
      throw new HttpError(404, 'NotFound', `dataset ${dataset} not found`);
    const packs = [...new Set(records.flatMap((d) => (d.packs ?? []).map((p) => p.id)))].sort();
    props.pack = { type: 'string', title: 'Sensor pack', enum: packs };
    for (const d of records) {
      for (const [name, p] of Object.entries(d.parameters)) {
        props[name] = {
          type: p.kind === 'categorical' || p.kind === 'text' ? 'string' : 'number',
          title: p.title,
          'x-uuv-unit': p.unit,
          'x-uuv-kind': p.kind,
          'x-uuv-group': p.group,
          ...(p.model ? { 'x-uuv-model': p.model, 'x-uuv-model-version': p.model_version! } : {}),
        };
      }
    }
  } else if (id === 'annotations') {
    props.time_start = { type: 'string', format: 'date-time', title: 'Start (UTC)' };
    props.time_end = { type: 'string', format: 'date-time', title: 'End (UTC)' };
    props.note = { type: 'string', title: 'Note' };
    props.tags = { type: 'string', title: 'Tags' };
    props.source = { type: 'string', title: 'Source' };
    props.model = { type: 'string', title: 'Model' };
    props.geometry = { type: 'string', format: 'geometry-any', title: 'Extent' };
  } else if (!COLLECTIONS.some((c) => c.id === id)) {
    throw new HttpError(404, 'NotFound', `collection ${id} not found`);
  }
  return { ...base, properties: props };
}
