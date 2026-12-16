// Sign-in page: one password field. On success the server sets the session cookie and we go to the dashboard.
// URLs are relative, so the page also works under a base path.
import { APP_NAME } from './brand.js';

document.title = `${APP_NAME} – sign in`;
document.getElementById('name').textContent = APP_NAME;
{
  const mark = document.createElement('img');
  Object.assign(mark, { src: 'icon.svg', alt: '', className: 'brandmark', width: 52, height: 52 });
  document.getElementById('mark').replaceWith(mark);
}
/** Said under a wrong password and under too many tries: the ways in without the password (each has a count of its own). */
export const NO_PASSWORD_WAY = 'Forgot it? On the computer Hoprig runs on, type hoprig link: it prints a one-time sign-in link. Or, on a device that is signed in, open Settings → Phones: Connect a phone shows a code to scan.';
/**
 * Where to go once signed in: the `back` of this page's address when it is a path of this dashboard (a preview's Open
 * link opened without a sign-in sends the person here with it), else the dashboard. Never another site: a full
 * address, //host or /\host is not a path here.
 */
export function backTarget(search, origin) {
  const b = new URLSearchParams(search).get('back');
  if (!b || !/^\/(?![/\\])[^\\\s]*$/.test(b)) return './';
  try {
    const u = new URL(b, origin);
    // The path as the parser leaves it: dots fold ("/.//host" becomes "//host"), and that is another site again.
    return u.origin === origin && !/^\/[/\\]/.test(u.pathname) ? u.pathname + u.search : './';
  } catch {
    return './';
  }
}
/**
 * Where to go once signed in, with the page that was asked for: a dashboard page opened signed out comes here with its
 * #part (the server's redirect keeps it, and api() adds it), so after the sign-in that page opens, not Home.
 */
export function onwardTarget(search, hash, origin) {
  const back = backTarget(search, origin);
  if (back !== './') return back;
  return /^#\/[^\s<>"']{0,2000}$/.test(hash || '') ? `./${hash}` : './';
}
/**
 * What the page says when the password was not taken. Too many tries says at what time the password may be tried
 * again (from the server's Retry-After) and, as a wrong password does, the ways in without it.
 */
export function refusalText(status, body, retryAfter = null, now = new Date()) {
  if (status === 401) return `${body.error || 'Wrong password.'} ${NO_PASSWORD_WAY}`;
  if (status === 429) {
    const s = Number(retryAfter);
    if (!(s > 0)) return `${body.error || 'Too many tries.'} ${NO_PASSWORD_WAY}`;
    const at = new Date(Math.ceil((now.getTime() + s * 1000) / 60000) * 60000);
    return `Too many wrong passwords. Try again at ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}. ${NO_PASSWORD_WAY}`;
  }
  return body.error || `Signing in failed (${status}).`;
}
const onward = () => onwardTarget(location.search, location.hash, location.origin);
const form = document.getElementById('form');
const input = document.getElementById('password');
const error = document.getElementById('error');

if (location.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
  document.getElementById('insecure').classList.remove('hidden');
}

// A one-time sign-in link ("…/login#link=<token>", from a QR code or the browser Hoprig opened): the token is in the
// #fragment, which browsers never send to a server, so it stays out of logs and a link preview cannot use it up. Sent
// once, then forgotten. Also read when a link is pasted into a tab that is already open on this page (hashchange: a
// changed fragment does not load the page again).
const LINK_HASH = /^#link=([A-Za-z0-9_-]{43})$/;
function signInWithLink(hash) {
  const link = LINK_HASH.exec(hash);
  if (!link) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const note = document.getElementById('error');
  note.textContent = 'Signing in…';
  fetch('api/login/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: link[1] }) })
    .then(async (r) => {
      if (r.ok) return location.replace(onward());
      const body = await r.json().catch(() => ({}));
      note.textContent = body.error || `Signing in failed (${r.status}). Use the password instead.`;
    })
    .catch(() => {
      note.textContent = 'Cannot reach the computer. Check the connection.';
    });
  return true;
}
window.addEventListener('hashchange', () => signInWithLink(location.hash));
if (!signInWithLink(location.hash)) {
  fetch('api/me')
    .then((r) => r.json())
    .then((me) => {
      if (me.authed) location.replace(onward());
    })
    .catch(() => {});
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  error.textContent = '';
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const r = await fetch('api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: input.value }),
    });
    if (r.ok) {
      location.replace(onward());
      return;
    }
    const body = await r.json().catch(() => ({}));
    // A wrong password or too many: say where the way in without one is (the password itself is never shown).
    error.textContent = refusalText(r.status, body, r.headers.get('Retry-After'));
    input.select();
  } catch {
    error.textContent = 'Cannot reach the computer. Check the connection.';
  } finally {
    button.disabled = false;
  }
});
