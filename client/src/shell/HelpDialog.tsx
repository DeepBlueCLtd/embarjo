/** In-app help (D-04, FR-39): the analyst guide, the shortcut cheat sheet and the tours. */
import { PANELS } from '../panels/registry';
import { startTour } from '../tours/tour';
import { APP_TOUR } from './appTour';
import { Dialog } from './Dialog';
import { SHORTCUTS } from './shortcuts';
import { useUi } from './ui';
import GUIDE from '../../../docs/analyst-guide.md?raw';

/** Minimal markdown: headings, paragraphs and lists, enough for the bundled guide. */
function Markdown({ text }: { text: string }) {
  const blocks = text.split(/\n\s*\n/);
  return (
    <div className="guide">
      {blocks.map((b, i) => {
        const t = b.trim();
        if (t.startsWith('### ')) return <h4 key={i}>{t.slice(4)}</h4>;
        if (t.startsWith('## ')) return <h3 key={i}>{t.slice(3)}</h3>;
        if (t.startsWith('# ')) return <h2 key={i}>{t.slice(2)}</h2>;
        if (t.startsWith('- ')) {
          return (
            <ul key={i}>
              {t.split(/\n- /).map((li, j) => (
                <li key={j}>{li.replace(/^- /, '').replace(/\*\*/g, '')}</li>
              ))}
            </ul>
          );
        }
        return <p key={i}>{t.replace(/\*\*/g, '').replace(/`/g, '')}</p>;
      })}
    </div>
  );
}

export function HelpDialog() {
  const open = useUi((s) => s.helpOpen);
  if (!open) return null;
  const close = () => useUi.setState({ helpOpen: false });
  return (
    <Dialog title="Guide and shortcuts" onClose={close} wide testId="help-dialog">
      <div className="help-grid">
        <section>
          <Markdown text={GUIDE} />
        </section>
        <section>
          <h3>Keyboard shortcuts</h3>
          <table className="small" data-testid="cheat-sheet">
            <tbody>
              {SHORTCUTS.map((s) => (
                <tr key={s.keys}>
                  <td>
                    <kbd>{s.keys}</kbd>
                  </td>
                  <td>{s.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Tours</h3>
          <button
            onClick={() => {
              close();
              startTour('app', APP_TOUR);
            }}
          >
            App tour
          </button>
          <p className="muted">
            Each panel has its own short tour behind its ? button:{' '}
            {PANELS.map((p) => p.title).join(', ')}.
          </p>
        </section>
      </div>
    </Dialog>
  );
}
