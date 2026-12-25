/**
 * The mock's job layer (FR-09, FR-10, contract §4): one build at a time, a queue, cancel,
 * pending keep/discard, and recovery after a reload. Builds commit only at the end, so a
 * cancelled or failed build leaves the previous version intact.
 */
import type { BuildKind, JobStatus } from '@embarjo/contracts';
import { fromIso, toIso } from '@embarjo/contracts';
import type { BuildOutput, StepFn } from './build';
import { BuildFailed, Cancelled, buildDataset, buildVariant } from './build';
import type { AnnotationRecord, DatasetRecord, JobRecord, MockCore } from './core';
import { nowIso } from './core';
import type { RunResult } from './models';

export const BUILD_PROCESSES: Record<string, BuildKind> = {
  'trip-import': 'import',
  'dataset-rebuild': 'rebuild',
  'cold-start-run': 'cold-start',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class JobEngine {
  private running: Promise<void> | null = null;

  constructor(private core: MockCore) {}

  /** After a reload: a job that was running was interrupted (crash recovery). */
  async recover(): Promise<void> {
    for (const job of this.core.state.jobs) {
      if (job.status === 'running' || job.status === 'accepted') {
        job.status = 'failed';
        job.message = 'interrupted by a restart; the previous dataset version is unchanged';
        job.finished = nowIso();
        const d = job.dataset ? this.core.state.datasets[job.dataset] : undefined;
        if (d && d.status === 'building') d.status = 'failed';
      }
    }
    await this.core.save();
    this.pump();
  }

  get(id: string): JobRecord | undefined {
    return this.core.state.jobs.find((j) => j.jobID === id);
  }

  active(): JobRecord[] {
    return this.core.state.jobs.filter(
      (j) => j.status === 'running' || j.status === 'queued' || j.status === 'accepted',
    );
  }

  runningJob(): JobRecord | undefined {
    return this.core.state.jobs.find((j) => j.status === 'running');
  }

  jobFor(dataset: string): JobRecord | undefined {
    return this.active().find((j) => j.dataset === dataset);
  }

  async submit(
    processID: string,
    dataset: string,
    inputs: Record<string, unknown>,
  ): Promise<JobRecord> {
    const busy = this.active().length > 0 || this.core.state.datasets[dataset]?.pending_resolution;
    const job: JobRecord = {
      jobID: this.core.nextId('job'),
      processID,
      status: busy ? 'queued' : 'accepted',
      progress: 0,
      message: busy ? 'queued behind the running build' : 'accepted',
      created: nowIso(),
      started: null,
      finished: null,
      dataset,
      inputs,
    };
    this.core.state.jobs.push(job);
    this.core.state.jobs = this.core.state.jobs.slice(-200);
    await this.core.save();
    this.core.emit({ type: 'job', job });
    queueMicrotask(() => this.pump());
    return job;
  }

  async cancel(id: string): Promise<JobRecord | undefined> {
    const job = this.get(id);
    if (!job) return undefined;
    if (job.status === 'queued' || job.status === 'accepted') {
      await this.finish(job, 'dismissed', 'cancelled before it started');
      this.cleanupCancelledFirstImport(job);
      await this.core.save();
    } else if (job.status === 'running') {
      job.cancelRequested = true;
    }
    return job;
  }

  /** Start the next queued job if none is running. */
  pump(): void {
    if (this.running) return;
    const next = this.core.state.jobs.find(
      (j) =>
        (j.status === 'queued' || j.status === 'accepted') &&
        !this.core.state.datasets[j.dataset ?? '']?.pending_resolution,
    );
    if (!next) return;
    this.running = this.run(next).finally(() => {
      this.running = null;
      this.pump();
    });
  }

  /** Resolves when no job is running or queued (tests and the stakeholder view). */
  async idle(): Promise<void> {
    while (
      this.running ||
      this.active().some((j) => !this.core.state.datasets[j.dataset ?? '']?.pending_resolution)
    ) {
      await (this.running ?? sleep(5));
    }
  }

  private async finish(job: JobRecord, status: JobStatus, message: string): Promise<void> {
    job.status = status;
    job.message = message;
    job.finished = nowIso();
    if (status === 'successful') job.progress = 100;
    this.core.emit({ type: 'job', job });
  }

  private cleanupCancelledFirstImport(job: JobRecord): void {
    const d = job.dataset ? this.core.state.datasets[job.dataset] : undefined;
    if (d && d.status === 'building' && d.built_with === '') delete this.core.state.datasets[d.id];
  }

  private async run(job: JobRecord): Promise<void> {
    const core = this.core;
    job.status = 'running';
    job.started = nowIso();
    job.message = 'starting';
    core.emit({ type: 'job', job });
    await core.save();
    let lastStage = '';
    const step: StepFn = async (progress, message, stage) => {
      if (job.cancelRequested) throw new Cancelled();
      job.progress = progress;
      job.message = message;
      core.emit({ type: 'progress', job, stage });
      if (stage !== lastStage) {
        lastStage = stage;
        core.emit({ type: 'stage', job, stage });
        if (core.stageHook) await core.stageHook(stage, job);
      }
      await sleep(core.opts.stepDelayMs ?? 0);
      if (job.cancelRequested) throw new Cancelled();
    };
    const fingerprint = core.buildFingerprint();
    const dataset = core.state.datasets[job.dataset!];
    try {
      if (!dataset) throw new BuildFailed(`dataset ${job.dataset} no longer exists`);
      if (job.processID === 'cold-start-run') {
        await this.runColdStart(job, dataset, step);
      } else {
        if (dataset.built_with !== '') this.checkSources(dataset);
        const out = await buildDataset(core, dataset.source_folder, step, job);
        await this.commit(job, dataset, out, fingerprint);
      }
    } catch (e) {
      if (e instanceof Cancelled) {
        await this.finish(job, 'dismissed', 'cancelled; the previous dataset version is unchanged');
        this.cleanupCancelledFirstImport(job);
      } else {
        const msg = e instanceof Error ? e.message : String(e);
        await this.finish(job, 'failed', msg);
        if (dataset && dataset.built_with === '') dataset.status = 'failed';
      }
    }
    await core.save();
  }

  /** FR-07: rebuilds read the source files, which must be present and unchanged. */
  private checkSources(d: DatasetRecord): void {
    const present = new Map(this.core.vfs.files(d.source_folder).map((f) => [f.name, f]));
    const missing = d.files
      .flatMap((s) => s.files)
      .filter((f) => !present.has(f.name))
      .map((f) => f.name);
    if (missing.length) {
      d.sources_present = false;
      throw new BuildFailed(
        `rebuild refused: source files missing or changed: ${missing.join(', ')}`,
      );
    }
  }

  private async commit(
    job: JobRecord,
    d: DatasetRecord,
    out: BuildOutput,
    fingerprint: string,
  ): Promise<void> {
    const core = this.core;
    const ids = new Set(out.record.files!.flatMap((s) => s.files.map((f) => f.hash)));
    const changed = d.files
      .flatMap((s) => s.files)
      .filter((f) => !ids.has(f.hash))
      .map((f) => f.name);
    if (changed.length) {
      d.sources_present = false;
      throw new BuildFailed(
        `rebuild refused: source files missing or changed: ${changed.join(', ')}`,
      );
    }
    const failures = out.run.outcomes.filter((o) => o.outcome !== 'ok');
    for (const f of out.run.outcomes.filter((o) => o.outcome === 'failed')) {
      core.state.failures.unshift({
        dataset: d.id,
        model: f.name,
        message: f.message ?? '',
        time: nowIso(),
      });
    }
    core.state.failures = core.state.failures.slice(0, 50);
    if (failures.length === 0) {
      await this.install(d, out, fingerprint, 'ready');
      await this.finish(job, 'successful', 'dataset ready');
      return;
    }
    // FR-10: hold the partial build until the analyst keeps or discards it.
    await core.putData(`pending:${d.id}`, out.data);
    await core.opts.store.set(`pendingrec:${d.id}`, {
      record: out.record,
      run: out.run,
      fingerprint,
    });
    d.pending_resolution = true;
    const names = failures.map((f) => `${f.name} (${f.outcome})`).join(', ');
    await this.finish(
      job,
      'successful',
      `build finished with model failures: ${names}; keep or discard`,
    );
  }

  async install(
    d: DatasetRecord,
    out: BuildOutput,
    fingerprint: string,
    status: 'ready' | 'partial',
  ): Promise<void> {
    const core = this.core;
    await core.putData(`data:${d.id}`, out.data);
    Object.assign(d, out.record);
    d.status = status;
    d.pending_resolution = false;
    d.sources_present = true;
    d.built_with = fingerprint;
    // Variants are removed when their dataset is rebuilt (FR-28).
    for (const v of d.variants) await core.dropData(`variant:${d.id}:${v.id}`);
    d.variants = [];
    replaceModelAnnotations(core, d, out.run, null);
  }

  /** build-resolve (FR-10). */
  async resolve(d: DatasetRecord, choice: 'keep' | 'discard'): Promise<void> {
    const core = this.core;
    const pending = await core.opts.store.get<{
      record: BuildOutput['record'];
      run: RunResult;
      fingerprint: string;
    }>(`pendingrec:${d.id}`);
    const data = await core.opts.store.get<BuildOutput['data']>(`pending:${d.id}`);
    if (choice === 'keep' && pending && data) {
      await this.install(
        d,
        { data, record: pending.record, run: pending.run },
        pending.fingerprint,
        'partial',
      );
    } else if (choice === 'discard' && d.built_with === '') {
      delete core.state.datasets[d.id];
    }
    d.pending_resolution = false;
    await core.dropData(`pending:${d.id}`);
    await core.opts.store.delete(`pendingrec:${d.id}`);
    await core.save();
    this.pump();
  }

  private async runColdStart(job: JobRecord, d: DatasetRecord, step: StepFn): Promise<void> {
    const core = this.core;
    const base = await core.data(d.id);
    if (!base) throw new BuildFailed('the dataset has no built version to start from');
    const inputs = job.inputs as { start_time: string; window: [string, string]; label: string };
    const start = fromIso(inputs.start_time);
    const end = fromIso(inputs.window[1]);
    const { data, run } = await buildVariant(core, base, start, end, d.parameters, step);
    const id = core.nextId('var');
    await core.putData(`variant:${d.id}:${id}`, data);
    d.variants.push({
      id,
      label: inputs.label,
      start_time: toIso(start),
      window: [toIso(start), toIso(end)],
      created: nowIso(),
    });
    replaceModelAnnotations(core, d, run, id);
    (job.inputs as Record<string, unknown>).variant = id;
    const failed = run.outcomes.filter((o) => o.outcome !== 'ok').map((o) => o.name);
    await this.finish(
      job,
      'successful',
      failed.length
        ? `variant ${id} created; models not run: ${failed.join(', ')}`
        : `variant ${id} created`,
    );
  }
}

/** Model annotations are regenerated on rebuild (FR-47). */
function replaceModelAnnotations(
  core: MockCore,
  d: DatasetRecord,
  run: RunResult,
  variant: string | null,
): void {
  const key = d.files.flatMap((s) => s.files.map((f) => f.hash)).sort();
  for (const [id, a] of Object.entries(core.state.annotations)) {
    if (a.source === 'model' && a.variant === variant && sameKey(a.dataset_key, key))
      delete core.state.annotations[id];
  }
  const now = nowIso();
  for (const a of run.annotations) {
    const id = core.nextId('ann');
    const rec: AnnotationRecord = {
      id,
      dataset_key: key,
      variant,
      time_start: toIso(a.time_start),
      time_end: toIso(a.time_end),
      geometry: a.geometry,
      note: a.note,
      tags: [],
      source: 'model',
      model: a.model,
      model_version: a.model_version,
      // The pack a per-pack model saw; null for a multi-pack model (FR-47).
      pack: a.pack,
      created: now,
      modified: now,
    };
    core.state.annotations[id] = rec;
  }
}

function sameKey(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
