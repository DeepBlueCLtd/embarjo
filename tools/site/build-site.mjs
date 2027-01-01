#!/usr/bin/env node
// D-02, VV-12, VV-13: the project site. For one target (main, pr-<n> or local) it renders
// the repository's markdown as web pages and the release report with its evidence, and
// rewrites the list of previews. The app preview itself is copied in by the workflow.
//
// Only main's build (and a local one) writes the site's front page. A pull request's
// build writes inside its own folder and the list of previews, nothing else, so unmerged
// wording never reaches the page stakeholders read; tools/site/check-publish.mjs holds
// the workflow to that.
//
//   node tools/site/build-site.mjs --site site --target local [--reports reports]
//
// The workflow also copies the verification environment's page to <site>/<target>/verify/
// and one copy of Pyodide to <site>/pyodide/<version>/ (decision record 0008).
// Writes <site>/<target>/docs/, <site>/<target>/report/, <site>/<target>/meta.json,
// <site>/vendor/, <site>/previews.json and, unless the target is a pull request,
// <site>/index.html. GitHub context comes from the usual Actions
// environment variables (GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID), SITE_SHA and PR_TITLE.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Marked } from 'marked';
import { reqStatus, score } from '../req-matrix-lib.mjs';
import { isPreview, listPreviews, showPreviews } from './previews.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(import.meta.url);

const { values: args } = parseArgs({
  options: {
    site: { type: 'string', default: 'site' },
    target: { type: 'string', default: 'local' },
    reports: { type: 'string', default: 'reports' },
  },
});
const env = process.env;
const repo = env.GITHUB_REPOSITORY ?? 'DeepBlueCLtd/embarjo';
const sha =
  env.SITE_SHA ??
  env.GITHUB_SHA ??
  execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
const server = env.GITHUB_SERVER_URL ?? 'https://github.com';
const runUrl = env.GITHUB_RUN_ID ? `${server}/${repo}/actions/runs/${env.GITHUB_RUN_ID}` : null;
const site = resolve(args.site);
const target = args.target;
const out = join(site, target);

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// ---------- page shell ----------

