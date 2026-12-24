// Link with a code (HG6): a panel on the person's own server (SixPanel's Connect Hoprig card) shows one line, its
// address and a one-time code. He pastes it on the review card; at Add the dashboard trades the code at the panel's
// pair door for the panel's key and writes the key straight into the connector's key file (secrets.mjs). The code and
// the key never reach a page, a log, a chat or a model. The contract of the door (SixPanel 1.6.0, its lib/ai/pair.js):
//   POST <panel>/mcp/pair with "Authorization: Bearer <code>"  →  200 { token, url, name, permission, approval,
//     projects, makes, makesMax?, compact, expiresAt }
//   a code that is wrong, used or older than its 10 minutes, or an address the panel locked: a bare 404 (also 400,
//   401, 403 and 410 are taken so); too many tries: 429.
// The key ends on `expires`: seven days before, the connector's row is under Needs you ("Needs a new code").
import { plain } from './client.mjs';
import { readCapped } from '../server/endpoint.mjs';

export const PAIR_MS = 15_000;
export const MAX_ANSWER = 64 * 1024;
export const RENEW_MS = 7 * 24 * 3600_000;
const CODE_RE = /^[A-Za-z0-9-]{6,64}$/;
const HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** How the key is sent to the panel: as the panel's card shows it for every client. */
export const TOKEN_SECRET = Object.freeze({ name: 'token', label: 'The key the panel gave for the code', header: 'Authorization', prefix: 'Bearer ' });

/** The words of a failed trade, one sentence each; `host` is the panel's. */
export const PAIR_WORDS = Object.freeze({
  refused: 'The panel did not take that code: a code works once and for 10 minutes. Make a new one on the panel\'s Connect Hoprig card.',
  tooMany: 'The panel refused more tries for now: wait a few minutes, then make a new code.',
  noAnswer: (host) => `The panel at ${host} did not answer. Check the address, and that it has an HTTPS certificate.`,
  notPanel: (host) => `${host} answered, but not with a key: is it a SixPanel 1.6.0 or newer?`,
});

/**
 * The line he pasted ("https://panel.example.com ABCD-2345", or the address alone first and the code after it) →
 * { origin, code } or { error }. https only; the address's path is not taken (the door is the entry's own).
 */
export function parseLinkLine(line) {
  const t = String(line || '').trim();
  if (!t) return { error: 'Paste the line from the panel\'s Connect Hoprig card: its address and the code.' };
  if (t.length > 400) return { error: 'That is longer than the panel\'s line: paste only its address and the code.' };
  const words = t.split(/\s+/);
  if (words.length !== 2) return { error: 'The line is two words: the panel\'s address and the code.' };
  const [addr, code] = words;
  if (/^http:\/\//i.test(addr)) return { error: 'The panel\'s address starts with https://: over http the key could be read on the way.' };
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(addr) ? addr : `https://${addr}`);
  } catch {
    return { error: 'The first word is not an address: it starts with https://' };
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return { error: 'The first word is the panel\'s address as its card shows it: https://panel.example.com' };
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || u.hostname.startsWith('[');
  if (!ip && !HOST_RE.test(u.hostname)) return { error: 'The first word is not a host name that can be right.' };
  if (!CODE_RE.test(code)) return { error: 'The second word is the code: letters, digits and dashes.' };
  return { origin: `https://${u.host}`, code };
}

/** A time the panel gave → ms, or null: an ISO time, or a number (ms; seconds when it is that small). */
export function timeOf(v) {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 1e11 ? Math.round(v * 1000) : Math.round(v);
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v)) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

/** What the key reaches, from the panel's answer, in one plain line (its words are data): its projects, or the
 * websites it makes, and whether it may change things. */
export function reachOf(a) {
  if (!a || typeof a !== 'object') return '';
  const names = Array.isArray(a.projects) ? a.projects.filter((x) => typeof x === 'string').slice(0, 20) : [];
  const where = [names.length ? names.join(', ') : null, a.makes === true ? 'the websites it makes' : null].filter(Boolean).join(' and ');
  const how = a.permission === 'read' ? 'look only' : a.permission === 'operate' ? 'changes, the dangerous ones asked on the panel' : '';
  return plain([where || (Array.isArray(a.projects) ? '' : 'the whole panel'), how].filter(Boolean).join('; '), 200);
}

/**
 * Trade `code` at `<origin><door>` → { token, expires (ms or null), reach } or { error } (one of PAIR_WORDS). One POST,
 * no redirect followed, 15 seconds and 64 KB at most. `o`: { fetchImpl, now, limitMs } (tests).
 */
export async function exchange({ origin, door, code }, o = {}) {
  const host = new URL(origin).host;
  const doFetch = o.fetchImpl || fetch;
  const now = o.now || Date.now();
  let res;
  try {
    res = await doFetch(`${origin}${door}`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(o.limitMs || PAIR_MS),
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${code}` }, body: '{}',
    });
  } catch {
    return { error: PAIR_WORDS.noAnswer(host) };
  }
  if ([400, 401, 403, 404, 410].includes(res.status)) return { error: PAIR_WORDS.refused };
  if (res.status === 429) return { error: PAIR_WORDS.tooMany };
  if (res.status !== 200) return { error: PAIR_WORDS.notPanel(host) };
  let a;
  try {
    // Only MAX_ANSWER bytes are read: a longer answer is cut there and is then no JSON.
    a = JSON.parse(await readCapped(res, MAX_ANSWER));
  } catch {
    return { error: PAIR_WORDS.notPanel(host) };
  }
  const token = a && typeof a.token === 'string' ? a.token : '';
  if (token.length < 16 || token.length > 4096 || !/^[\x21-\x7e]+$/.test(token)) return { error: PAIR_WORDS.notPanel(host) };
  const expires = timeOf(a.expiresAt ?? a.expires);
  return { token, expires: expires && expires > now ? expires : null, reach: reachOf(a) };
}

/** Is a linked connector's key ending? 'ended', 'soon' (within seven days) or null. */
export function renewDue(link, now = Date.now()) {
  const t = link && Number.isFinite(link.expires) ? link.expires : null;
  if (!t) return null;
  if (now >= t) return 'ended';
  return t - now <= RENEW_MS ? 'soon' : null;
}
