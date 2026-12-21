# HTTP API basics

The client and the command-line tool reach the service only through an HTTP API shaped
after OGC API standards. This slice covers what every request shares: the address, the
guard, errors, the resources that describe the API, and the parameter naming rule. Other
slices specify each collection and process.

Traces to AR-01, AR-08, AR-09, NFR-09, NFR-11 and the API contract §1, §3, §5.

```mermaid
flowchart LR
  R[Request] --> H{Host is 127.0.0.1:8743?}
  H -- no --> E421[421 MisdirectedRequest]
  H -- yes --> M{GET or HEAD?}
  M -- yes --> Route
  M -- no --> O{Origin header?}
  O -- absent --> Route
  O -- "http://127.0.0.1:8743" --> Route
  O -- other --> E403[403 ForbiddenOrigin]
  Route{Path known?} -- no --> E404[404 NotFound]
  Route -- "yes, method not" --> E405[405 MethodNotAllowed]
  Route -- yes --> Handler
```

## Address and versions

- **API-01 [Required]** The service listens on `127.0.0.1` port `8743` only, and its
  origin is `http://127.0.0.1:8743`. If the port is taken, see the operations slice.
- **API-02 [Required]** The API version is `0.12`. The landing page reports it as
  `x-uuv-api-version`. A change to any behaviour in this specification that a client can
  see bumps the version.
- **API-03 [Required]** Responses are JSON (`application/json`) unless a format parameter
  asks otherwise (`f=arrow`, `f=csv`). Times are UTC, written as ISO 8601 with a `Z`
  suffix and no fractional seconds when whole (`2026-03-02T06:00:00Z`).

## The local-request guard

- **API-04 [Required]** In front of every route, in this order:
  1. The `Host` header is not exactly `127.0.0.1:8743` → **421** `MisdirectedRequest`.
  2. The method is not `GET` or `HEAD`, an `Origin` header is present, and it is not
     exactly `http://127.0.0.1:8743` → **403** `ForbiddenOrigin`.
  3. Otherwise the request proceeds. A request without `Origin` (the command-line tool)
     may change state.
- **API-05 [Incidental]** A browser asking for `/` with `Accept` including `text/html` is
  redirected (302) to the bundled client at `/app/` when one is installed.

## Errors

- **API-06 [Required]** Every error is `{"code": <string>, "description": <string>}` with
  an HTTP status. The codes, and the status each comes with:

  | Status | Codes |
  |---|---|
  | 400 | `InvalidBody` (not JSON), `MissingParameter`, `InvalidParameter`, `InvalidInput` (process inputs), `InvalidFilter`, `UnsupportedOperator`, `UnknownProperty`, `UnsupportedFilterLanguage`, `WindowTooLong`, `InvalidAnnotation`, `TooLarge`, `NotATripFolder`, `NotSync` (an async-only process called synchronously, or the reverse) |
  | 403 | `ForbiddenOrigin`, `ModelAnnotation`, `NotReadable` (a folder the service cannot read), `CommandLineOnly` |
  | 404 | `NotFound` (unknown path, collection, item or dataset), `NoSuchProcess`, `NoSuchJob`, `ResultNotReady` |
  | 405 | `MethodNotAllowed` (known path, other method) |
  | 409 | `Busy`, `NotBuilt` (dataset has no built version yet), `NoCurrentVersion`, `AlreadyImported`, `SourcesMissing`, `NothingPending` |
  | 421 | `MisdirectedRequest` |
  | 500 | `InternalError` |

  The `description` wording is **[Incidental]**; it names the offending value where there
  is one (an operator, a property, a file).

## Describing the API

- **API-07 [Required]** `GET /` returns `title`, `description`, `x-uuv-api-version`,
  `x-uuv-verification` (see the [verification extension](../verification/README.md)) and
  `links` with relations `self`, `conformance`, `data` (to `/collections`),
  `service-desc` (to `/openapi`) and the OGC processes relation (to `/processes`).
