// @vitest-environment jsdom
// D-07: every Mermaid diagram in the repository's markdown parses, so none renders as
// "Syntax error" on the project site.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import mermaid from 'mermaid';

// Vitest runs from the repository root (jsdom does not give a file URL here).
const root = process.cwd();
const files = execFileSync('git', ['ls-files', '*.md'], { cwd: root })
  .toString()
  .split('\n')
  .filter(Boolean);
const diagrams = files.flatMap((f) =>
  [...readFileSync(join(root, f), 'utf8').matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m, i) => ({
    file: f,
    n: i + 1,
    text: m[1],
  })),
);

describe('Mermaid diagrams parse [D-07]', () => {
  test('there are diagrams to check [D-07]', () => expect(diagrams.length).toBeGreaterThan(0));
  for (const d of diagrams)
    test(`${d.file} diagram ${d.n} [D-07]`, async () => {
      await expect(mermaid.parse(d.text)).resolves.toBeTruthy();
    });
});
