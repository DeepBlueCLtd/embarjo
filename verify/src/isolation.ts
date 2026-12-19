/**
 * Cross-origin isolation for the page. Where the server did not send the headers (GitHub
 * Pages), install the service worker that adds them and reload, at most twice. The page
 * must always put its own isolation back: a build without it cannot read climatology.
 */
const TRIES = 'embarjo-verify-isolation-tries';

/** True when the page is isolated; false when it is reloading or cannot be isolated. */
export async function ensureIsolated(say: (text: string) => void): Promise<boolean> {
  if (self.crossOriginIsolated) {
    sessionStorage.removeItem(TRIES);
    return true;
  }
  const tries = Number(sessionStorage.getItem(TRIES) ?? 0);
  if (!('serviceWorker' in navigator) || tries >= 2) {
    say(
      'This page could not be cross-origin isolated, so a build cannot read climatology. ' +
        'Try a normal reload (a hard reload bypasses the service worker).',
    );
    return false;
  }
  sessionStorage.setItem(TRIES, String(tries + 1));
  say('Setting up cross-origin isolation, then reloading…');
  await navigator.serviceWorker.register('coi.sw.js');
  await navigator.serviceWorker.ready;
  location.reload();
  return false;
}
