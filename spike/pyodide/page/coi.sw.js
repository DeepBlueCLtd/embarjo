// SPIKE CODE. GitHub Pages cannot set response headers, and the build worker's
// synchronous climatology reads need SharedArrayBuffer, which needs cross-origin
// isolation. This service worker adds the two headers to this page's own responses.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (new URL(r.url).origin !== self.location.origin) return;
  // Only the page and its worker scripts need the headers. Data files go straight to the
  // network: proxying 12 MB of downloads through here failed on one Chromebox.
  if (r.mode !== 'navigate' && r.destination !== 'worker' && r.destination !== 'script') return;
  e.respondWith(
    fetch(r)
      .catch(() => fetch(r))
      .then((res) => {
        if (res.status === 0) return res;
        const h = new Headers(res.headers);
        h.set('Cross-Origin-Embedder-Policy', 'require-corp');
        h.set('Cross-Origin-Opener-Policy', 'same-origin');
        h.set('Cross-Origin-Resource-Policy', 'same-origin');
        return new Response(res.body, {
          status: res.status,
          statusText: res.statusText,
          headers: h,
        });
      }),
  );
});
