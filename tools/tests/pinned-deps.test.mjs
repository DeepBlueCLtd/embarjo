// NFR-12: third-party versions are pinned and hash-locked; uPlot is vendored.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const tracked = (pattern) =>
  execFileSync('git', ['ls-files', pattern], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
const read = (f) => readFileSync(join(root, f), 'utf8');

describe('pinned dependencies [NFR-12]', () => {
  test('every npm dependency names one exact version [NFR-12]', () => {
    const loose = [];
    for (const f of tracked('*package.json')) {
      const pkg = JSON.parse(read(f));
      for (const field of ['dependencies', 'devDependencies', 'optionalDependencies'])
        for (const [name, v] of Object.entries(pkg[field] ?? {}))
          if (!/^workspace:/.test(v) && !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(v))
            loose.push(`${f} ${name}@${v}`);
    }
    expect(loose).toEqual([]);
  });

  test('every Python dependency is pinned with == or is a workspace member [NFR-12]', () => {
    const loose = [];
    for (const f of tracked('*pyproject.toml')) {
      const text = read(f);
      const members = new Set(
        [...text.matchAll(/^([\w-]+)\s*=\s*\{\s*workspace\s*=\s*true/gm)].map((m) => m[1]),
      );
      const deps = /^dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(text)?.[1] ?? '';
      for (const [, spec] of deps.matchAll(/"([^"]+)"/g)) {
        const name = spec.split(/[[=<>~!; ]/)[0];
        if (!members.has(name) && !/^[\w.-]+(\[[\w,]+\])?==[\w.]+$/.test(spec))
          loose.push(`${f} ${spec}`);
      }
    }
    expect(loose).toEqual([]);
  });

  test('both lockfiles carry a hash for every third-party package [NFR-12]', () => {
    const pnpm = read('pnpm-lock.yaml');
    const resolutions = pnpm.match(/^\s+resolution: \{[^}]*\}/gm) ?? [];
    expect(resolutions.length).toBeGreaterThan(0);
    expect(resolutions.filter((r) => !r.includes('integrity: sha'))).toEqual([]);

    const uv = read('uv.lock').split('\n[[package]]').slice(1);
    const registry = uv.filter((p) => /source = \{ registry =/.test(p));
    expect(registry.length).toBeGreaterThan(0);
    const unhashed = registry
      .filter((p) => !/hash = "sha256:/.test(p))
      .map((p) => /name = "([^"]+)"/.exec(p)?.[1]);
    expect(unhashed).toEqual([]);
    // Nothing comes from a git URL or a direct link, which a lock cannot hash.
    expect(uv.filter((p) => /source = \{ (git|url) =/.test(p))).toEqual([]);
  });

  test('uPlot is vendored, not installed [NFR-12]', () => {
    expect(existsSync(join(root, 'client/src/vendor/uplot'))).toBe(true);
    for (const f of tracked('*package.json')) {
      const pkg = JSON.parse(read(f));
      expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })).not.toContain('uplot');
    }
  });

  test('Pyodide for the site is pinned by SHA-256 and never loaded from a CDN [NFR-12]', () => {
    const lock = JSON.parse(read('tools/pyodide/lock.json'));
    expect(lock.version).toMatch(/^\d+\.\d+\.\d+$/);
    for (const name of lock.core) expect(Object.keys(lock.files)).toContain(name);
    const wheels = Object.keys(lock.files).filter((f) => !lock.core.includes(f));
    expect(wheels.length).toBeGreaterThan(lock.packages.service.length);
    for (const [name, hash] of Object.entries(lock.files))
      expect([name, /^[0-9a-f]{64}$/.test(hash)]).toEqual([name, true]);
    // The page takes Pyodide from beside itself; only the build-time fetch names a host.
    for (const f of tracked('verify/*').filter((f) => /\.(ts|js|mjs|html)$/.test(f)))
      expect([f, /https?:\/\/(?!127\.0\.0\.1)[a-z]/.test(read(f))]).toEqual([f, false]);
  });
});
