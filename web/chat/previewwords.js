// The Preview sheet's words and small rules (design B, section 5 and the Check's addendum). Pure: no page, no network;
// preview.js draws them.

/** Typed start words as a list: split at spaces, a "double quoted" part stays one word. [] for an empty line. */
export function splitWords(text) {
  const out = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(String(text || '')))) out.push(m[1] !== undefined ? m[1] : m[2]);
  return out.filter((w) => w !== '');
}

/** A list of words as one typed line (a word with a space goes in quotes). */
export const joinWords = (words) => (words || []).map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(' ');

/**
 * What the sheet says for the preview's state `s` (GET /api/preview): { head, tone ('ok', 'busy', 'bad', 'idle'), line }.
 * `head` is the one status word, `line` the one sentence under it (may be '').
 */
export function stateWords(s) {
  if (!s) return { head: 'Preview', tone: 'idle', line: '' };
  if (s.state === 'starting') return { head: 'Starting…', tone: 'busy', line: 'First start can take a minute.' };
  if (s.state === 'running' && s.making) return { head: 'Getting the address…', tone: 'busy', line: '' };
  if (s.state === 'running' && s.need) return { head: 'Ready', tone: 'ok', line: s.need.words };
  if (s.state === 'running') return { head: 'Ready', tone: 'ok', line: s.address ? '' : 'This page is not on the computer that runs the site, so it cannot be opened from here yet. You can still Check it.' };
  if (s.state === 'failed') return { head: 'It did not start', tone: 'bad', line: s.reason || '' };
  if (s.state === 'stopped') return { head: 'Stopped', tone: 'idle', line: '' };
  return { head: 'Not running', tone: 'idle', line: '' };
}

/** How often the open sheet looks again while the site starts or its address is made (ms). */
export const POLL_MS = 300;

/** The step the one press of a missing address runs (POST /api/preview/address). */
export const addressAction = (kind) => (kind === 'install-tunnel' ? 'install-tunnel' : kind === 'random' || kind === 'random-failed' ? 'random' : 'setup-domain');

/** The message "Ask the chat to fix it" puts into the box for a start that failed (not sent). */
export function failedMessage(s) {
  const words = joinWords(s.command || s.guess || []);
  return [`The preview of this project did not start${words ? ` with: ${words}` : ''}.`, s.reason || '', ...(s.tail && s.tail.length ? ['Last lines of its output:', ...s.tail.slice(-20)] : []), 'Please find out why and fix it.'].filter(Boolean).join('\n');
}

/** The first line of a bar button's tooltip. */
export const buttonTitle = (s) => (!s ? 'Preview' : s.state === 'running' ? 'Preview: running' : s.state === 'starting' ? 'Preview: starting' : 'Preview');

/** The words over the pictures while a Check runs; `queued`: another Check is ahead of it. */
export const checkingWords = (queued) => (queued ? 'Waiting for the other check…' : 'Checking… phone, tablet, wide (about 30 seconds)');

/** A picture's caption: "Phone · dark". */
export const pictureWords = (p) => `${p.size === 'wide' ? 'Wide' : p.size[0].toUpperCase() + p.size.slice(1)} · ${p.theme}`;
