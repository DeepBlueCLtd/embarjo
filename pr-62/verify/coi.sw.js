// GitHub Pages cannot set response headers, and the build worker's blocking climatology
// read needs SharedArrayBuffer, which needs a cross-origin isolated page. This service
// worker adds the headers to the page and its scripts, and to nothing else: passing data
// downloads through a service worker failed on a slow device (decision record 0008).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (new URL(r.url).origin !== self.location.origin) return;
  if (r.mode !== 'navigate' && r.destination !== 'worker' && r.destination !== 'script') return;
  e.respondWith(
    fetch(r)
      .catch(() => fetch(r))
      .then((res) => {
        if (res.status === 0) return res;
        const headers = new Headers(res.headers);
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
      }),
  );
});
