/**
 * Types for the resources in docs/api-contract.md (v0.5). Both implementations (the
 * Python service and the TypeScript mock) produce these shapes; the client consumes them.
 * Section numbers refer to the contract.
 */

/** ISO 8601 UTC timestamp string, e.g. 2026-03-01T00:00:00Z. */
export type Timestamp = string;

/** OGC exception shape (§1). */
export interface ApiError {
  code: string;
  description: string;
}

export interface Link {
  href: string;
  rel: string;
  type?: string;
  title?: string;
}

export interface LandingPage {
  title: string;
  description: string;
  'x-uuv-api-version': string;
  links: Link[];
}

export interface Conformance {
  conformsTo: string[];
}

export interface Collection {
  id: string;
  title: string;
  description?: string;
  itemType?: string;
  links: Link[];
}

export interface Collections {
  collections: Collection[];
  links: Link[];
}

/** Geometry subset used by the contract (GeoJSON). */
export type Geometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'LineString'; coordinates: [number, number][] };

export interface Feature<P> {
  type: 'Feature';
  id: string;
  geometry: Geometry | null;
  properties: P;
}

export interface FeatureCollection<P> {
  type: 'FeatureCollection';
  features: Feature<P>[];
  numberMatched?: number;
  numberReturned: number;
  links: Link[];
}

// §2.1 datasets ------------------------------------------------------------------------

export type DatasetStatus =
  'building' | 'ready' | 'partial' | 'failed' | 'deleted_annotations_retained';
export type BuildKind = 'import' | 'rebuild' | 'cold-start';
export type ModelOutcome = 'ok' | 'failed' | 'skipped';

export interface SourceFile {
  name: string;
  hash: string;
  rows: number;
}

export interface PackFiles {
  pack: string;
  files: SourceFile[];
}

export interface QuarantinedRow {
  file: string;
  line: number;
  reason: string;
}

export interface DroppedRepeat {
  file: string;
  line: number;
}

/** One sensor pack of a dataset (decision record 0007). */
export interface PackSpan {
  id: string;
  time_start: Timestamp | null;
  time_end: Timestamp | null;
  rows: number;
}

export interface DatasetModel {
  name: string;
  version: string;
  code_hash: string;
  outcome: ModelOutcome;
}

export interface Variant {
  id: string;
  label: string;
  start_time: Timestamp;
  window: [Timestamp, Timestamp];
  created: Timestamp;
}

export interface DatasetProperties {
  id: string;
  label: string;
  source_folder: string;
  sources_present: boolean;
  files: PackFiles[];
  quarantined: QuarantinedRow[];
  dropped_repeats: DroppedRepeat[];
  time_start: Timestamp | null;
  time_end: Timestamp | null;
  /** Earliest start and latest end over all packs are time_start and time_end. */
  packs: PackSpan[];
  status: DatasetStatus;
  stale: boolean;
  job: string | null;
  build_kind: BuildKind | null;
  pending_resolution: boolean;
  models: DatasetModel[];
  variants: Variant[];
  format_version: string;
  climatology_version: string;
  mapping_version: string;
  size_bytes: number;
}

// §2.2 / §2.3 observations ---------------------------------------------------------------

export type ParameterValue = number | string | null;

/** One pack reading (§2.2): dataset, pack, time, then one property per parameter. */
export interface ObservationProperties {
  dataset: string;
  pack: string;
  time: Timestamp;
  [parameter: string]: ParameterValue;
}

/** One overview-level bucket (§2.3). */
export interface BucketProperties {
  dataset: string;
  pack: string;
  bucket_start: Timestamp;
  bucket_seconds: number;
  n: number;
  [parameter: string]: ParameterValue | Record<string, number>;
}

export type FilterMode = 'bucket' | 'exact';

// §2.4 annotations -----------------------------------------------------------------------

export type AnnotationSource = 'manual' | 'model';

export interface AnnotationProperties {
  id: string;
  dataset_key: string[];
  orphaned: boolean;
  variant: string | null;
  time_start: Timestamp | null;
  time_end: Timestamp | null;
  note: string;
  tags: string[];
  source: AnnotationSource;
  model: string | null;
  model_version: string | null;
  /** For a model annotation from a per-pack model, the pack it saw; otherwise absent or null. */
  pack?: string | null;
  created: Timestamp;
  modified: Timestamp;
}

/** Body for creating or replacing a manual annotation (Part 4). */
export interface AnnotationInput {
  type: 'Feature';
  geometry: Geometry | null;
  properties: {
    dataset_key: string[];
    time_start: Timestamp | null;
    time_end: Timestamp | null;
    note: string;
    tags: string[];
  };
}

// §2.5 tags, §2.6 models ---------------------------------------------------------------

export interface TagProperties {
  tag: string;
  usage_count: number;
}

export type ModelState = 'active' | 'disabled' | 'superseded';
export type ModelScope = 'pack' | 'multi';

export interface ModelOutput {
  name: string;
  unit: string;
  kind: ParameterKind;
}