const CSS = `
:root{--fg:#1d2433;--muted:#5b6478;--line:#dde1ea;--bg:#fff;--soft:#f5f7fa;--accent:#1f5fae;
--ok:#1e7a3c;--bad:#b3261e;--warn:#8a5a00;--none:#6b4fa0}
*{box-sizing:border-box}body{margin:0;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);background:var(--bg)}
header{border-bottom:1px solid var(--line);background:var(--soft)}
header nav{max-width:1100px;margin:0 auto;padding:.7rem 1.2rem;display:flex;gap:1.2rem;align-items:center;flex-wrap:wrap}
header nav b{margin-right:auto}header a{color:var(--fg);text-decoration:none}header a:hover{color:var(--accent)}
.banner{background:#fff4d6;color:#5c4400;text-align:center;font-size:.85rem;padding:.3rem}
main{max-width:1100px;margin:0 auto;padding:1.2rem 1.2rem 4rem}
a{color:var(--accent)}img{max-width:100%;height:auto}h1,h2,h3{line-height:1.25}h2{border-bottom:1px solid var(--line);padding-bottom:.2rem;margin-top:2rem}
code{background:var(--soft);padding:.1em .3em;border-radius:3px;font-size:.9em}
pre{background:var(--soft);padding:.8rem;overflow:auto;border-radius:4px}pre code{background:none;padding:0}
pre.mermaid{background:none;text-align:center}
table{border-collapse:collapse;margin:1rem 0;display:block;overflow:auto}th,td{border:1px solid var(--line);padding:.35rem .6rem;text-align:left;vertical-align:top}
th{background:var(--soft)}blockquote{margin:0;padding-left:1rem;border-left:3px solid var(--line);color:var(--muted)}
.muted{color:var(--muted);font-size:.9rem}.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:1rem}
.card{border:1px solid var(--line);border-radius:6px;padding:1rem}.card h3{margin:.1rem 0 .4rem}
.links a{margin-right:1rem}
.st{display:inline-block;padding:0 .45rem;border-radius:3px;font-size:.8rem;font-weight:600;white-space:nowrap}
.st-passed{background:#dff3e4;color:var(--ok)}.st-failed,.st-failing{background:#fbe3e1;color:var(--bad)}
.st-skipped,.st-partly-skipped{background:#fff1cc;color:var(--warn)}.st-not-run{background:#ececf2;color:var(--muted)}
.st-no-test{background:#efe7fa;color:var(--none)}
#reqs{display:table;width:100%}#reqs td:first-child{white-space:nowrap}
.req{scroll-margin-top:1rem}.req:target{background:#fff4d6;outline:3px solid #fff4d6}
li.req{position:relative}.anchor{position:absolute;left:-1.6rem;opacity:0;text-decoration:none;color:var(--muted)}li.req:hover .anchor,.anchor:focus{opacity:1}
.stmt{font-size:.9rem;color:var(--fg);margin-top:.3rem}.stmt p{margin:.2rem 0}.stmt ul{margin:.2rem 0;padding-left:1.1rem}
.filters button{border:1px solid var(--line);background:var(--bg);border-radius:4px;padding:.25rem .6rem;cursor:pointer;margin:0 .3rem .3rem 0}
.filters button[aria-pressed=true]{background:var(--accent);color:#fff;border-color:var(--accent)}
.filters input{padding:.3rem .5rem;border:1px solid var(--line);border-radius:4px;min-width:16rem}
iframe.demo{width:100%;height:720px;border:1px solid var(--line);border-radius:8px;background:#f5f6fa}
.post{max-width:780px}.post table{font-size:.9rem}
.welcome{max-width:900px}.welcome img{border:1px solid var(--line);border-radius:6px}
details summary{cursor:pointer}details ul{margin:.3rem 0;padding-left:1.2rem;font-size:.9rem}
.deck{font-size:clamp(1rem,1.9vw,1.45rem)}
.slide{min-height:100vh;min-height:100svh;display:flex;flex-direction:column;justify-content:center;padding:1.5rem 0;scroll-snap-align:start;border-bottom:1px solid var(--line)}
.slide>*{flex:none}.slide h1{font-size:2.4em;margin:.2em 0}.slide h2{font-size:1.6em;border:0;margin:0 0 .5em}
.slide img{display:block;max-height:56vh;width:auto;margin:0 auto;border:1px solid var(--line);border-radius:6px}
.slide table{font-size:.85em}.slide li{margin:.3em 0}
.deck-count{position:fixed;right:.8rem;bottom:.6rem;font-size:.85rem;color:var(--muted);background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:.1rem .5rem}
@media print{header,.banner,.deck-count{display:none}.deck{font-size:12pt}.slide{min-height:0;height:auto;padding:0;border:0;break-after:page;break-inside:avoid}.slide img{max-height:55vh}}
`;

// The slide deck (D-02). It is an ordinary document whose rules (`---`) separate slides;
// its page shows one slide to a screen, and prints one to a page.
const SLIDES = 'docs/presentation.md';

/** Wraps a rendered document in one section per slide, cutting it at its rules. */
function slides(html) {
  const parts = html.split(/<hr\s*\/?>\s*/);
  const sections = parts
    .map((part, i) => `<section class="slide" id="slide-${i + 1}">\n${part.trim()}\n</section>`)
    .join('\n');
  return `<div class="deck">\n${sections}\n</div><div class="deck-count" aria-hidden="true">1 / ${parts.length}</div>`;
}

// Arrow keys, Page Up and Page Down move a slide at a time; the counter follows scrolling.
const DECK_JS = `(()=>{const s=[...document.querySelectorAll('.slide')],c=document.querySelector('.deck-count');let at=0;
document.documentElement.style.scrollSnapType='y proximity';
const go=(i)=>s[Math.max(0,Math.min(s.length-1,i))].scrollIntoView({behavior:'smooth'});
const o=new IntersectionObserver((es)=>{for(const e of es)if(e.isIntersecting){at=s.indexOf(e.target);c.textContent=(at+1)+' / '+s.length}},{threshold:.5});
s.forEach((x)=>o.observe(x));
addEventListener('keydown',(e)=>{if(e.target.closest('input,textarea,select'))return;
if(['ArrowRight','ArrowDown','PageDown'].includes(e.key)){e.preventDefault();go(at+1)}
if(['ArrowLeft','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();go(at-1)}})})();`;

