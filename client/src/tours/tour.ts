/**
 * Guided walkthroughs (FR-40). A tour is a list of steps, each pointing at an element by
 * its data-tour attribute. Tours teach and do not depend on live data.
 */
import { create } from 'zustand';

export interface TourStep {
  /** Value of a data-tour attribute in the panel or app. */
  target: string;
  title: string;
  body: string;
}

export interface ActiveTour {
  id: string;
  steps: TourStep[];
  index: number;
  /** Restrict targets to inside this element (a panel), if set. */
  scope: HTMLElement | null;
}

export const useTour = create<{ active: ActiveTour | null }>(() => ({ active: null }));

export function startTour(id: string, steps: TourStep[], scope: HTMLElement | null = null): void {
  useTour.setState({ active: { id, steps, index: 0, scope } });
}

export function stepTour(delta: number): void {
  const a = useTour.getState().active;
  if (!a) return;
  const index = a.index + delta;
  if (index < 0) return;
  if (index >= a.steps.length) {
    endTour();
    return;
  }
  useTour.setState({ active: { ...a, index } });
}

export function endTour(): void {
  const a = useTour.getState().active;
  if (a) {
    try {
      const done = JSON.parse(localStorage.getItem('embarjo-tours') ?? '[]') as string[];
      localStorage.setItem('embarjo-tours', JSON.stringify([...new Set([...done, a.id])]));
    } catch {
      /* storage unavailable */
    }
  }
  useTour.setState({ active: null });
}

export function tourDone(id: string): boolean {
  try {
    return (JSON.parse(localStorage.getItem('embarjo-tours') ?? '[]') as string[]).includes(id);
  } catch {
    return true;
  }
}

export function tourTarget(step: TourStep, scope: HTMLElement | null): HTMLElement | null {
  return (scope ?? document).querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
}
