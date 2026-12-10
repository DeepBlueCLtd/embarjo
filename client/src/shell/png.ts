/**
 * FR-55: each panel saves as PNG with the status footer burned in. Panels register a
 * function that draws their content to a canvas; the frame adds the footer text.
 */
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { footerText } from './StatusFooter';

type Drawer = () => HTMLCanvasElement | null;
const drawers = new Map<string, Drawer>();

export function usePanelExport(panelId: string, draw: Drawer): void {
  useEffect(() => {
    drawers.set(panelId, draw);
    return () => void drawers.delete(panelId);
  }, [panelId, draw]);
}

export function composePng(
  content: HTMLCanvasElement,
  footer: string,
  theme: 'dark' | 'light',
): HTMLCanvasElement {
  const footerHeight = 28;
  const out = document.createElement('canvas');
  out.width = content.width;
  out.height = content.height + footerHeight;
  const g = out.getContext('2d')!;
  g.fillStyle = theme === 'dark' ? '#14171c' : '#ffffff';
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(content, 0, 0);
  g.fillStyle = theme === 'dark' ? '#262b33' : '#e8ebf0';
  g.fillRect(0, content.height, out.width, footerHeight);
  g.fillStyle = theme === 'dark' ? '#e6e9ee' : '#1b1f24';
  g.font = '12px system-ui, sans-serif';
  g.fillText(footer, 8, content.height + 18, out.width - 16);
  return out;
}

export async function exportPanelPng(panelId: string, title: string): Promise<void> {
  const draw = drawers.get(panelId);
  const content = draw?.();
  const { notify, prefs } = useStore.getState();
  if (!content) {
    notify('error', `${title}: nothing to export yet`);
    return;
  }
  const canvas = composePng(content, footerText(), prefs.theme);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${title.toLowerCase().replace(/\W+/g, '-')}-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}Z.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Render text rows to a canvas (for panels that are HTML, such as the data table). */
export function textCanvas(lines: string[], width = 900): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = Math.max(40, lines.length * 18 + 16);
  const g = c.getContext('2d')!;
  g.fillStyle = useStore.getState().prefs.theme === 'dark' ? '#14171c' : '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = useStore.getState().prefs.theme === 'dark' ? '#e6e9ee' : '#1b1f24';
  g.font = '12px ui-monospace, monospace';
  lines.forEach((l, i) => g.fillText(l, 8, 20 + i * 18, width - 16));
  return c;
}
