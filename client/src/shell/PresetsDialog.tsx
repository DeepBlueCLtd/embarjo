/** Save the current layout as a preset, and manage saved presets (FR-48). */
import { useState } from 'react';
import { deletePreset, savePresetAs, useSavedPresets } from '../persist/presetsStore';
import { useStore } from '../state/store';
import { Dialog } from './Dialog';
import { PRESETS, applyPreset } from './presets';
import { useUi } from './ui';

export function PresetsDialog() {
  const open = useUi((s) => s.presetsOpen);
  const saved = useSavedPresets((s) => s.presets);
  const [name, setName] = useState('');
  if (!open) return null;
  const close = () => useUi.setState({ presetsOpen: false });
  return (
    <Dialog title="Presets" onClose={close} testId="presets-dialog">
      <div className="row">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name for the current setup"
          aria-label="Preset name"
        />
        <button
          className="primary"
          disabled={!name.trim()}
          onClick={() =>
            void savePresetAs(name.trim()).then((p) => {
              useStore.getState().setSession((s) => ({ ...s, preset: p.name }));
              setName('');
            })
          }
        >
          Save as
        </button>
      </div>
      <h3>Shipped (read-only)</h3>
      <ul>
        {PRESETS.map((p) => (
          <li key={p.id}>
            <button className="link" onClick={() => applyPreset(p)}>
              {p.name}
            </button>{' '}
            <span className="muted">{p.description}</span>
          </li>
        ))}
      </ul>
      <h3>Yours</h3>
      {saved.length === 0 && <p className="muted">None yet.</p>}
      <ul>
        {saved.map((p) => (
          <li key={p.id}>
            <button className="link" onClick={() => applyPreset(p)}>
              {p.name}
            </button>{' '}
            <button onClick={() => void deletePreset(p.id)}>Delete</button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
