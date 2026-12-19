/** Entry point of the verification page (decision record 0008). */
// First, so that it hears a view change before the data layer does.
import './viewProbe';
import { createRoot } from 'react-dom/client';
import { ensureIsolated } from '../isolation';
import { start } from './run';
import { Tour } from './Tour';
import './tour.css';

async function main(): Promise<void> {
  const root = document.getElementById('root')!;
  if (!(await ensureIsolated((text) => (root.textContent = text)))) return;
  const params = new URLSearchParams(location.search);
  // The tour is drawn at once and can be read while Python loads.
  createRoot(root).render(<Tour />);
  start({
    // The site keeps one copy of Pyodide for every preview (VITE_PYODIDE_URL).
    pyodide: (import.meta.env.VITE_PYODIDE_URL as string | undefined) ?? 'pyodide/',
    // Short, so that the hung model of process 3 is shown in seconds (120 on the PC).
    hangSeconds: Number(params.get('hang') ?? 10),
  }).catch(() => undefined);
}

void main();