/** One page. `up` is the path from the page to the site root, ending in a slash or empty. */
function page({ title, body, up, nav = true, scripts = '' }) {
  const t = up + target + '/';
  const links = nav
    ? `<a href="${t}">App preview</a><a href="${t}docs/">Documentation</a><a href="${t}docs/#blog">Blog</a><a href="${t}report/">Release report</a>`
    : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · embarjo</title><style>${CSS}</style></head>
<body><header><nav><b><a href="${up || './'}">embarjo</a>${nav ? ` <span class="muted">· ${esc(target)}</span>` : ''}</b>${links}</nav></header>
<div class="banner">Project site. Previews run on a mock backend with SYNTHETIC data only.</div>
<main>${body}</main>${scripts}</body></html>
`;
}

const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

// ---------- markdown ----------

const slugger = () => {
  const seen = new Map();
  return (text) => {
    const base = text
      .toLowerCase()
      .replace(/<[^>]+>/g, '')
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
};

const MERMAID = (() => {
  const pkg = require('mermaid/package.json');
  return {
    file: `mermaid-${pkg.version}.min.js`,
    src: require.resolve('mermaid/dist/mermaid.min.js'),
  };
})();

/**
 * Renders markdown from `srcPath` (a repository path) to HTML for `outPath` (relative to
 * the target). Links to rendered documents become links between pages; other repository
 * paths link to GitHub at this commit.
 */
function renderMarkdown(md, srcPath, outPath, docMap) {
  const slug = slugger();
  let hasMermaid = false;
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        return `<h${depth} id="${slug(html)}">${html}</h${depth}>\n`;
      },
      code({ text, lang }) {
        if (lang === 'mermaid') {
          hasMermaid = true;
          return `<pre class="mermaid">${esc(text)}</pre>\n`;
        }
        return `<pre><code>${esc(text)}</code></pre>\n`;
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const t = title ? ` title="${esc(title)}"` : '';
        return `<a href="${esc(rewriteHref(href, srcPath, outPath, docMap))}"${t}>${text}</a>`;
      },
    },
  });
  return { html: anchorRequirements(marked.parse(md)), hasMermaid };
}

// Requirement IDs, as the matrix reads them (tools/req-matrix.mjs).
// SRD and plan IDs (FR-05, NFR-11) and the specification's rule IDs (IMP-03, JOB-04).
const REQ = '[A-Z]{1,3}-\\d{2}';

/**
 * Gives each requirement an anchor named by its ID, so links such as srd.html#FR-05 land
 * on it: list items that start with a bold ID, and table rows whose first cell is an ID.
 * Only the first occurrence on a page is the definition; later mentions are not anchored.
 */
function anchorRequirements(html) {
  const seen = new Set();
  const first = (id) => !seen.has(id) && seen.add(id);
  return html
    .replace(new RegExp(`<li>(\\s*(?:<p>)?<strong>(${REQ})\\b)`, 'g'), (all, rest, id) =>
      first(id)
        ? `<li id="${id}" class="req">${rest.replace('<strong>', `<a class="anchor" href="#${id}" aria-label="Link to ${id}">#</a><strong>`)}`
        : all,
    )
    .replace(new RegExp(`<tr>(\\s*<td>(${REQ})</td>)`, 'g'), (all, rest, id) =>
      first(id) ? `<tr id="${id}" class="req">${rest}` : all,
    );
}

function rewriteHref(href, srcPath, outPath, docMap) {
  if (/^([a-z]+:|#|\/\/)/i.test(href)) return href;
  const [path, hash = ''] = href.split('#');
  const repoPath = posix.normalize(posix.join(posix.dirname(srcPath), path));
  const anchor = hash ? `#${hash}` : '';
  const doc = docMap.get(repoPath) ?? specPage(repoPath);
  if (doc) return posix.relative(posix.dirname(outPath), doc) + anchor;
  const full = join(root, repoPath);
  const kind = existsSync(full) && statSync(full).isDirectory() ? 'tree' : 'blob';
  return `${server}/${repo}/${kind}/${sha}/${repoPath}${anchor}`;
}

