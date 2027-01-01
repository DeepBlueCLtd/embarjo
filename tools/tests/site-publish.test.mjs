// @vitest-environment jsdom
// D-02: a pull request's site build changes only its own preview folder and the list of
// previews. The front page, which stakeholders and reviewers read, is written by main's
// build alone, so wording in an unmerged pull request never reaches it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { violations } from '../site/check-publish.mjs';
import { showPreviews } from '../site/previews.mjs';

// Vitest runs from the repository root.
const root = process.cwd();
const dirs = [];
const newSite = () => {
  const d = mkdtempSync(join(tmpdir(), 'embarjo-site-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const build = (site, target, env = {}) =>
  execFileSync(
    'node',
    [
      'tools/site/build-site.mjs',
      '--site',
      site,
      '--target',
      target,
      '--reports',
      join(site, 'no-reports'),
    ],
    { cwd: root, env: { ...process.env, ...env }, stdio: 'pipe' },
  );
const read = (site, file) => readFileSync(join(site, file), 'utf8');

describe('a pull request build leaves the front page alone [D-02]', () => {
  test('the front page main published is byte-for-byte unchanged [D-02]', () => {
    const site = newSite();
    const published = '<!doctype html><title>as main published it</title>';
    writeFileSync(join(site, 'index.html'), published);
    build(site, 'pr-7', { PR_TITLE: 'Unmerged wording' });
    expect(read(site, 'index.html')).toBe(published);
  });

  test('it writes no front page even when main has published none [D-02]', () => {
    const site = newSite();
    build(site, 'pr-7');
    expect(existsSync(join(site, 'index.html'))).toBe(false);
    expect(existsSync(join(site, 'pr-7/docs/index.html'))).toBe(true);
  });

  test('it changes nothing in another target’s folder [D-02]', () => {
    const site = newSite();
    build(site, 'main');
    const before = read(site, 'main/meta.json') + read(site, 'main/docs/welcome.html');
    build(site, 'pr-7');
    expect(read(site, 'main/meta.json') + read(site, 'main/docs/welcome.html')).toBe(before);
  });
});

describe('main’s build writes the front page [D-02]', () => {
  test('with the welcome, leading into main [D-02]', () => {
    const site = newSite();
    build(site, 'pr-7');
    build(site, 'main');
    const html = read(site, 'index.html');
    expect(html).toContain('An offline desktop tool');
    expect(html).toContain('href="main/');
    // No pull request's name, title or commit is part of the page itself.
    expect(html).not.toMatch(/pr-\d+\//);
  });
});

describe('the slide deck [D-02]', () => {
  test('its page has one slide for each part between rules, and the welcome leads to it [D-02]', () => {
    const site = newSite();
    build(site, 'main');
    const parts = read(root, 'docs/presentation.md').split(/^---$/m).length;
    expect(parts).toBeGreaterThan(5);
    const deck = read(site, 'main/docs/presentation.html');
    expect(deck.match(/<section class="slide"/g)).toHaveLength(parts);
    expect(deck).not.toContain('<hr');
    // Pictures and links resolve beside the other documents.
    expect(deck).toContain('src="images/app-front-survey.png"');
    expect(deck).toContain('href="srd.html"');
    expect(read(site, 'index.html')).toContain('href="main/docs/presentation.html"');
    // Other documents are not cut into slides.
    expect(read(site, 'main/docs/welcome.html')).not.toContain('class="slide"');
  });
});

describe('the list of previews [D-02, D-03]', () => {
  test('every build lists each pull request’s preview, newest first [D-02, D-03]', () => {
    const site = newSite();
    build(site, 'pr-7', { PR_TITLE: 'Seven' });
    build(site, 'main');
    build(site, 'pr-12', { PR_TITLE: 'Twelve' });
    const { previews } = JSON.parse(read(site, 'previews.json'));
    expect(previews.map((p) => p.target)).toEqual(['pr-12', 'pr-7']);
    expect(previews[0]).toMatchObject({
      pr: 12,
      title: 'Twelve',
      docs: true,
      report: true,
      app: false,
    });
    expect(previews[0].sha).toMatch(/^[0-9a-f]{40}$/);
  });

  const page = () => {
    const doc = document.implementation.createHTMLDocument('');
    doc.body.innerHTML =
      '<details id="previews" hidden><summary></summary><div class="cards"></div></details>';
    return doc;
  };
  const entry = (over = {}) => ({
    target: 'pr-12',
    pr: 12,
    title: 'Twelve',
    sha: 'a'.repeat(40),
    updated: '2026-01-02T03:04:05.000Z',
    app: true,
    docs: true,
    report: false,
    ...over,
  });

  test('the front page shows them as cards with links into each preview [D-02, D-03]', () => {
    const doc = page();
    showPreviews(doc, { previews: [entry()] }, 'https://example.test/repo');
    const box = doc.getElementById('previews');
    expect(box.hidden).toBe(false);
    expect(box.querySelector('summary').textContent).toContain('1 individual change');
    expect(box.querySelector('h3').textContent).toBe('PR 12');
    const links = [...box.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['https://example.test/repo/pull/12', 'pr-12/', 'pr-12/docs/']);
  });

  test('a title is shown as text, never as markup [D-02]', () => {
    const doc = page();
    showPreviews(
      doc,
      { previews: [entry({ title: '<img src=x onerror=alert(1)><b>bold</b>' })] },
      'https://example.test/repo',
    );
    expect(doc.querySelector('img, b')).toBeNull();
    expect(doc.getElementById('previews').textContent).toContain('<b>bold</b>');
  });

  test('an entry that is not a pull request preview is ignored [D-02]', () => {
    const doc = page();
    const bad = [
      entry({ target: '../main', pr: 3 }),
      entry({ target: 'javascript:alert(1)' }),
      null,
      'x',
    ];
    showPreviews(doc, { previews: bad }, 'https://example.test/repo');
    expect(doc.getElementById('previews').hidden).toBe(true);
    expect(doc.querySelectorAll('a')).toHaveLength(0);
  });
});

describe('the publish check refuses a pull request change outside its preview [D-02]', () => {
  const change = (status, path) => ({ status, path });

  test('its own folder and the list of previews are allowed [D-02]', () => {
    const changes = [
      change('M', 'pr-7/index.html'),
      change('D', 'pr-7/old.js'),
      change('A', 'pr-7/docs/x.html'),
      change('M', 'previews.json'),
    ];
    expect(violations('pr-7', changes)).toEqual([]);
  });

  test('the front page, main and other previews are refused [D-02]', () => {
    const changes = [
      change('M', 'index.html'),
      change('A', 'index.html'),
      change('M', 'main/meta.json'),
      change('D', 'pr-70/index.html'),
      change('A', 'extra.html'),
    ];
    expect(violations('pr-7', changes).map((v) => v.path)).toEqual([
      'index.html',
      'index.html',
      'main/meta.json',
      'pr-70/index.html',
      'extra.html',
    ]);
  });

  test('shared libraries may be added but not changed or removed [D-02]', () => {
    expect(
      violations('pr-7', [
        change('A', 'vendor/mermaid-9.min.js'),
        change('A', 'pyodide/0.1/pyodide.js'),
        change('A', '.nojekyll'),
      ]),
    ).toEqual([]);
    expect(
      violations('pr-7', [
        change('M', 'vendor/mermaid-9.min.js'),
        change('D', 'pyodide/0.1/pyodide.js'),
      ]),
    ).toHaveLength(2);
  });

  test('main may change anything [D-02]', () => {
    expect(violations('main', [change('M', 'index.html'), change('D', 'pr-7/index.html')])).toEqual(
      [],
    );
  });

  test('it reads the staged changes of a site folder [D-02]', () => {
    const site = newSite();
    const git = (...a) => execFileSync('git', a, { cwd: site, stdio: 'pipe' });
    git('init', '-q');
    mkdirSync(join(site, 'pr-7'));
    writeFileSync(join(site, 'index.html'), 'main');
    writeFileSync(join(site, 'pr-7/index.html'), 'one');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'first');
    writeFileSync(join(site, 'pr-7/index.html'), 'two');
    git('add', '-A');
    const run = () =>
      execFileSync('node', ['tools/site/check-publish.mjs', '--site', site, '--target', 'pr-7'], {
        cwd: root,
        stdio: 'pipe',
      });
    expect(() => run()).not.toThrow();
    writeFileSync(join(site, 'index.html'), 'unmerged wording');
    git('add', '-A');
    expect(() => run()).toThrow(/index\.html/);
  });
});
