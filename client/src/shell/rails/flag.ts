/**
 * The "scoped rails" shell prototype (docs/spikes/ui-rails-prototype.md). It is opt-in:
 * open the app with `?shell=rails` to use it and `?shell=classic` to go back. The choice
 * is remembered in this browser. Nothing changes for anyone who does not opt in.
 */
const KEY = 'embarjo-shell';

function read(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const asked = new URLSearchParams(window.location.search).get('shell');
    if (asked === 'rails' || asked === 'classic') localStorage.setItem(KEY, asked);
    return localStorage.getItem(KEY) === 'rails';
  } catch {
    return false;
  }
}

export const RAILS = read();
