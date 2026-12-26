/**
 * Trip import (FR-01 to FR-03): a folder picker drawn by the app and served by the
 * backend, or a pasted path; a label; the trip preview; confirmation. Duplicates offer
 * "open existing" or "rebuild". The import runs as a background job; completion shows in
 * the footer and never takes the screen (FR-08).
 */
import { useEffect, useRef, useState } from 'react';
import type { FsListResult, TripPreviewResult } from '@embarjo/contracts';
import { execute, fsList, tripPreview } from '../api/api';
import { nudge, refreshCatalogue } from '../app/sync';
import { useStore } from '../state/store';
import { formatBytes, formatTime } from '../util/format';
import { Dialog } from './Dialog';
import { openDataset } from './actions';
import { useUi } from './ui';

/** A folder's own name, whichever way its path's separators lean (Windows or not). */
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * A path as the analyst pasted it (FR-01): Explorer's "Copy as path" wraps it in double
 * quotes, and a paste often brings spaces or a line end with it.
 */
const pastedPath = (text: string) =>
  text
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .trim();

export function ImportDialog() {
  const open = useUi((s) => s.importOpen);
  const [listing, setListing] = useState<FsListResult | null>(null);
  const [path, setPath] = useState('');
  const [label, setLabel] = useState('');
  const [answer, setPreview] = useState<TripPreviewResult | null>(null);
  // A file set that is already imported gets a short answer with no preview of its rows.
  const preview = answer && 'packs' in answer ? answer : null;
  const imported = answer && !('packs' in answer) ? answer : null;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The analyst may type a path before the first listing arrives; never overwrite it.
  const typed = useRef(false);
  // Only the latest listing applies: a slower earlier one must not replace a typed path.
  const latest = useRef(0);

  const browse = async (p?: string) => {
    setError(null);
    const seq = ++latest.current;
    try {
      const l = await fsList(p);
      if (seq !== latest.current) return;
      setListing(l);
      if (l.path) setPath(l.path);
      if (l.entries.some((e) => e.kind === 'file' && /\.csv$/i.test(e.name)))
        await loadPreview(l.path!, seq);
      else setPreview(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const loadPreview = async (folder: string, seq: number) => {
    setBusy(true);
    try {
      const p = await tripPreview(folder);
      if (seq !== latest.current) return;
      setPreview(p);
      if (!label) setLabel(folderName(folder));
    } catch (e) {
      setPreview(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setError(null);
    setLabel('');
    // FR-01: the picker opens on the most recently used folder.
    typed.current = false;
    void fsList().then((l) => {
      if (!typed.current) void browse(l.recent[0] ?? l.roots[0]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  const close = () => useUi.setState({ importOpen: false });
  const start = async (onExisting?: 'open' | 'rebuild') => {
    if (!answer) return;
    setBusy(true);
    try {
      const r = await execute<{ dataset: string }>('trip-import', {
        folder: answer.folder,
        label: label || answer.folder,
        ...(onExisting ? { on_existing: onExisting } : {}),
      });
      if ('result' in r) {
        await refreshCatalogue();
        openDataset(r.result.dataset);
      } else {
        useStore
          .getState()
          .notify(
            'info',
            `Importing “${label}” in the background; the footer will say when it is ready`,
          );
      }
      nudge();
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const iso = (s: string | null) => (s ? formatTime(Date.parse(s) / 1000) : '—');
  return (
    <Dialog title="Import a trip" onClose={close} wide testId="import-dialog">
      <div className="picker">
        <div className="row">
          <input
            className="grow"
            value={path}
            onChange={(e) => {
              typed.current = true;
              latest.current++;
              setPath(e.target.value);
            }}
            placeholder="Paste a folder path, e.g. copied from Explorer"
            aria-label="Folder path"
          />
          <button onClick={() => void browse(pastedPath(path))}>Go</button>
          {listing?.parent && <button onClick={() => void browse(listing.parent!)}>Up</button>}
        </div>
        <div className="row muted">
          Data folders:{' '}
          {listing?.roots.map((r) => (
            <button key={r} className="link" onClick={() => void browse(r)}>
              {r}
            </button>
          ))}
          {listing?.drives.length ? ' · This PC: ' : ''}
          {listing?.drives.map((d) => (
            <button key={d} className="link" onClick={() => void browse(d)}>
              {d}
            </button>
          ))}
          {listing?.recent.length ? ' · Recent: ' : ''}
          {listing?.recent.slice(0, 4).map((r) => (
            <button key={r} className="link" onClick={() => void browse(r)}>
              {folderName(r)}
            </button>
          ))}
        </div>
        <ul className="fs-list" aria-label="Folder contents">
          {listing?.entries.map((e) => (
            <li key={e.path}>
              {e.kind === 'folder' ? (
                <button className="link" onClick={() => void browse(e.path)}>
                  📁 {e.name}
                </button>
              ) : (
                <span className="muted">📄 {e.name}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
      {error && <p className="bad">{error}</p>}
      {busy && <p className="muted">Checking the trip…</p>}
      {imported && (
        <section className="preview" data-testid="trip-preview">
          <h3>Already imported</h3>
          <div className="row">
            <span>This file set is already imported ({imported.existing_dataset.status}).</span>
            <span className="spacer" />
            <button disabled={busy} onClick={() => void start('open')}>
              Open existing
            </button>
            <button disabled={busy} onClick={() => void start('rebuild')}>
              Rebuild
            </button>
          </div>
        </section>
      )}
      {preview && (
        <section className="preview" data-testid="trip-preview">
          <h3>Trip preview</h3>
          <table className="small">
            <thead>
              <tr>
                <th>Sensor pack</th>
                <th>Files (in order)</th>
                <th>From</th>
                <th>To</th>
                <th>Rows (estimated)</th>
              </tr>
            </thead>
            <tbody>
              {preview.packs.map((s) => (
                <tr key={s.id}>
                  <td>{s.id}</td>
                  <td>
                    {s.files.length}: {s.files[0]} … {s.files[s.files.length - 1]}
                  </td>
                  <td>{iso(s.time_start)}</td>
                  <td>{iso(s.time_end)}</td>
                  <td>{s.estimated_rows.toLocaleString('en-GB')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            File boundaries:{' '}
            {preview.boundaries.length === 0
              ? 'continuous'
              : preview.boundaries
                  .map(
                    (b) =>
                      `${b.kind} of ${b.seconds} s between ${b.after_file} and ${b.before_file}`,
                  )
                  .join('; ')}
          </p>
          <p className="muted" data-testid="preview-quick-note">
            A quick look: only the start and end of each file is read. Rows that cannot be used, and
            exact repeats at file boundaries, are counted by the import and listed in its summary.
          </p>
          <p>
            Estimated dataset size {formatBytes(preview.estimated_size_bytes)}; free disk space{' '}
            {formatBytes(preview.free_disk_bytes)}.
            {preview.low_disk_warning && (
              <b className="bad"> Free space after the import would be low.</b>
            )}
          </p>
          <div className="row">
            <label>
              Label{' '}
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                aria-label="Trip label"
              />
            </label>
            <span className="spacer" />
            <button className="primary" disabled={busy || !label} onClick={() => void start()}>
              Import
            </button>
          </div>
        </section>
      )}
    </Dialog>
  );
}
