/**
 * Browser data safeguards (FR-15, FR-49): "export all" into a file for the user data
 * folder, and import it back; restore a copied state (FR-54); reset the demo (D-12).
 */
import { useState } from 'react';
import { getBackend } from '../backend/current';
import { loadSaved } from '../persist/presetsStore';
import { exportAll, importAll } from '../persist/db';
import { restoreState } from '../persist/copyState';
import { useStore } from '../state/store';
import { download } from './actions';
import { Dialog } from './Dialog';
import { useUi } from './ui';

export function DataDialog() {
  const open = useUi((s) => s.dataOpen);
  const [state, setState] = useState('');
  if (!open) return null;
  const close = () => useUi.setState({ dataOpen: false });
  const notify = useStore.getState().notify;
  const mock = getBackend()?.mock;
  return (
    <Dialog title="Browser data" onClose={close} testId="data-dialog">
      <h3>Export all</h3>
      <p>
        Before backing up the user data folder, export everything this browser holds (presets,
        layouts, saved queries, data-of-interest records, preferences and tour progress) into that
        folder.
      </p>
      <button
        className="primary"
        onClick={() =>
          void exportAll().then((b) => {
            download(
              `embarjo-browser-data-${b.exported.slice(0, 10)}.json`,
              JSON.stringify(b, null, 2),
              'application/json',
            );
            notify('info', 'Browser data exported');
          })
        }
      >
        Export all
      </button>
      <h3>Import</h3>
      <input
        type="file"
        accept="application/json"
        aria-label="Import browser data"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          void f
            .text()
            .then((t) => importAll(JSON.parse(t)))
            .then(loadSaved)
            .then(() => notify('info', 'Browser data imported'))
            .catch((err: Error) => notify('error', `Import failed: ${err.message}`));
        }}
      />
      <h3>Restore a copied state</h3>
      <textarea
        value={state}
        onChange={(e) => setState(e.target.value)}
        rows={3}
        placeholder="Paste a state string from Help › Copy state"
        aria-label="State string"
      />
      <button
        onClick={() => {
          try {
            restoreState(state);
            close();
          } catch (err) {
            notify('error', (err as Error).message);
          }
        }}
      >
        Restore
      </button>
      {mock && (
        <>
          <h3>Demo</h3>
          <p className="muted">
            Clear everything this preview holds and start the demo again from its synthetic trips.
          </p>
          <button
            onClick={() =>
              void mock.reset().then(() => {
                localStorage.clear();
                indexedDB.deleteDatabase('embarjo-client');
                location.reload();
              })
            }
            data-testid="reset-demo"
          >
            Reset demo
          </button>
        </>
      )}
    </Dialog>
  );
}
