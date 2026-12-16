// The Claude subscription sign-in of Add provider and of Sign in again (web/accounts.js addWizard): the link, the
// code, and every way the sign-in ends, said in the server's words (src/server/accounts.mjs SIGNIN_WORDS, sent as
// each error). The dashboard holds a sign-in in memory only: the sheet never says it is open once it has ended.
import { icon } from './icons.js';
import { api, btn, copyText, fill, h, press, toast } from './lib.js';
import { errorBox, steps } from './shell.js';

export const OPEN_WORDS = 'The sign-in stays open for 10 minutes.';
export const NEW_LINK = 'Get a new link';
// The server's SIGNIN_WORDS.ended, word for word (CHK-S2): one sentence for one state.
export const ENDED = 'This sign-in has ended. Get a new link.';
export const RESTARTED = 'The dashboard restarted, so this sign-in ended. Get a new link.';
export const CHECKING = 'Checking the code with Claude (up to a minute)…';
export const CANCEL_OPEN = 'Cancel that sign-in and start again';
const SIGNIN_KINDS = ['login', 'subscription']; // a Claude sign-in: Claude Code's stored one, or one of its own
const LOOK_MS = 3000;

const busy = (text) => h('div.empty.compact', h('div.spinner', { 'aria-hidden': 'true' }), h('p', text));

/** The line under Claude subscription in Add provider: "Another" only where a Claude sign-in exists already. */
export const choiceWords = (accounts = []) =>
  `${accounts.some((a) => SIGNIN_KINDS.includes(a.kind)) ? 'Another' : 'A'} Claude Pro or Max account. You sign in through a link; nothing to install.`;

/** The sign-in still waits for a code: the state `s` (GET .../subscription) is the sign-in `r` the sheet shows. */
const stillWaits = (r, s) => !!s && s.state === 'link' && (!s.id || !r.id || s.id === r.id);
/** The dashboard that answers `s` is another run than the one that started `r`: it restarted. */
const restarted = (r, s) => !!(s && s.boot && r.boot && s.boot !== r.boot);

// The server ends a sentence of a failed sign-in with "Use the terminal instead."; the sheet draws that way as a link
// under it, so the sentence loses those words there: the way is said once.
const TERMINAL_WORDS = /\s*Use the terminal instead\.?\s*$/;
/** `e` (an Error or a sentence) without the closing "Use the terminal instead.". An Error keeps its status and data. */
export function oneTerminal(e) {
  if (e instanceof Error) return TERMINAL_WORDS.test(e.message) ? Object.assign(new Error(e.message.replace(TERMINAL_WORDS, '')), { status: e.status, data: e.data }) : e;
  return String(e ?? '').replace(TERMINAL_WORDS, '');
}

/**
 * What a refused start shows: its sentence and, where a sign-in started earlier is still open (code signin-open), the
 * one press that ends it and starts this one. `retry()`: start again. `extra`: the hint under it.
 */
export function startRefused(e, { path, retry, extra = null }) {
  const open = !!e && e.status === 409 && !!e.data && e.data.code === 'signin-open';
  return [errorBox(extra ? oneTerminal(e) : e),
    open ? h('div.savebar.start', btn('secondary', { icon: 'x', label: CANCEL_OPEN, onclick: async (ev) => {
      ev.currentTarget.disabled = true;
      await api(path('/subscription/cancel'), {}).catch(() => {});
      retry();
    } })) : null,
    extra];
}

/**
 * Step 2 of the sign-in, drawn into `panel`: the link and the code. `r`: the start's answer { url, id, boot }.
 * `path(p)`: the accounts address of this computer. `head`: what stands above (a back link) or null. `first`: step
 * 1's sentence. `label`: the button that sends the code. `done(res, wait)`: the code was accepted (`wait(text)` shows
 * a busy line under the field). `again()`: a new link at once. `close()`: the sheet's Cancel. `extra`: the hint
 * under an ended sign-in (Use the terminal instead). `every`: how often the sheet looks whether the sign-in is still
 * open. Returns cancel(): ends this sign-in unless it has ended already.
 */
