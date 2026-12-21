// Connectors: what the Connectors page lists and what Hoprig gives a coding tool at a chat's start. A connector is
// "something outside the project your coding tool can use" (an MCP server, in the tools' own words). This file holds
// the frozen words and the one shape every part of src/connectors/ speaks; it reads and writes nothing.
//
// A listed connector (GET /api/connectors → connectors[]):
//   { name, title, for, kind: 'program' | 'address', runs: { command } | { address }, host,
//     source: { how, package, version, repo, reviewed },   how: one of HOW
//     held: 'hoprig' | 'tool' | 'project' | 'own',          whose list it is in (own: Hoprig's own tool servers)
//     tools: ['claude'], scope: 'all' | 'project', offHere, state (one of STATE), error: { at, text } | null,
//     brings: { tools, tokens, how: 'measured' | 'estimated' | null, at, names: [{ name, what }] },
//     secret: 'none' | 'key' | 'signin', signedIn, added: { at, by: 'you' | 'outside' }, fresh,
//     can: { test, signin, switch, remove, move, link? }, link?: { expires, ends: 'soon' | 'ended' | null, reach } }
//   (link: linked with a panel's one-time code, pair.mjs; its key ends on `expires`; from seven days before, `ends`
//   puts the row under Needs you with RENEW_WORD, whatever its state)
// A definition as Hoprig keeps it (connectors.json, no secret):
//   { name, kind, command, args, url, transport, secrets: [{ name, header, prefix } | { name, env }], scope, off: [] }

/** A connector's name: part of every tool's name the coding tool gives it (mcp__<name>__<tool>). */
export const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

/** The hosting panels Hoprig reads (hosting.mjs): a catalog entry's `panel`. */
export const PANELS = Object.freeze(['sixpanel']);

/** The states a row ends with, in the page's words. */
export const STATE = Object.freeze({
  works: 'Works',
  signin: 'Needs a sign-in',
  key: 'Needs its key',
  failed: 'Failed',
  untested: 'Not tested yet',
  off: 'Off here',
  waiting: 'Waiting for your yes',
  fresh: 'New',
});
/** The word of a row linked with a panel's code whose key ends within seven days, or ended (its `link.ends`). */
export const RENEW_WORD = 'Needs a new code';

/** What a connector is: a program on this computer, or an address on the internet. */
export const KIND = Object.freeze({ program: 'A program on this computer', address: 'An address on the internet' });

/** Where a connector came from. */
export const HOW = Object.freeze(['catalog', 'yours', 'registry', 'typed', 'pasted', 'claude-user', 'claude-local', 'project-file', 'opencode', 'tool', 'hoprig']);

const HELD = ['hoprig', 'tool', 'project', 'own'];
const SECRET = ['none', 'key', 'signin'];
const cap = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n) : null);
const num = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const one = (v, list, dflt) => (list.includes(v) ? v : dflt);

/**
 * A listed connector as the page may show it: every field of the shape above, each of its own type, text capped
 * (a name 80, a sentence 300), control characters gone; anything else dropped. Null when it has no valid name.
 */
export function cleanConnector(v) {
  if (!v || typeof v !== 'object' || typeof v.name !== 'string' || !v.name || v.name.length > 80) return null;
  const kind = one(v.kind, Object.keys(KIND), 'program');
  const runs = v.runs && typeof v.runs === 'object' ? v.runs : {};
  const src = v.source && typeof v.source === 'object' ? v.source : {};
  const brings = v.brings && typeof v.brings === 'object' ? v.brings : {};
  const can = v.can && typeof v.can === 'object' ? v.can : {};
  const added = v.added && typeof v.added === 'object' ? v.added : {};
  return {
    name: cap(v.name, 80),
    title: cap(v.title, 80) || cap(v.name, 80),
    for: cap(v.for, 300),
    kind,
    runs: kind === 'address' ? { address: cap(runs.address, 2000) } : { command: cap(runs.command, 2000) },
    host: cap(v.host, 200),
    source: { how: one(src.how, HOW, 'typed'), package: cap(src.package, 200), version: cap(src.version, 80), repo: cap(src.repo, 200), reviewed: cap(src.reviewed, 40) },
    held: one(v.held, HELD, 'hoprig'),
    tools: Array.isArray(v.tools) ? v.tools.filter((t) => t === 'claude' || t === 'opencode') : ['claude'],
    scope: v.scope === 'project' ? 'project' : 'all',
    offHere: v.offHere === true,
    state: one(v.state, Object.keys(STATE), 'untested'),
    error: v.error && typeof v.error === 'object' && typeof v.error.text === 'string' ? { at: num(v.error.at), text: cap(v.error.text, 300) } : null,
    brings: {
      tools: num(brings.tools),
      tokens: num(brings.tokens),
      how: one(brings.how, ['measured', 'estimated'], null),
      at: num(brings.at),
      names: (Array.isArray(brings.names) ? brings.names : []).slice(0, 200).filter((t) => t && typeof t.name === 'string').map((t) => ({ name: cap(t.name, 80), what: cap(t.what, 300) })),
    },
    secret: one(v.secret, SECRET, 'none'),
    signedIn: v.signedIn === true,
    added: { at: num(added.at), by: added.by === 'outside' ? 'outside' : 'you' },
    fresh: v.fresh === true,
    can: { test: can.test === true, signin: can.signin === true, switch: can.switch === true, remove: can.remove === true, move: can.move === true, ...(can.link === true ? { link: true } : {}) },
    ...(v.link && typeof v.link === 'object' ? { link: { expires: num(v.link.expires), ends: one(v.link.ends, ['soon', 'ended'], null), reach: cap(v.link.reach, 200) || '' } } : {}),
  };
}
