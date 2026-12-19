// SPIKE CODE. The page thread: starts both workers, joins them with a MessageChannel for
// the build worker's synchronous HTTP (climatology), drives the steps and reports.
{
  const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
  const logEl = document.getElementById('log');
  const stateEl = document.getElementById('state');
  const results = {
    ua: navigator.userAgent,
    crossOriginIsolated: self.crossOriginIsolated,
    steps: [],
  };
  window.spikeResults = results;
  const t0 = performance.now();
  const log = (s) => {
    logEl.textContent += s + '\n';
    console.log('[spike] ' + s);
  };
  const mark = (name, extra = {}) => {
    const ms = Math.round(performance.now() - t0);
    results.steps.push({ name, ms, ...extra });
    log(
      `${(ms / 1000).toFixed(1)} s  ${name}${Object.keys(extra).length ? '  ' + JSON.stringify(extra) : ''}`,
    );
  };

  function rpc(worker) {
    let n = 0;
    const waiting = new Map();
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.log) return log(m.log);
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.error) w.reject(new Error(m.error));
      else w.resolve(m.value);
    };
    worker.onerror = (e) => log('worker error: ' + e.message);
    return (op, args = {}, transfer = []) =>
      new Promise((resolve, reject) => {
        const id = ++n;
        waiting.set(id, { resolve, reject });
        worker.postMessage({ id, op, ...args }, transfer);
      });
  }

  async function memory() {
    const out = {};
    if (performance.memory) out.mainJsHeapMB = Math.round(performance.memory.usedJSHeapSize / 1e6);
    if (self.crossOriginIsolated && performance.measureUserAgentSpecificMemory) {
      try {
        const m = await Promise.race([
          performance.measureUserAgentSpecificMemory(),
          new Promise((r) => setTimeout(() => r(null), 30000)),
        ]);
        if (m) out.allMB = Math.round(m.bytes / 1e6);
        else out.allMB = 'timed out';
      } catch (e) {
        out.allMB = String(e);
      }
    }
    return out;
  }

  async function run() {
    document.getElementById('go').disabled = true;
    stateEl.textContent = 'Running…';
    try {
      log(
        'Browser: ' +
          navigator.userAgent +
          ' · isolated: ' +
          self.crossOriginIsolated +
          ' · JS Promise integration: ' +
          ('Suspending' in WebAssembly),
      );
      const manifest = await (await fetch('bundle/manifest.json')).json();
      const svc = new Worker('svc.worker.js', { type: 'module', name: 'service' });
      const bld = new Worker('build.worker.js', { type: 'module', name: 'build worker' });
      const callSvc = rpc(svc);
      const callBld = rpc(bld);
      const ch = new MessageChannel();
      svc.postMessage({ op: 'port' }, [ch.port1]);
      bld.postMessage({ op: 'port' }, [ch.port2]);

      const [a, b] = await Promise.all([
        callSvc('boot', { indexURL: PYODIDE, manifest }),
        callBld('boot', { indexURL: PYODIDE, manifest }),
      ]);
      mark('both interpreters booted', {
        service: a,
        worker: b,
        isolated: self.crossOriginIsolated,
        measureMemory: !!performance.measureUserAgentSpecificMemory,
      });
      results.memoryAfterBootMB = await memory();

      const r1 = await callSvc('request', { method: 'GET', target: '/conformance' });
      mark('GET /conformance', { status: r1.status });
      const r2 = await callSvc('request', {
        method: 'GET',
        target: '/',
        headers: { host: 'evil.example:80' },
      });
      mark('guard: foreign Host', { status: r2.status, expected: 421 });
      const r3 = await callSvc('request', {
        method: 'POST',
        target: '/processes/trip-import/execution',
        body: JSON.stringify({ inputs: { label: 'spike', folder: manifest.tripFolder } }),
        headers: { origin: 'http://127.0.0.1:8743' },
      });
      mark('POST trip-import', { status: r3.status });

      // The service hands each build to Web Worker 2, through this page.
      svc.addEventListener('message', async (e) => {
        if (e.data.op !== 'build') return;
        const { spec, files } = e.data;
        try {
          const out = await callBld('build', { spec, files });
          results.bridge = out.bridge;
          svc.postMessage({ op: 'built', key: e.data.key, value: out });
        } catch (err) {
          svc.postMessage({ op: 'built', key: e.data.key, error: String(err) });
        }
      });
      const jobs = await callSvc('runJobs');
      mark('build finished', { ...jobs, bridge: results.bridge });
      results.memoryAfterBuildMB = await memory();

      const r4 = await callSvc('request', { method: 'GET', target: '/collections' });
      const cols = JSON.parse(r4.body).collections.map((c) => c.id);
      mark('GET /collections', { status: r4.status, collections: cols.length });
      const created = JSON.parse(r3.body).dataset;
      results.collections = cols;
      const span = 'datetime=1970-01-01T00:00:00Z/2100-01-01T00:00:00Z';
      for (const c of ['observations', 'observations-1m']) {
        const t = performance.now();
        const r5 = await callSvc('request', {
          method: 'GET',
          target: `/collections/${c}/items?dataset=${created}&${span}&limit=200000&f=arrow`,
        });
        mark(`GET ${c} items as Arrow (one day)`, {
          status: r5.status,
          bytes: r5.bytes,
          ms: Math.round(performance.now() - t),
          error: r5.status >= 400 ? r5.body : undefined,
        });
      }
      const nc = await callSvc('netcdf');
      mark('NetCDF write and read with xarray', nc);

      const [ra, rb] = await Promise.all([callSvc('stats'), callBld('stats')]);
      results.service = ra;
      results.worker = rb;
      results.memoryEndMB = await memory();
      results.trace = await callSvc('trace');
      mark('done', { memoryMB: results.memoryEndMB });
      stateEl.innerHTML =
        '<b class="ok">Finished.</b> Copy the results and paste them into the thread.';
    } catch (e) {
      mark('FAILED', { error: String(e) });
      stateEl.innerHTML = '<b class="bad">Failed:</b> ' + String(e).replace(/</g, '&lt;');
    }
    window.spikeDone = true;
  }

  document.getElementById('go').addEventListener('click', run);
  document.getElementById('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(results, null, 1));
      stateEl.textContent = 'Copied.';
    } catch {
      stateEl.textContent = 'Copy refused: select the log text instead.';
    }
  });
  // Without isolation (GitHub Pages), install the header-adding service worker and reload.
  // Chrome has JS Promise integration, so it needs no isolation and no service worker.
  // Browsers without it (Safari) get isolation from the header-adding service worker.
  const jspi = typeof WebAssembly !== 'undefined' && 'Suspending' in WebAssembly;
  const noSw = location.search.includes('nosw') || jspi;
  if (
    noSw &&
    navigator.serviceWorker &&
    navigator.serviceWorker.controller &&
    !sessionStorage.getItem('sw-removed')
  ) {
    sessionStorage.setItem('sw-removed', '1');
    stateEl.textContent = 'Removing the earlier service worker, then reloading…';
    navigator.serviceWorker
      .getRegistrations()
      .then((rs) => Promise.all(rs.map((r) => r.unregister())))
      .then(() => location.reload());
  } else if (!self.crossOriginIsolated && 'serviceWorker' in navigator && !noSw) {
    if (!sessionStorage.getItem('coi-reloaded')) {
      sessionStorage.setItem('coi-reloaded', '1');
      stateEl.textContent = 'Setting up cross-origin isolation, then reloading…';
      navigator.serviceWorker
        .register('coi.sw.js')
        .then(() => navigator.serviceWorker.ready)
        .then(() => location.reload());
    } else
      stateEl.textContent =
        'Cross-origin isolation is not available here, so the build cannot read climatology.';
  } else if (location.hash === '#auto') run();
  if (self.crossOriginIsolated) stateEl.textContent = 'Ready (cross-origin isolated).';
}