- **API-08 [Required]** `GET /conformance` returns `{"conformsTo": [...]}` with exactly
  these classes (prefix `http://www.opengis.net/spec/`):

  | Standard | Classes |
  |---|---|
  | `ogcapi-features-1/1.0/conf/` | `core`, `geojson` |
  | `ogcapi-features-3/1.0/conf/` | `queryables`, `filter` |
  | `ogcapi-features-4/1.0/conf/` | `create-replace-delete` |
  | `cql2/1.0/conf/` | `basic-cql2`, `advanced-comparison-operators`, `basic-spatial-functions`, `basic-spatial-functions-plus`, `property-property`, `arithmetic`, `temporal-functions`, `cql2-json`, `cql2-text` |
  | `ogcapi-edr-1/1.0/conf/` | `core`, `covjson` |
  | `ogcapi-processes-1/1.0/conf/` | `core`, `json`, `job-list`, `dismiss`, `async-execute` |

  Temporal functions apply to annotations only; CQL2 text is for debugging only.
- **API-09 [Incidental]** `GET /openapi` returns a minimal OpenAPI 3 document listing
  the paths.
- **API-10 [Required]** `GET /collections` lists these collections, each with `id`,
  `title`, `itemType: "feature"` (except `climatology`) and links `self` and `items`
  (except `climatology`): `datasets`, `observations`, `observations-10s`,
  `observations-1m`, `observations-10m`, `observations-1h`, `annotations`, `tags`,
  `models`, `ne-coastline`, `ne-land`, `climatology`. `GET /collections/{id}` returns one,
  or 404.

## Queryables and parameter names

- **API-11 [Required]** `GET /collections/{id}/queryables[?dataset=…]` returns a JSON
  Schema object whose `properties` name every filterable property:
  - For observation collections: `time` (`type: string`, `format: date-time`),
    `geometry` (`format: geometry-point`), `pack` (`type: string`, title "Sensor pack",
    `enum` listing the pack ids in id order), then every parameter of the named dataset
    (or of all datasets that are not deleted), each with `type` (`number` for continuous
    and circular kinds, `string` for categorical and text), `title`, `x-uuv-unit`,
    `x-uuv-kind`, `x-uuv-group` (`measured` or `derived`), and `x-uuv-model` and
    `x-uuv-model-version` for derived parameters. An
    unknown dataset is 404.
  - For `annotations`: `time_start`, `time_end`, `note`, `tags`, `source`, `model`,
    `geometry`.
  - For other known collections: no properties. Unknown collection: 404.
- **API-12 [Required]** Parameter names follow one rule (`normaliseName`): lower-case the
  text; transliterate letters to plain ASCII (Unicode compatibility decomposition, NFKD,
  then drop every combining mark, then `ß`→`ss`, `æ`→`ae`, `œ`→`oe`, `ø`→`o`, `đ` and
  `ð`→`d`, `þ`→`th`, `ł`→`l`, dotless `ı`→`i`); replace every run of characters other
  than `a`–`z` and `0`–`9` by one `_`; then remove leading and trailing `_`. A measured parameter is
  `normaliseName(column)`, the same for every sensor pack; a derived one is
  `normaliseName(model) + "__" + normaliseName(output)`. Names come from this rule only;
  display names, units and kinds come from the parameter mapping, never from the name.
  So `Température` → `temperature` and `Straße` → `strasse`. Two columns of one file that
  get the same name are refused at import (IMP-10).
- **API-13 [Required]** The service handles one data query at a time (AR-08); the client
  sends one at a time.

## Mock

- **API-14 [Required]** A browser-only mock implements this whole API over synthetic
  trips, in-process, with identical behaviour (statuses, codes, headers, job
  lifecycle). Because a browser drops a script-set `Origin`, the mock also treats a
  header `x-mock-origin` as the origin **[Incidental]**.

## Fixtures

| File | Operation |
|---|---|
| [names.json](fixtures/names.json) | `parameterName(kind, owner, raw)`: `kind` is `normalise`, `measured` or `derived` |
| [http.json](fixtures/http.json) | `httpExchange(method, path, headers, body?)` on a service with no datasets. `expect.response` holds `status`, and optionally `code` (the error code) and `contains` (a JSON value the body must contain: every key of an object, every item of a list, recursively) |
