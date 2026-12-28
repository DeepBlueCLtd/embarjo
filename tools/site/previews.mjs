// D-02, D-03: the list of pull requests' previews on the project site. Each build writes
// the list as data (previews.json at the site root); the front page, which only main's
// build writes, reads it in the reader's browser. So a pull request adds itself to the
// list without rewriting the page.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Whether a site target is a pull request's preview. */
export const isPreview = (target) => /^pr-\d+$/.test(target);

/** Every pull request preview in the site folder, newest pull request first. */
export function listPreviews(site) {
  return readdirSync(site)
    .filter(isPreview)
    .map((target) => {
      const file = join(site, target, 'meta.json');
      const meta = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
      const has = (p) => existsSync(join(site, target, p));
      return {
        target,
        pr: Number(target.slice(3)),
        title: meta.title ?? null,
        sha: meta.sha ?? null,
        updated: meta.updated ?? null,
        app: has('index.html'),
        docs: has('docs/index.html'),
        report: has('report/index.html'),
        verify: has('verify/index.html'),
        bench: has('verify/bench.html'),
        filters: has('verify/filters.html'),
      };
    })
    .sort((a, b) => b.pr - a.pr);
}

/**
 * Runs in the reader's browser, so it must stand alone: the front page carries this
 * function's own text. Fills the page's list of previews from the published data. The
 * data comes from pull request builds, so nothing in it is trusted: an entry that is not
 * a preview is dropped, every value is shown as text, and each link is made here.
 */
export function showPreviews(doc, data, repoUrl) {
  const box = doc.getElementById('previews');
  const list = (data && Array.isArray(data.previews) ? data.previews : []).filter(
    (p) => p && typeof p === 'object' && p.target === `pr-${p.pr}` && /^pr-\d+$/.test(p.target),
  );
  if (!box || !list.length) return;
  const el = (tag, text, cls) => {
    const e = doc.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const link = (href, text) => {
    const a = el('a', text);
    a.setAttribute('href', href);
    return a;
  };
  const pages = [
    ['app', '', 'App preview'],
    ['docs', 'docs/', 'Documentation'],
    ['report', 'report/', 'Release report'],
    ['verify', 'verify/', 'Service in the browser'],
    ['bench', 'verify/bench.html', 'EDR query bench'],
    ['filters', 'verify/filters.html', 'Filter bench'],
  ];
  const cards = box.querySelector('.cards');
  cards.replaceChildren();
  for (const p of list) {
    const card = el('div', '', 'card');
    card.append(el('h3', `PR ${p.pr}`));
    const detail = el('p', '', 'muted');
    const parts = [];
    if (typeof p.title === 'string' && p.title) parts.push(doc.createTextNode(p.title));
    parts.push(link(`${repoUrl}/pull/${p.pr}`, 'pull request'));
    if (typeof p.sha === 'string' && /^[0-9a-f]{7,40}$/.test(p.sha))
      parts.push(el('code', p.sha.slice(0, 7)));
    if (typeof p.updated === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(p.updated))
      parts.push(doc.createTextNode(`updated ${p.updated.slice(0, 16).replace('T', ' ')} UTC`));
    parts.forEach((n, i) => detail.append(...(i ? [' · ', n] : [n])));
    const links = el('p', '', 'links');
    for (const [key, path, text] of pages)
      if (p[key] === true) links.append(link(`${p.target}/${path}`, text));
    card.append(detail, links);
    cards.append(card);
  }
  const n = list.length;
  box.querySelector('summary').textContent =
    `Previews of ${n} individual change${n === 1 ? '' : 's'} (pull requests)`;
  box.hidden = false;
}
