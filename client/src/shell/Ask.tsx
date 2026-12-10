/**
 * In-app text and confirm dialogs, replacing the browser's prompt() and confirm(), which
 * block the page and cannot be styled or tested reliably.
 */
import { useState } from 'react';
import { create } from 'zustand';
import { Dialog } from './Dialog';

interface Ask {
  kind: 'text' | 'confirm';
  title: string;
  label: string;
  initial: string;
  confirmLabel: string;
  resolve: (value: string | null) => void;
}

const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

function open(a: Omit<Ask, 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => useAsk.setState({ ask: { ...a, resolve } }));
}

/** Ask for a line of text; resolves to null when cancelled or left empty. */
export const askText = (title: string, label: string, initial = '') =>
  open({ kind: 'text', title, label, initial, confirmLabel: 'Save' });

/** Ask a yes/no question; resolves to true only on confirmation. */
export const askConfirm = async (title: string, label: string, confirmLabel = 'OK') =>
  (await open({ kind: 'confirm', title, label, initial: '', confirmLabel })) !== null;

export function AskDialog() {
  const ask = useAsk((s) => s.ask);
  if (!ask) return null;
  return <AskBody key={ask.title + ask.label} ask={ask} />;
}

function AskBody({ ask }: { ask: Ask }) {
  const [value, setValue] = useState(ask.initial);
  const finish = (v: string | null) => {
    useAsk.setState({ ask: null });
    ask.resolve(v);
  };
  const ok = () => finish(ask.kind === 'confirm' ? 'yes' : value.trim() || null);
  return (
    <Dialog title={ask.title} onClose={() => finish(null)} testId="ask-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ok();
        }}
      >
        {ask.kind === 'text' ? (
          <label className="field">
            {ask.label}
            <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
        ) : (
          <p>{ask.label}</p>
        )}
        <div className="row end">
          <button type="button" onClick={() => finish(null)}>
            Cancel
          </button>
          <button type="submit" className="primary" autoFocus={ask.kind === 'confirm'}>
            {ask.confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