export function linkStep({ r, path, panel, head = null, first, label, done, again, close, extra = null, every = LOOK_MS }) {
  let state = 'waiting'; // waiting → checking → waiting | ended | done
  let timer = null;
  const code = h('input.field.mono', { placeholder: 'Paste the code here', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
  const add = h('button.btn.primary', { type: 'button' }, label);
  const out = h('div');
  // Ended: one plain sentence (Claude Code's own line under Details) and the one next press. Nothing says it is
  // open, no greyed button stays.
  const ended = (text, said = '') => {
    if (state === 'ended' || state === 'done') return;
    state = 'ended';
    clearInterval(timer);
    fill(panel, head,
      errorBox(text, null, said || ''),
      extra,
      h('div.sheet-actions',
        h('button.btn.secondary', { type: 'button', onclick: () => close() }, 'Close'),
        btn('primary', { icon: 'refresh', label: NEW_LINK, onclick: () => again() })));
  };
  // While it waits for the code: a restart of the dashboard, or a sign-in ended elsewhere (cancelled in another tab,
  // its 10 minutes over), is said at once, not only after a code was pasted.
  const look = async () => {
    if (state !== 'waiting') return;
    const s = await api(path('/subscription')).catch(() => null);
    if (!s || state !== 'waiting') return;
    if (restarted(r, s)) return ended(RESTARTED);
    // Cancelled in another tab (CHK-S3): said as that, in the server's sentence.
    if (s.cancelled && r.id && s.cancelled.id === r.id && s.cancelled.error) return ended(s.cancelled.error);
    if (s.state === 'none' || s.state === 'error' || (s.id && r.id && s.id !== r.id)) ended(s.state === 'error' && s.error ? s.error : ENDED);
  };
  add.addEventListener('click', press(add, async () => {
    if (state !== 'waiting') return;
    if (!code.value.trim()) return code.focus();
    state = 'checking';
    add.disabled = true;
    fill(out, busy(CHECKING));
    let res;
    try {
      res = await api(path('/subscription/code'), { code: code.value, ...(r.id ? { id: r.id } : {}) });
    } catch (e) {
      const said = (e && e.data && e.data.said) || '';
      if (restarted(r, e && e.data)) return ended(RESTARTED);
      // The same sign-in still waits (a code that is not whole, or this page could not ask): the field is ready again.
      const s = await api(path('/subscription')).catch(() => null);
      if (restarted(r, s)) return ended(RESTARTED);
      if (s === null || stillWaits(r, s)) {
        state = 'waiting';
        add.disabled = false;
        fill(out, errorBox(e, null, said));
        code.focus();
        if (typeof code.select === 'function') code.select(); // a paste replaces what is there
        return;
      }
      return ended(e.message, said);
    }
    state = 'done';
    clearInterval(timer);
    await done(res, (text) => fill(out, busy(text)));
  }));
  // Where the browser can read the clipboard, a phone needs no long press to paste the code.
  const paste = navigator.clipboard && navigator.clipboard.readText
    ? btn('secondary small', { icon: 'copy', label: 'Paste', onclick: async () => { try { code.value = (await navigator.clipboard.readText()).trim(); } catch { code.focus(); } } }) : null;
  fill(panel, head,
    steps(
      [h('p', first),
        h('div.btnrow',
          h('a.btn.primary', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', { size: 18 }), h('span', 'Open the sign-in page')),
          btn('secondary', { icon: 'copy', label: 'Copy link', onclick: async () => toast((await copyText(r.url)) ? 'Link copied' : 'Copy did not work') }))],
      [h('p', 'After you allow access, the page shows a code. Paste it here.'), h('div.pasterow', code, paste)],
    ),
    out,
    h('p.hint', OPEN_WORDS),
    h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close() }, 'Cancel'), add));
  code.focus();
  timer = setInterval(look, every);
  timer.unref?.(); // tests: a sheet left open never keeps the run alive
  return async () => {
    clearInterval(timer);
    if (state === 'ended' || state === 'done') return;
    state = 'ended';
    await api(path('/subscription/cancel'), r.id ? { id: r.id } : {}).catch(() => {});
  };
}
