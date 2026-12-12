/** Entry point of walkthrough.html: the same backend choice and transport as the app. */
import { createRoot } from 'react-dom/client';
import './walkthrough.css';
import { setTransport } from '../api/api';
import { createBackend } from '../backend/backend';
import { Walkthrough } from './Walkthrough';

async function main() {
  const root = createRoot(document.getElementById('root')!);
  root.render(<div className="wt-loading">Starting…</div>);
  const backend = await createBackend();
  setTransport(backend.transport);
  root.render(<Walkthrough backend={backend} />);
}

void main();
