# Annotations and tags

An *annotation* marks a time range, an area, or both, on a trip, with a note. *Manual*
annotations are made by the analyst and carry tags; *model* annotations are emitted by
models during a build (MOD-02) and are read-only. Annotations are linked to a trip by its
source files, not by the dataset, so they survive deletion and re-import. This slice
covers the annotation record, its validation, listing, filtering, export, the tag
vocabulary and tag rename and merge.

Traces to FR-03, FR-14, FR-44 to FR-47.

```mermaid
flowchart LR
  A[Analyst] -->|POST / PUT / DELETE| M[Manual annotations]
  B[Build] -->|replaces on each build| X[Model annotations]
  M --> L[annotations collection]
  X --> L
  L -->|f=csv| CSV
  L -->|f=json| GJ[GeoJSON]
  M --> T[tags vocabulary]
  T -->|tags-rename, tags-merge| M
```

## The annotation record

- **ANN-01 [Required]** An annotation is a GeoJSON feature: `geometry` (a GeoJSON
  geometry, or null) and properties `id`, `dataset_key`, `orphaned`, `variant`,
  `time_start`, `time_end` (UTC timestamps or both null), `note`, `tags`, `source`
  (`manual` or `model`), `model`, `model_version` (null for manual), `pack` (the sensor
  pack of a per-pack model's annotation; null for manual and multi-pack model
  annotations, [open](../open-questions.md)), `created`, `modified`. `GET /collections/annotations/items/{id}` returns one; unknown → 404
  `NotFound`.
- **ANN-02 [Required]** `POST /collections/annotations/items` with a feature creates a
  manual annotation: 201, the feature, and `Location` naming it. The service sets `id`,
  `source: manual`, `variant: null`, `model` and `model_version` null, `created` and
  `modified` to now, `note` to `""` if absent, and stores `dataset_key` sorted.
- **ANN-03 [Required]** `dataset_key` is the sorted list of the trip's source file
  hashes (CAT-04). An annotation is *orphaned* when no dataset that is neither deleted
  nor being built for the first time holds every hash in its key. Orphaned annotations
  are kept and shown as such; they reattach when the file set is imported again
  (CAT-08).

## Validation

- **ANN-04 [Required]** A create or replace is refused with 400 `InvalidAnnotation`, in
  this order, when: `properties.dataset_key` is not a non-empty list; there is neither a
  `time_start` nor a geometry; exactly one of `time_start` and `time_end` is given
  (absent and null are the same); `time_end` is before `time_start`, or either is not a
  timestamp; `tags` is not a list of strings that are non-blank after trimming; no dataset
  (other than a deleted one) holds every hash of the key.
- **ANN-05 [Required]** Tags are matched ignoring case: each given tag is trimmed, then
  replaced by the spelling already in use on any annotation, if there is one; a tag that
  repeats an earlier one in the same list (ignoring case) is dropped. Order is otherwise
  kept.

## Changing and deleting

- **ANN-06 [Required]** `PUT …/items/{id}` replaces a manual annotation's key, times,
  geometry, note and tags (validated as ANN-04 and ANN-05) and sets `modified`; it answers
  200 with the feature. `DELETE …/items/{id}` answers 204. Either on a model annotation →
  403 `ModelAnnotation`; on an unknown id → 404 `NotFound`. A refused request changes
  nothing.
- **ANN-07 [Required]** Model annotations are replaced whenever their dataset (or variant)
  is built again, are deleted with their dataset (CAT-07) or variant (CAT-12), and carry
  the model's name and version and no tags.

## Listing, filtering, export

- **ANN-08 [Required]** `GET /collections/annotations/items` lists annotations, ordered by
  `time_start` (annotations without one first) then `id`, paged as other collections.
  Query parameters:
  - `dataset`: only annotations whose key is within that dataset's hashes; unknown → 404
    `NotFound`.
  - `variant`: model annotations of that variant plus all manual annotations; without
    it, model annotations of the full run plus manual ones.
  - `orphaned=true`: only orphaned ones.
  - A CQL2 JSON filter (`POST …/items?filter-lang=cql2-json` with the filter as body)
    over the queryables `time_start`, `time_end` (temporal), `note`, `tags` (a set,
    compared ignoring case), `source`, `model` and `geometry` (the centroid of the
    geometry's points), evaluated as in the [filter builder](../filter-builder/README.md).
- **ANN-09 [Required]** `f=json` (default) is GeoJSON; `f=csv` is UTF-8 CSV with the
  header `id,source,model,model_version,pack,time_start,time_end,bbox_west,bbox_south,
  bbox_east,bbox_north,geometry_wkt,tags,note,dataset_key,created,modified` and one row
  per annotation, line ends `\n`, empty cells for nulls, tags and key joined with `;`,
  the bounding box of the geometry's points, and the whole geometry as well-known text:
  `POINT (x y)`, `LINESTRING (x y, x y)` or `POLYGON ((x y, x y, …), (…))` with every
  ring, one space after each comma and before each opening bracket. A number is written
  in its shortest form that reads back as the same number, with no exponent and, when
  whole, no decimal point (`48`, `-16.5`, `0.00001`). A cell holding a comma, a quote or
  a line end is quoted, with quotes doubled. Any other `f` → 400 `InvalidParameter`.

## The tag vocabulary

- **ANN-10 [Required]** `GET /collections/tags/items` lists one feature per distinct tag
  spelling on any annotation: `id` and `tag` are the spelling, `geometry` null,
  `usage_count` the number of annotations that carry it; ordered by the lower-cased tag.
- **ANN-11 [Required]** `tags-rename` (`from`, `to`) and `tags-merge` (`from` a non-empty
  list, `to`) rewrite every annotation that has any `from` tag (ignoring case): its tags
  become those that match neither a `from` tag nor `to` (ignoring case), in their order,
  followed by `to` (trimmed); `modified` is set. They answer `{counts}`, the usage count
  of every spelling afterwards. The spelling written is `to` as given, unless `to`
  (ignoring case) is not one of the `from` tags and some annotation already has a tag
  equal to it ignoring case: then that existing spelling, the most used, ties broken by
  code point order. `from` not a list for a merge → 400 `InvalidInput`.

## Fixtures

| File | Operation |
|---|---|
| [scenarios.json](fixtures/scenarios.json) | `httpScenario` against a fresh service, as defined in [conventions](../conventions.md#http-scenarios) |