// ---------- system specification (D-15) ----------

// The specification is published whole, so a reimplementer can work from the site alone:
// its pages, its schemas and fixtures as files, a listing for each folder without a
// README, and the folder as one download.
const SPEC = 'docs/spec';
// Published the same way: the model documents (D-17), whose verification case files a
// reimplementer needs as files.
const MODELS = 'docs/models';
const WHOLE = [SPEC, MODELS];
const inWhole = (p) => WHOLE.some((w) => p === w || p.startsWith(w + '/'));
const specFiles = execFileSync('git', ['ls-files', ...WHOLE], { cwd: root })
  .toString()
  .split('\n')
  .filter(Boolean);
const specDirs = new Set(
  specFiles.flatMap((f) => {
    const parts = f.split('/').slice(0, -1);
    return parts.map((_p, i) => parts.slice(0, i + 1).join('/')).filter(inWhole);
  }),
);

/** The site page for a specification file or folder that is not markdown, or undefined. */
function specPage(repoPath) {
  const p = repoPath.replace(/\/$/, '');
  if (!inWhole(p)) return undefined;
  if (specDirs.has(p))
    return docMap.get(`${p}/README.md`) ?? `docs/${p.replace(/^docs\//, '')}/index.html`;
  return specFiles.includes(p) ? `docs/${p.replace(/^docs\//, '')}` : undefined;
}

function buildSpecAssets() {
  for (const f of specFiles.filter((x) => !x.endsWith('.md')))
    write(join(out, specPage(f)), readFileSync(join(root, f)));
  for (const d of specDirs) {
    if (docMap.has(`${d}/README.md`)) continue;
    const page_ = specPage(d);
    const items = specFiles
      .filter((f) => posix.dirname(f) === d)
      .map((f) => {
        const target = docMap.get(f) ?? specPage(f);
        return `<li><a href="${posix.relative(posix.dirname(page_), target)}">${esc(posix.basename(f))}</a></li>`;
      })
      .join('');
    const up = '../'.repeat(page_.split('/').length);
    write(
      join(out, page_),
      page({ title: d, body: `<h1><code>${esc(d)}/</code></h1><ul>${items}</ul>`, up }),
    );
  }
  try {
    execFileSync(
      'git',
      [
        'archive',
        '--format=zip',
        '--prefix=embarjo-spec/',
        '-o',
        join(out, 'docs/spec/embarjo-spec.zip'),
        `HEAD:${SPEC}`,
      ],
      { cwd: root },
    );
  } catch {
    // Not committed yet (a local build): no download.
  }
}

