/**
 * The mock's virtual file system: what `fs-list` browses and imports read (AR-10). It
 * holds the SYNTHETIC demo trips under /data, generated on first use, and any trip added
 * at run time (the stakeholder view's browser-generated trip, D-13).
 */
import type { TripSpec } from '@embarjo/synth';
import { DEMO_TRIPS, generateTrip } from '@embarjo/synth';
import type { FsEntry } from '@embarjo/contracts';
import type { TripFile } from './ingest';

export const ROOT = '/data';

interface Folder {
  /** Absent for a folder added with explicit files. */
  spec?: TripSpec;
  files?: TripFile[];
  removed: Set<string>;
  changed: Set<string>;
}

export class VirtualFs {
  private folders = new Map<string, Folder>();

  constructor(durationSeconds?: number, which?: number[]) {
    DEMO_TRIPS.forEach((spec, i) => {
      if (which && !which.includes(i)) return;
      this.addTrip(durationSeconds ? { ...spec, durationSeconds } : spec);
    });
  }

  addTrip(spec: TripSpec): string {
    const path = `${ROOT}/${spec.folder}`;
    this.folders.set(path, { spec, removed: new Set(), changed: new Set() });
    return path;
  }

  /** A trip folder with the given files, e.g. a specification fixture's trip. */
  addFiles(folder: string, files: TripFile[]): string {
    const path = `${ROOT}/${folder}`;
    this.folders.set(path, { files, removed: new Set(), changed: new Set() });
    return path;
  }

  tripFolders(): string[] {
    return [...this.folders.keys()].sort();
  }

  normalise(path: string): string {
    const p = path.replace(/\\/g, '/').replace(/\/+$/, '');
    return p === '' ? '/' : p;
  }

  spec(path: string): TripSpec | undefined {
    return this.folders.get(this.normalise(path))?.spec;
  }

  isTripFolder(path: string): boolean {
    return this.folders.has(this.normalise(path));
  }

  /** The files of a trip folder, generated once. */
  files(path: string): TripFile[] {
    const f = this.folders.get(this.normalise(path));
    if (!f) return [];
    f.files ??= generateTrip(f.spec!).files.map((x) => ({ name: x.name, text: x.text }));
    return f.files
      .filter((x) => !f.removed.has(x.name))
      .map((x) => (f.changed.has(x.name) ? { name: x.name, text: x.text + '\n' } : x));
  }

  /** Test and demo hooks for FR-07: a source file goes missing or changes. */
  removeFile(path: string, name: string): void {
    this.folders.get(this.normalise(path))?.removed.add(name);
  }
  changeFile(path: string, name: string): void {
    this.folders.get(this.normalise(path))?.changed.add(name);
  }
  restore(path: string): void {
    const f = this.folders.get(this.normalise(path));
    f?.removed.clear();
    f?.changed.clear();
  }

  exists(path: string): boolean {
    const p = this.normalise(path);
    return (
      p === '/' ||
      p === ROOT ||
      this.isTripFolder(p) ||
      this.tripFolders().some((t) => t.startsWith(p + '/'))
    );
  }

  list(path: string): FsEntry[] {
    const p = this.normalise(path);
    if (p === '/') return [{ name: 'data', path: ROOT, kind: 'folder' }];
    if (this.isTripFolder(p)) {
      return this.files(p).map((f) => ({
        name: f.name,
        path: `${p}/${f.name}`,
        kind: 'file',
        size: f.text.length,
      }));
    }
    const children = new Map<string, FsEntry>();
    for (const t of this.tripFolders()) {
      if (!t.startsWith(p + '/')) continue;
      const name = t.slice(p.length + 1).split('/')[0]!;
      children.set(name, { name, path: `${p}/${name}`, kind: 'folder' });
    }
    return [...children.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}