export interface ModelRegistryProperties {
  name: string;
  version: string;
  path: string;
  code_hash: string;
  hash_matches: boolean;
  inputs: string[];
  outputs: ModelOutput[];
  annotations: string[];
  seed: number;
  /** pack: run once per sensor pack; multi: sees every pack and aligns them (FR-22). */
  scope: ModelScope;
  state: ModelState;
  registered: Timestamp;
}

// §3 queryables ----------------------------------------------------------------------------

export type ParameterKind = 'continuous' | 'categorical' | 'circular' | 'text';
export type ParameterGroup = 'measured' | 'derived';

export interface QueryableProperty {
  type: 'number' | 'string' | 'integer' | 'boolean';
  title: string;
  /** The values a string queryable may take (e.g. the dataset's pack ids). */
  enum?: string[];
  format?: string;
  'x-uuv-unit'?: string;
  'x-uuv-kind'?: ParameterKind;
  'x-uuv-group'?: ParameterGroup;
  'x-uuv-model'?: string;
  'x-uuv-model-version'?: string;
}

export interface Queryables {
  $schema: string;
  $id: string;
  type: 'object';
  title: string;
  properties: Record<string, QueryableProperty>;
}

// §4 processes and jobs ----------------------------------------------------------------

export type JobStatus = 'accepted' | 'queued' | 'running' | 'successful' | 'failed' | 'dismissed';

export interface JobInfo {
  jobID: string;
  processID: string;
  status: JobStatus;
  progress: number;
  message: string;
  created: Timestamp;
  started: Timestamp | null;
  finished: Timestamp | null;
  /** The dataset the job builds, for build jobs. */
  dataset: string | null;
}

export interface FsEntry {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  size?: number;
}

export interface FsListResult {
  path: string | null;
  parent: string | null;
  entries: FsEntry[];
  /** Configured data folders: where browsing starts, not a limit (FR-01). */
  roots: string[];
  /** The PC's filesystem anchors (drive letters on Windows, `/` elsewhere). */
  drives: string[];
  recent: string[];
}

export interface BoundaryIssue {
  pack: string;
  after_file: string;
  before_file: string;
  kind: 'gap' | 'overlap';
  seconds: number;
  exact_repeats: number;
}

/** A gap or overlap between one file's last time and the next file's first (preview). */
export type PreviewBoundary = Omit<BoundaryIssue, 'exact_repeats'>;

/**
 * A quick look at a trip folder: only the first and last timed line of each file is read.
 * Quarantined rows and exact repeats are found by the import, not here.
 */
export interface TripPreview {
  folder: string;
  packs: {
    id: string;
    files: string[];
    time_start: Timestamp | null;
    time_end: Timestamp | null;
    /** From each file's span at the recorder interval; the import counts the rows. */
    estimated_rows: number;
  }[];
  boundaries: PreviewBoundary[];
  estimated_size_bytes: number;
  free_disk_bytes: number;
  low_disk_warning: boolean;
  existing_dataset: { id: string; status: DatasetStatus } | null;
}

/**
 * The answer for a file set that is already imported (and not deleted): found from the
 * file hashes alone, so nothing about the rows is reported.
 */
export interface ExistingTripPreview {
  folder: string;
  existing_dataset: { id: string; status: DatasetStatus };
}

/** What `trip-preview` returns: the whole preview, or the short answer above. */
export type TripPreviewResult = TripPreview | ExistingTripPreview;

export interface ModelFailure {
  dataset: string;
  model: string;
  message: string;
  time: Timestamp;
}

export interface SystemStatus {
  server_up: boolean;
  running_job: JobInfo | null;
  queued_jobs: JobInfo[];
  recent_model_failures: ModelFailure[];
  free_disk_bytes: number;
  /** Registered scripts and trip folders whose paths no longer exist (FR-15, v0.4). */
  missing_paths: { kind: 'script' | 'trip_folder' | 'climatology'; path: string; owner: string }[];
}

export interface RegistrationCheck {
  check: string;
  ok: boolean;
  reason: string | null;
}

/** Process ids (§4). */
export const ANALYST_PROCESSES = [
  'fs-list',
  'trip-preview',
  'trip-import',
  'dataset-rebuild',
  'build-resolve',
  'dataset-delete',
  'dataset-relabel',
  'cold-start-run',
  'variant-delete',
  'tags-rename',
  'tags-merge',
  'system-status',
] as const;

export const COMMAND_LINE_PROCESSES = [
  'model-register',
  'model-disable',
  'model-enable',
  'model-remove',
  'model-revert',
  'climatology-install',
  'mapping-update',
] as const;

export const ASYNC_PROCESSES = ['trip-import', 'dataset-rebuild', 'cold-start-run'] as const;

export type ProcessId =
  (typeof ANALYST_PROCESSES)[number] | (typeof COMMAND_LINE_PROCESSES)[number];

/** Model descriptor (FR-19), as given to `model-register`. Same fields in Python and JS. */
export interface ModelDescriptor {
  name: string;
  version: string;
  inputs: string[];
  outputs: ModelOutput[];
  annotations: string[];
  seed: number;
  /** Default 'pack' (FR-22, decision record 0007). */
  scope?: ModelScope;
}
