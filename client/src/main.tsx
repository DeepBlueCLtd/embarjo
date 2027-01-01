import { createRoot } from 'react-dom/client';
import './styles.css';
import { setTransport } from './api/api';
import { startSync } from './app/sync';
import { createBackend } from './backend/backend';
import { loadSaved } from './persist/presetsStore';
import { requestPersistence, resetIfRequested } from './persist/db';
import { restoreSession, startSessionSaving, tidyRestoredSession } from './persist/session';
import { App } from './shell/App';
import { installErrorHandlers } from './shell/Notices';
import { setBackend } from './backend/current';

async function main() {
  installErrorHandlers();
  const root = createRoot(document.getElementById('root')!);
  root.render(<div className="loading">Starting…</div>);
  await resetIfRequested(window.location, window.history);
  const backend = await createBackend();
  setBackend(backend);
  setTransport(backend.transport);
  await restoreSession();
  startSessionSaving();
  void requestPersistence();
  await loadSaved();
  await startSync();
  tidyRestoredSession();
  root.render(<App />);
}

void main();
