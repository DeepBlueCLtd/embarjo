/**
 * A panel that fails while drawing takes only itself down: its frame stays, says what
 * happened and offers another try, and the panels beside it carry on. Stand-in panels
 * are used so the failure is on demand.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelDefinition } from '../panels/registry';
import { PanelFrame } from './PanelFrame';

let broken = true;

function Faulty() {
  if (broken) throw new Error('synthetic drawing fault');
  return <div>Faulty panel drawn</div>;
}

const def = (type: string, component: PanelDefinition['component']): PanelDefinition => ({
  type,
  title: `Stand-in ${type}`,
  description: '',
  component,
  usesContext: false,
  tour: [],
});

const faulty = def('faulty', Faulty);
const steady = def('steady', () => <div>Steady panel drawn</div>);

const panel = (id: string) => document.querySelector<HTMLElement>(`[data-panel-id="${id}"]`)!;

beforeEach(() => {
  broken = true;
  // React reports every error a boundary catches; the report is expected here.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a panel that fails while drawing', () => {
  it('leaves the rest of the screen drawn and says which panel failed [NFR-16]', () => {
    render(
      <>
        <PanelFrame def={faulty} panelId="p1" contextId={null} />
        <PanelFrame def={steady} panelId="p2" contextId={null} />
      </>,
    );
    expect(within(panel('p2')).getByText('Steady panel drawn')).toBeTruthy();
    const alert = within(panel('p1')).getByRole('alert');
    expect(alert.textContent).toContain('Stand-in faulty');
    expect(alert.textContent).toContain('synthetic drawing fault');
    // The frame's own controls are still there.
    expect(within(panel('p1')).getByLabelText('Stand-in faulty help')).toBeTruthy();
  });

  it('draws again on "Try again" once the cause has gone [NFR-16]', () => {
    render(<PanelFrame def={faulty} panelId="p1" contextId={null} />);
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Faulty panel drawn')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the failure again if the retry fails too [NFR-16]', () => {
    render(<PanelFrame def={faulty} panelId="p1" contextId={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('alert').textContent).toContain('synthetic drawing fault');
  });
});