// Groups for the documentation index, in order; anything else goes under "Other".
const GROUPS = [
  [
    'Start here',
    ['docs/welcome.md', 'docs/presentation.md', 'README.md', 'docs/glossary.md', 'docs/history.md'],
  ],
  // D-03: a post for each large feature; each embeds the build it describes.
  ['Blog', [/^docs\/blog\//]],
  [
    'Requirements and verification',
    [
      'docs/srd.md',
      'docs/project-plan.md',
      'docs/quality-plan.md',
      'docs/vv-strategy.md',
      'docs/delivery-plan.md',
    ],
  ],
  [
    'Design',
    [
      'docs/architecture.md',
      'docs/design-notes.md',
      'docs/api-contract.md',
      /^docs\/decisions\//,
      /^docs\/spikes\//,
    ],
  ],
  [
    'System specification',
    ['docs/spec/README.md', 'docs/spec/conventions.md', 'docs/spec/glossary.md', /^docs\/spec\//],
  ],
  ['Guides', ['docs/analyst-guide.md', 'docs/scientist-guide.md']],
  // D-17: how scientists document a model, the template, and the demo models' documents.
  ['Model documents', ['docs/models/README.md', 'docs/models/template.md', /^docs\/models\//]],
  ['Archive (not maintained)', [/^docs\/archive\//]],
  ['Working on embarjo', ['CONTRIBUTING.md', 'AGENTS.md', 'docs/ai-contributions.md']],
];

// Every tracked markdown file, mapped to its page under the target.
const files = execFileSync('git', ['ls-files', '*.md'], { cwd: root })
  .toString()
  .split('\n')
  .filter((f) => f && f !== 'CLAUDE.md' && !f.startsWith('.'));
const docMap = new Map(
  files.map((f) => [f, 'docs/' + f.replace(/^docs\//, '').replace(/\.md$/, '.html')]),
);

function buildDocs() {
  const titles = new Map();
  for (const f of files) {
    const md = readFileSync(join(root, f), 'utf8');
    const outPath = docMap.get(f);
    const title = /^#\s+(.+)$/m.exec(md)?.[1].replace(/`/g, '') ?? f;
    titles.set(f, title);
    const { html, hasMermaid } = renderMarkdown(md, f, outPath, docMap);
    const up = '../'.repeat(outPath.split('/').length);
    const source = `<p class="muted">Source: <a href="${server}/${repo}/blob/${sha}/${f}"><code>${esc(f)}</code></a> at <code>${sha.slice(0, 7)}</code></p>`;
    const deck = f === SLIDES;
    const scripts =
      (hasMermaid
        ? `<script src="${up}vendor/${MERMAID.file}"></script><script>mermaid.initialize({startOnLoad:true,securityLevel:'strict'})</script>`
        : '') + (deck ? `<script>${DECK_JS}</script>` : '');
    const body = deck ? slides(html + source) : html + source;
    write(join(out, outPath), page({ title, body, up, scripts }));
  }
  const used = new Set();
  const sections = [...GROUPS, ['Other', [/./]]].map(([name, rules]) => {
    const picked = [];
    for (const rule of rules)
      for (const f of files)
        if (!used.has(f) && (typeof rule === 'string' ? f === rule : rule.test(f))) {
          used.add(f);
          picked.push(f);
        }
    if (!picked.length) return '';
    const items = picked
      .map(
        (f) =>
          `<li><a href="${docMap.get(f).slice(5)}">${esc(titles.get(f))}</a> <span class="muted"><code>${esc(f)}</code></span></li>`,
      )
      .join('');
    return `<h2 id="${name.toLowerCase().replace(/\W+/g, '-')}">${esc(name)}</h2><ul>${items}</ul>`;
  });
  buildSpecAssets();
  // Pictures the documents show. A document under docs/ names one as `images/x.png`; the
  // README, at the repository root, as `docs/images/x.png`, and its page sits in docs/ too.
  const images = join(root, 'docs/images');
  if (existsSync(images))
    for (const name of readdirSync(images))
      for (const to of ['docs/images', 'docs/docs/images']) {
        mkdirSync(join(out, to), { recursive: true });
        copyFileSync(join(images, name), join(out, to, name));
      }
  const zip = existsSync(join(out, 'docs/spec/embarjo-spec.zip'))
    ? `<p>The system specification as one folder, for handing over: <a href="spec/embarjo-spec.zip">embarjo-spec.zip</a>.</p>`
    : '';
  const body = `<h1>Documentation</h1><p class="muted">Rendered from commit <a href="${server}/${repo}/tree/${sha}"><code>${sha.slice(0, 7)}</code></a>.</p>${sections.join('')}${zip}`;
  write(join(out, 'docs/index.html'), page({ title: 'Documentation', body, up: '../../' }));
  const vendor = join(site, 'vendor', MERMAID.file);
  if (!existsSync(vendor)) {
    mkdirSync(dirname(vendor), { recursive: true });
    copyFileSync(MERMAID.src, vendor);
  }
  return files.length;
}

// ---------- release report ----------

const cls = (s) => 'st st-' + s.replace(/ /g, '-');

function buildReport() {
  const dir = resolve(args.reports);
  const reportMd = join(dir, 'release-report.md');
  const matrixJson = join(dir, 'requirements-matrix.json');
  const rel = (p) => `../${p}`;
  let body = '';
  if (existsSync(reportMd)) {
    // The coverage section is replaced by the evidence table below.
    const md = readFileSync(reportMd, 'utf8').replace(
      /\n## Requirement coverage\n[\s\S]*?(?=\n## |$)/,
      '\n',
    );
    body += renderMarkdown(md, 'reports/release-report.md', 'report/index.html', docMap).html;
  } else body += '<h1>Release report</h1><p>No release report was produced for this build.</p>';
  const ctx = [
    `Commit <a href="${server}/${repo}/tree/${sha}"><code>${sha.slice(0, 7)}</code></a>`,
    runUrl ? `<a href="${runUrl}">CI run with all logs and artefacts</a>` : null,
    `<a href="${rel('docs/ai-contributions.html')}">AI contributions and human verification</a>`,
  ];
  for (const f of ['sbom.cdx.json', 'licences.md']) {
    if (existsSync(join(dir, f))) {
      mkdirSync(join(out, 'report'), { recursive: true });
      copyFileSync(join(dir, f), join(out, 'report', f));
      ctx.push(`<a href="${f}">${f === 'licences.md' ? 'Licence scan' : 'Bill of materials'}</a>`);
    }
  }
  body += `<p class="links">${ctx.filter(Boolean).join(' · ')}</p>`;
  if (existsSync(matrixJson)) body += evidenceTable(JSON.parse(readFileSync(matrixJson, 'utf8')));
  else body += '<p>No requirement matrix was produced for this build.</p>';
  write(
    join(out, 'report/index.html'),
    page({ title: 'Release report', body, up: '../../', scripts: `<script>${FILTER_JS}</script>` }),
  );
}

function evidenceTable(matrix) {
  const rows = matrix.rows.map((r) => ({ ...r, method: r.method ?? 'Test', status: reqStatus(r) }));
  const sc = score(rows);
  const counts = new Map();
  for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const order = [
    'failing',
    'partly skipped',
    'skipped',
    'not run',
    'no test',
    'passed',
    'inspection',
    'analysis',
    'demonstration',
  ];
  const buttons = [`<button aria-pressed="true" data-f="">All ${rows.length}</button>`]
    .concat(
      order
        .filter((s) => counts.get(s))
        .map((s) => `<button aria-pressed="false" data-f="${s}">${s} ${counts.get(s)}</button>`),
    )
    .join('');
  const docLink = (doc) => `../${docMap.get(doc) ?? doc}`;
  const statement = (r) =>
    r.statement
      ? `<div class="stmt">${renderMarkdown(r.statement, r.doc, 'report/index.html', docMap).html}</div>`
      : '';
  const body = rows
    .map((r) => {
      const runs = r.evidence ?? [];
      const byTest = new Map();
      for (const e of runs) {
        const k = `${e.file} › ${e.test}`;
        byTest.set(k, [...(byTest.get(k) ?? []), e]);
      }
      for (const t of r.tests) if (!byTest.has(t)) byTest.set(t, []);
      const items = [...byTest]
        .map(([k, es]) => {
          const file = k.split(' › ')[0];
          const name = k.slice(file.length + 3);
          const st = es.length
            ? es
                .map(
                  (e) =>
                    `<span class="${cls(e.status)}" title="${esc(e.suite)}">${esc(e.suite.replace(/^junit-/, ''))}: ${e.status}</span>`,
                )
                .join(' ')
            : `<span class="${cls('not run')}">not run</span>`;
          return `<li>${st} ${esc(name)} <a href="${server}/${repo}/blob/${sha}/${esc(file)}"><code>${esc(file)}</code></a></li>`;
        })
        .join('');
      const res = r.results
        ? `${r.results.passed} passed, ${r.results.failed} failed, ${r.results.skipped} skipped`
        : '';
      const ev = byTest.size
        ? `<details><summary>${r.tests.length} test${r.tests.length === 1 ? '' : 's'}${res ? `; runs: ${res}` : ''}</summary><ul>${items}</ul></details>`
        : '<span class="muted">No test cites this requirement.</span>';
      const q = esc(`${r.id} ${r.title} ${r.statement ?? ''}`.toLowerCase());
      const src = `${docLink(r.doc)}#${r.id}`;
      return `<tr id="${r.id}" class="req" data-s="${r.status}" data-q="${q}"><td><a href="${src}" title="Open ${r.id} in ${esc(r.doc)}"><b>${r.id}</b></a></td><td><b>${esc(r.title)}</b>${statement(r)}<a class="muted" href="${src}">${esc(r.doc)} § ${r.id}</a></td><td>${esc(r.method)}</td><td><span class="${cls(r.status)}">${r.status}</span></td><td>${ev}</td></tr>`;
    })
    .join('\n');
  const unknown = matrix.unknown?.length
    ? `<p>Tests cite unknown IDs: ${matrix.unknown.map(esc).join(', ')}.</p>`
    : '';
  return `<h2 id="evidence">Requirements and their test evidence</h2>
<p class="score"><b>${sc.passed} of ${sc.byTest} requirements verified by test passed (${sc.percent}%).</b> A further ${sc.otherMethods} are verified by inspection, analysis or demonstration and are not counted; see <a href="${docLink('docs/vv-strategy.md')}#verification-methods">Verification methods</a>.</p>
<p>Every requirement in the SRD, V&amp;V strategy and delivery plan, with its verification method, the tests that cite it and each run of those tests in this build. A requirement is <b>failing</b> if any run failed, <b>partly skipped</b> or <b>skipped</b> if runs were skipped, <b>not run</b> if its tests produced no results here, and <b>no test</b> if it is verified by test and nothing cites it. One verified another way that no test cites shows its method. Matrix generated ${esc(matrix.generated)}.</p>
<div class="filters">${buttons} <input type="search" placeholder="Filter by ID or title" aria-label="Filter requirements"></div>
${unknown}<table id="reqs"><thead><tr><th>ID</th><th>Requirement</th><th>Method</th><th>Status</th><th>Evidence</th></tr></thead><tbody>
${body}
</tbody></table>`;
}

const FILTER_JS = `(()=>{const bs=[...document.querySelectorAll('.filters button')],q=document.querySelector('.filters input'),rows=[...document.querySelectorAll('#reqs tbody tr')];let f='';
const apply=()=>{const t=q.value.toLowerCase();for(const r of rows)r.hidden=!((!f||r.dataset.s===f)&&(!t||r.dataset.q.includes(t)))};
for(const b of bs)b.onclick=()=>{f=b.dataset.f;for(const x of bs)x.setAttribute('aria-pressed',x===b);apply()};q.oninput=apply})();`;

// ---------- target metadata, front page and list of previews ----------

function writeMeta() {
  const pr = /^pr-(\d+)$/.exec(target)?.[1];
  const meta = {
    target,
    pr: pr ? Number(pr) : null,
    title: env.PR_TITLE ?? (target === 'main' ? 'Latest main' : target),
    sha,
    run: runUrl,
    updated: new Date().toISOString(),
  };
  write(join(out, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
}

// The welcome for a first-time reader who is not here to work on the code. It is also
// rendered as a document, like any other.
const WELCOME = 'docs/welcome.md';

/**
 * The site's front page begins with the welcome: what the tool is, a picture, how to try
 * it, how to check it, how it was built, what is not done, and where developers go next.
 * Links lead into `base`, the target a first-time reader should see.
 */
function welcome(base) {
  const md = readFileSync(join(root, WELCOME), 'utf8');
  const { html } = renderMarkdown(md, WELCOME, 'index.html', docMap);
  const [owner, name] = repo.split('/');
  const live = `https://${owner.toLowerCase()}.github.io/${name}/`;
  const local = '(?![a-z]+:|#|/)';
  return html
    .replace(new RegExp(`\\bhref="${local}`, 'gi'), `href="${base}/`)
    .replace(new RegExp(`\\bsrc="${local}`, 'gi'), `src="${base}/docs/`)
    .replaceAll(`href="${live}`, 'href="');
}

function buildLanding() {
  const targets = readdirSync(site)
    .filter((d) => d === 'main' || d === 'local')
    .map((d) => {
      const metaFile = join(site, d, 'meta.json');
      const meta = existsSync(metaFile)
        ? JSON.parse(readFileSync(metaFile, 'utf8'))
        : { target: d };
      const has = (p) => existsSync(join(site, d, p));
      return {
        d,
        meta,
        app: has('index.html'),
        docs: has('docs/index.html'),
        report: has('report/index.html'),
        verify: has('verify/index.html'),
        bench: has('verify/bench.html'),
        filters: has('verify/filters.html'),
      };
    })
    .sort((a, b) => rank(a.d) - rank(b.d));
  const card = ({ d, meta, app, docs, report, verify, bench, filters }) => {
    const links = [
      app && `<a href="${d}/">App preview</a>`,
      docs && `<a href="${d}/docs/">Documentation</a>`,
      report && `<a href="${d}/report/">Release report</a>`,
      verify && `<a href="${d}/verify/">Service in the browser</a>`,
      bench && `<a href="${d}/verify/bench.html">EDR query bench</a>`,
      filters && `<a href="${d}/verify/filters.html">Filter bench</a>`,
    ].filter(Boolean);
    const detail = [
      meta.title && meta.title !== d ? esc(meta.title) : null,
      meta.sha ? `<code>${meta.sha.slice(0, 7)}</code>` : null,
      meta.updated ? `updated ${meta.updated.slice(0, 16).replace('T', ' ')} UTC` : null,
    ].filter(Boolean);
    return `<div class="card"><h3>${d}</h3><p class="muted">${detail.join(' · ')}</p><p class="links">${links.join('')}</p></div>`;
  };
  // Main, once it has been published with the welcome; until then, this target.
  const base = existsSync(join(site, 'main', docMap.get(WELCOME))) ? 'main' : target;
  // Pull requests' previews are not part of this page: the reader's browser reads the
  // list of them and shows each as a card, its title as text.
  const body = `<div class="welcome">${welcome(base)}</div>
<h2 id="everything">Everything published here</h2>
<p>The current version: the app on an in-browser mock backend with synthetic data, the documentation rendered from that commit, and the release report that matches every requirement to its test evidence from that build's checks.</p>
<div class="cards">${targets.map(card).join('')}</div>
<details id="previews" hidden><summary></summary><p class="muted">Kept after merge so blog posts can embed them (delivery plan D-03).</p><div class="cards"></div></details>
<p class="muted">Source: <a href="${server}/${repo}">${esc(repo)}</a>.</p>`;
  const scripts = `<script>(()=>{const show=${showPreviews};
fetch('${PREVIEWS}',{cache:'no-cache'}).then((r)=>r.ok?r.json():null).then((d)=>d&&show(document,d,${JSON.stringify(`${server}/${repo}`)})).catch(()=>{})})();</script>`;
  write(
    join(site, 'index.html'),
    page({ title: 'Project site', body, up: '', nav: false, scripts }),
  );
}

// The list of pull requests' previews, which the front page reads. Every build rewrites
// it from each preview's own details.
const PREVIEWS = 'previews.json';
function writePreviews() {
  write(join(site, PREVIEWS), JSON.stringify({ previews: listPreviews(site) }, null, 2) + '\n');
  if (!existsSync(join(site, '.nojekyll'))) write(join(site, '.nojekyll'), '');
}
const rank = (d) => (d === 'main' ? 0 : 1);

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  rmSync(join(out, 'docs'), { recursive: true, force: true });
  rmSync(join(out, 'report'), { recursive: true, force: true });
  const n = buildDocs();
  buildReport();
  writeMeta();
  writePreviews();
  const front = !isPreview(target);
  if (front) buildLanding();
  console.log(
    `site: ${relative(process.cwd(), out)} (${n} documents, report, list of previews${front ? ', front page' : ''})`,
  );
}
