#!/usr/bin/env node
// D-02: holds a site publish to its own target. A pull request's build may change its
// own preview folder and the list of previews, and may add (never change or remove) a
// shared library file; anything else would alter what main published, so the publish is
// refused. Main's build may change anything.
//
//   node tools/site/check-publish.mjs --site ../site --target pr-12
//
// Reads the changes staged in the site folder (run it after `git add -A`).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { isPreview } from './previews.mjs';

// Shared by every target and named by version, so a new one is added beside the old.
const ADD_ONLY = [/^vendor\//, /^pyodide\//, /^\.nojekyll$/];
const LIST = 'previews.json';

/**
 * The changes a publish of `target` may not make. `changes` is a list of
 * `{ status, path }`, the status as git names it (A added, M modified, D deleted).
 */
export function violations(target, changes) {
  if (!isPreview(target)) return [];
  return changes.filter(({ status, path }) => {
    if (path.startsWith(`${target}/`) || path === LIST) return false;
    return !(status === 'A' && ADD_ONLY.some((re) => re.test(path)));
  });
}

/** The staged changes of a git working folder. */
export function stagedChanges(dir) {
  const out = execFileSync('git', ['diff', '--cached', '--name-status', '--no-renames', '-z'], {
    cwd: dir,
    maxBuffer: 1 << 28,
  }).toString();
  const parts = out.split('\0').filter(Boolean);
  const changes = [];
  for (let i = 0; i + 1 < parts.length; i += 2)
    changes.push({ status: parts[i], path: parts[i + 1] });
  return changes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: args } = parseArgs({
    options: { site: { type: 'string' }, target: { type: 'string' } },
  });
  if (!args.site || !args.target) {
    console.error('usage: check-publish.mjs --site <folder> --target <main|pr-N>');
    process.exit(2);
  }
  const bad = violations(args.target, stagedChanges(args.site));
  if (bad.length) {
    console.error(
      `site: a publish of ${args.target} may not change files outside ${args.target}/:\n` +
        bad.map((v) => `  ${v.status} ${v.path}`).join('\n'),
    );
    process.exit(1);
  }
}
