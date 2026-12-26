/**
 * Choosing a trip (FR-01) in the import dialog, with a stand-in transport playing a
 * Windows PC's answers: which folder the picker opens on, a path pasted from Explorer,
 * the label it suggests and what the import is sent. All names are SYNTHETIC.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FsListResult, TripPreview } from '@embarjo/contracts';
import { setTransport } from '../api/api';
import { ImportDialog } from './ImportDialog';
import { useUi } from './ui';

const ROOT = 'D:\\trips';
const A = 'D:\\trips\\synthetic-a';
const B = 'E:\\field copies\\synthetic-b';

let recent: string[] = [];
let sent: { process: string; inputs: Record<string, unknown> }[] = [];

const listing = (path: string | null): FsListResult => ({
  path,
  parent: path && path !== ROOT ? path.slice(0, path.lastIndexOf('\\')) : null,
  entries:
    path === A || path === B
      ? [{ name: 'PACK1_0001.csv', path: `${path}\\PACK1_0001.csv`, kind: 'file', size: 100 }]
      : [{ name: 'synthetic-a', path: A, kind: 'folder' }],
  roots: [ROOT],
  drives: ['C:\\', 'D:\\', 'E:\\'],
  recent,
});

const preview = (folder: string): TripPreview => ({
  folder,
  packs: [
    {
      id: 'pack1',
      files: ['PACK1_0001.csv'],
      time_start: '2026-03-02T06:00:00Z',
      time_end: '2026-03-02T07:00:00Z',
      estimated_rows: 3601,
    },
  ],
  boundaries: [],
  estimated_size_bytes: 1000,
  free_disk_bytes: 10_000_000,
  low_disk_warning: false,
  existing_dataset: null,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const listed = () => sent.filter((s) => s.process === 'fs-list').map((s) => s.inputs.path);
const pathBox = () => screen.getByLabelText<HTMLInputElement>('Folder path');

async function open(): Promise<void> {
  useUi.setState({ importOpen: true });
  render(<ImportDialog />);
  await screen.findByRole('list', { name: 'Folder contents' });
}

beforeEach(() => {
  recent = [];
  sent = [];
  setTransport(async (req) => {
    const process = new URL(req.url).pathname.split('/')[2]!;
    const { inputs } = (await req.json()) as { inputs: Record<string, unknown> };
    sent.push({ process, inputs });
    if (process === 'fs-list') {
      const path = (inputs.path as string | undefined) ?? null;
      if (path && ![ROOT, A, B].includes(path))
        return json({ code: 'NotFound', description: `${path} does not exist` }, 404);
      return json(listing(path));
    }
    if (process === 'trip-preview') return json(preview(inputs.folder as string));
    return json({ dataset: 'ds-new' });
  });
});

afterEach(() => {
  cleanup();
  useUi.setState({ importOpen: false });
});

describe('choosing a trip [FR-01]', () => {
  it('opens the picker on the most recently used folder [FR-01]', async () => {
    recent = [B, A];
    await open();
    await waitFor(() => expect(pathBox().value).toBe(B));
    expect(listed()).toEqual([undefined, B]);
    // The folder holds trip files, so its preview is asked for without another action.
    expect(await screen.findByTestId('trip-preview')).toBeTruthy();
    expect(sent.at(-1)).toEqual({ process: 'trip-preview', inputs: { folder: B } });
  });

  it('opens on the first configured data folder when no folder has been used yet [FR-01]', async () => {
    await open();
    await waitFor(() => expect(pathBox().value).toBe(ROOT));
    expect(listed()).toEqual([undefined, ROOT]);
    expect(screen.queryByTestId('trip-preview')).toBeNull();
  });

  it('reads a path pasted from Windows Explorer, with the quotes "Copy as path" puts round it [FR-01]', async () => {
    await open();
    await waitFor(() => expect(pathBox().value).toBe(ROOT));
    fireEvent.change(pathBox(), { target: { value: `  "${B}"  ` } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByTestId('trip-preview')).toBeTruthy();
    expect(listed().at(-1)).toBe(B);
    expect(pathBox().value).toBe(B);
    expect(screen.queryByText(/does not exist/)).toBeNull();
  });

  it('says so when the pasted path is not a folder, and keeps what was typed [FR-01]', async () => {
    await open();
    await waitFor(() => expect(pathBox().value).toBe(ROOT));
    fireEvent.change(pathBox(), { target: { value: 'D:\\trips\\no-such' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByText('D:\\trips\\no-such does not exist')).toBeTruthy();
    expect(pathBox().value).toBe('D:\\trips\\no-such');
  });

  it('suggests the folder name as the label, and sends the label the analyst gives [FR-01]', async () => {
    recent = [B, A];
    await open();
    const label = await screen.findByLabelText<HTMLInputElement>('Trip label');
    expect(label.value).toBe('synthetic-b');
    // The recent folders are offered by name, the latest first.
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names.indexOf('synthetic-b')).toBeGreaterThan(-1);
    expect(names.indexOf('synthetic-a')).toBeGreaterThan(names.indexOf('synthetic-b'));

    fireEvent.change(label, { target: { value: 'Synthetic spring trip' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(sent.at(-1)?.process).not.toBe('trip-preview'));
    expect(sent.find((s) => s.process === 'trip-import')).toEqual({
      process: 'trip-import',
      inputs: { folder: B, label: 'Synthetic spring trip' },
    });
  });

  it('offers no upload: the dialog has no file field [FR-01]', async () => {
    await open();
    const dialog = screen.getByTestId('import-dialog');
    expect(dialog.querySelector('input[type="file"]')).toBeNull();
    expect(dialog.textContent).not.toMatch(/upload|drag|drop/i);
  });
});
