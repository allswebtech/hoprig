// The linked computers follow the new hub, when Hoprig moved to another computer (docs/COMPUTERS.md, "When your main
// computer changes").
//
//   old hub A   sends each linked computer B a NOTICE over the channel B already trusts (A's machine token):
//               POST /api/follow/notice { notice, sig }. The notice names the new hub N (label, id, address), the epoch
//               (one higher than the epoch B knows) and N's GRANT for B (grants.mjs). It is signed with A's Ed25519
//               transfer key, freshly at every send.
//   computer B  accepts a notice only when ALL of these hold: it came with the token of B's present hub; A's signature is
//               good against A's key PINNED from the AI brain; the grant's signature is good against N's pinned key; both
//               name this computer's own label and id; the epoch is higher than B's own; the notice is not old. Then B
//               makes a fresh token for N (not stored yet), claims at N with the grant in place of a code, and swaps in ONE
//               write of config.json: N's token in, the old hub's token out (tokens.mjs swapHubToken). At every instant
//               exactly one hub's token works on B. A claim that succeeded at N but was never followed by the write leaves
//               B with A only (N shows B as waiting); the grant is used up, so A asks N for a new one.
//   cannot reach N: B adds N's SSH public key (it came inside the signed grant) to its authorized keys with a mark and
//               waits; N then runs `hoprig machines follow` over SSH, and B makes the swap there (acceptBySsh).
//   A, afterwards  keeps ONE duty (the outbox): to tell the computers that have not followed, whenever it reaches them. In
//               that state (config `movedTo`, store.mjs) relay.mjs sends nothing else to a linked computer. Stop empties
//               the outbox; those computers keep trusting A, which commands nothing, and are linked to N again with a code.
//   N, as the new hub  expects the computers it made grants for (the list `expected`), shows B as waiting until B's claim
//               arrives, and commands B only with the token B made at the swap.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, saveConfig } from '../config.mjs';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { workspaceDir } from '../workspace/layout.mjs';
import { thisComputer } from '../workspace/computer.mjs';
import { ensureKeys, peerKeys, signText, verifyText } from '../workspace/transferkeys.mjs';
import { checkGrant, issueGrant, voidOpenGrants } from './grants.mjs';
import { LINK_HEADER, claimLink, linkTrust } from './link.mjs';
import { dashboardUrl } from './names.mjs';
import { loadJoined, saveJoined } from './join.mjs';
import { callJson } from './relay.mjs';
import { loadMachines, movedTo, putMachine } from './store.mjs';
import { slug, uniqueSlug } from './names.mjs';
import { findJson, runHoprig } from './ssh.mjs';
import { recordHubActivity } from './tokenaudit.mjs';
import { backRight, makeTokenEntry, revokeToken, storedTokens, swapHubToken } from './tokens.mjs';

export const NOTICE_PATH = '/api/follow/notice';
export const NOTICE_DOMAIN = 'follow v1 notice';
/** How old a notice may be when it arrives: A signs a new one at every send. */
export const NOTICE_MAX_AGE_MS = 24 * 3600 * 1000;
const ID_RE = /^[0-9a-f]{32}$/;
const LABEL_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const MARK = 'hoprig-follow';

/** `details` is what the server puts in its answer besides the message, so a page can tell the cases apart. */
const fail = (status, message, code) => Object.assign(new Error(message), { status, code, details: { code } });

// ======================= the state of the duties: <stateDir>/follow.json =======================
// { outbox: [{ name, label, id, grant, epoch, to: { label, id, url, pin? }, at, tries, state }],   (the old hub's duty)
//   expected: [{ label, id, name?, target?, epoch, at }],                                           (the new hub waits for these)
//   pending: { notice, ... },                                                                       (B waits for N by SSH)
//   cancel: [name] }                        (the hub again after a move back: computers still to send follow/cancel)

const dutyFile = () => path.join(stateDir(), 'follow.json');
function readDuty() {
  try {
    const d = JSON.parse(fs.readFileSync(dutyFile(), 'utf8'));
    return { outbox: Array.isArray(d.outbox) ? d.outbox : [], expected: Array.isArray(d.expected) ? d.expected : [], pending: d.pending && typeof d.pending === 'object' ? d.pending : null, stopped: d.stopped === true, cancel: Array.isArray(d.cancel) ? d.cancel.filter((x) => typeof x === 'string') : [] };
  } catch {
    return { outbox: [], expected: [], pending: null, stopped: false, cancel: [] };
  }
}
function writeDuty(d) {
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const tmp = `${dutyFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(d), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  replaceFile(tmp, dutyFile());
}
const update = (fn) => {
  const d = readDuty();
  fn(d);
  writeDuty(d);
  return d;
};

/** This computer's epoch: the epoch of the hub it follows. 0 before any move. */
export const epochOf = () => {
  try {
    const e = loadConfig().follow;
    return e && Number.isInteger(e.epoch) && e.epoch >= 0 ? e.epoch : 0;
  } catch {
    return 0;
  }
};
const hubOf = () => {
  try {
    const h = loadConfig().follow && loadConfig().follow.hub;
    return h && LABEL_RE.test(String(h.label)) && ID_RE.test(String(h.id)) ? { label: h.label, id: h.id } : null;
  } catch {
    return null;
  }
};

/** Is this stored token the present hub's? A token marked as a hub's (SSH, a pairing code), or the one of a hub this computer joined. */
export const isHubToken = (entry) => !!entry && (entry.hub === true || loadJoined().some((h) => h.tokenId === entry.id));

// ======================= the notice =======================

/** Sign a notice for the computer `target` ({ label, id }), from this computer (the old hub). → { notice, sig } */
export function makeNotice({ to, target, epoch, grant, now = Date.now() }) {
  const me = thisComputer();
  if (!me.label || !me.id) throw fail(409, 'this computer has no label in the workspace yet', 'label-none');
  ensureKeys();
  const payload = { v: 1, kind: 'follow', from: { label: me.label, id: me.id }, to: { label: to.label, id: to.id, url: to.url, ...(to.pin ? { pin: to.pin } : {}) }, for: { label: target.label, id: target.id }, epoch, grant, at: now };
  const notice = JSON.stringify(payload);
  return { notice, sig: signText(NOTICE_DOMAIN, notice) };
}

function shapeOf(body) {
  if (!body || typeof body.notice !== 'string' || typeof body.sig !== 'string' || body.notice.length > 8000) throw fail(400, 'that is not a notice', 'notice-shape');
  let p;
  try {
    p = JSON.parse(body.notice);
  } catch {
    throw fail(400, 'that is not a notice', 'notice-shape');
  }
  const idl = (x) => x && LABEL_RE.test(String(x.label)) && ID_RE.test(String(x.id));
  const url = p && p.to && typeof p.to.url === 'string' ? dashboardUrl(p.to.url) : null;
  if (!p || p.v !== 1 || p.kind !== 'follow' || !idl(p.from) || !idl(p.to) || !idl(p.for) || !url || !Number.isInteger(p.epoch) || p.epoch < 1 || typeof p.grant !== 'string' || !Number.isFinite(p.at)) throw fail(400, 'that is not a notice', 'notice-shape');
  return { ...p, to: { ...p.to, url } };
}

/**
 * Everything a computer checks before it moves one step (see the top). Throws; changes nothing. → the notice's payload
 * and the grant's.
 */
export function checkNotice(body, { dir = workspaceDir(), now = Date.now() } = {}) {
  const p = shapeOf(body);
  const me = thisComputer();
  if (!me.label || !me.id) throw fail(409, 'this computer has no label in the workspace yet', 'label-none');
  if (p.for.label !== me.label || p.for.id !== me.id) throw fail(403, 'this notice is for another computer', 'notice-target');
  const known = hubOf();
  if (known && (known.label !== p.from.label || known.id !== p.from.id)) throw fail(403, 'this notice is not from the main computer this computer follows', 'notice-hub');
  const a = peerKeys({ label: p.from.label, dir }); // the AI brain's key, pinned: never one that came over the link
  if (a.id !== p.from.id) throw fail(403, 'the id of the sender is not the one in your AI brain', 'notice-signature');
  if (!verifyText(NOTICE_DOMAIN, body.notice, body.sig, a.ed25519)) throw fail(403, 'the notice is not signed by the main computer', 'notice-signature');
  if (Math.abs(now - p.at) > NOTICE_MAX_AGE_MS) throw fail(403, 'the notice is too old', 'notice-old');
  if (p.epoch <= epochOf()) throw fail(409, 'this computer already follows a main computer of that time or a later one', 'notice-epoch');
  const n = peerKeys({ label: p.to.label, dir });
  if (n.id !== p.to.id) throw fail(403, 'the id of the new main computer is not the one in your AI brain', 'grant');
  const g = checkGrant(p.grant, { hub: p.to, hubKey: n.ed25519, me, epoch: p.epoch, now });
  return { notice: p, grant: g };
}

// ======================= the computer that follows =======================

/** The default claim: B dials N's address with the grant in place of a code. → the joined entry. */
export const claimByGrant = ({ to, grant, me, made, now }) => claimLink(to.url, null, { grant, made, follow: { label: me.label, id: me.id }, fingerprint: to.pin || null, now: () => now });

/**
 * Follow the new hub named by a checked notice. `callerTokenId`: the token the notice came with (the old hub's), which goes
 * out in the swap. `claim`, `beforeSwap`, `addSshKey`: seams for tests. → { following: true, hub } or { waiting: 'ssh' }.
 */
export async function applyNotice(body, { callerTokenId, dir = workspaceDir(), now = Date.now(), claim = claimByGrant, beforeSwap = null, addSshKey = addAuthorizedKey, self = false } = {}) {
  const { notice: p, grant } = checkNotice(body, { dir, now });
  const me = thisComputer();
  const caller = storedTokens().find((t) => t.id === callerTokenId);
  // `self`: the old hub follows the new one by a notice it signed for itself (followwire handOverTo): no caller, the hub's own.
  const made = makeTokenEntry(p.to.label, { now, hub: !!(caller && caller.hub === true) || self === true });
  let entry;
  try {
    entry = await claim({ to: p.to, grant: p.grant, me, made, now });
  } catch (e) {
    // N cannot be reached from here: let N in by SSH (its key is in the signed grant) and wait for it.
    if (grant.ssh && ((caller && caller.hub === true) || self === true) && (e.code === 'offline' || e.code === 'timeout' || e.code === 'insecure')) {
      addSshKey(grant.ssh);
      update((d) => {
        d.pending = { notice: p, callerTokenId, hub: made.entry.hub === true, at: now };
      });
      recordHubActivity(`${p.to.label} cannot be reached from this computer: its key was allowed, it follows over SSH`);
      return { waiting: 'ssh', hub: p.to.label };
    }
    throw fail(e.status && e.status < 500 ? e.status : 502, e.message, e.code || 'claim');
  }
  if (beforeSwap) await beforeSwap({ made, entry });
  swap({ made, entry, p, callerTokenId, now });
  recordHubActivity(`Now follows ${p.to.label} as your main computer (it was ${p.from.label})`);
  return { following: true, hub: p.to.label, me: me.label };
}

/**
 * The write. The joined entry goes first: its token is not valid until the next lines, so a stop between them leaves the old
 * hub alone (the next look of the keeper drops an entry whose token is not stored). Then ONE write of config.json.
 */
function swap({ made, entry, p, callerTokenId, now }) {
  const waited = !!readDuty().pending;
  if (entry) saveJoined([...loadJoined().filter((h) => h.id !== entry.id), { ...entry, tokenId: made.id, hubLabel: p.to.label }]);
  swapHubToken({ add: made.entry, removeIds: [callerTokenId].filter(Boolean), patch: { follow: { epoch: p.epoch, hub: { label: p.to.label, id: p.to.id }, at: now } } });
  update((d) => {
    d.pending = null;
  });
  if (waited) removeAuthorizedKeys(); // the key was allowed for the SSH way, which this claim made unnecessary
}

// ---- SSH: the way in for a hub that this computer cannot dial ----

const authorizedFile = () => path.join(os.homedir(), '.ssh', 'authorized_keys');

/** Allow N's SSH key (from the signed grant) here, marked as Hoprig's, once. */
export function addAuthorizedKey(key) {
  const f = authorizedFile();
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  let text = '';
  try {
    text = fs.readFileSync(f, 'utf8');
  } catch {
    /* none yet */
  }
  if (text.split('\n').some((l) => l.includes(key))) return false;
  fs.writeFileSync(f, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${key} ${MARK}\n`, { mode: 0o600 });
  fs.chmodSync(f, 0o600); // sshd refuses a file others may write
  return true;
}

/**
 * POST /api/follow/cancel, from the present hub only (index.mjs HUB_ONLY): it is the hub again after a move back, so what waits
 * here for another hub goes, with the key lines this module allowed for it. → { ok, cancelled }
 */
export function cancelPending() {
  const had = !!readDuty().pending;
  update((d) => {
    d.pending = null;
  });
  removeAuthorizedKeys();
  if (had) recordHubActivity('Your main computer took Hoprig back: what waited for the other one was cancelled');
  return { ok: true, cancelled: had };
}

/** The computers that did not hear follow/cancel yet: the keeper sends it again at each tick. */
export function queueCancels(names) {
  update((d) => {
    d.cancel = [...new Set([...d.cancel, ...names])];
  });
}

/** One round of follow/cancel: done with a computer that answered 200, or 401/403 (it no longer takes this hub's token). */
async function sendCancels({ endpointOf, send = callJson }) {
  const done = [];
  for (const name of readDuty().cancel) {
    const m = loadMachines().find((x) => x.name === name);
    if (!m) {
      done.push(name);
      continue;
    }
    try {
      const r = await send(await endpointOf(m), { machine: m.label || m.name, method: 'POST', path: '/api/follow/cancel', body: {}, token: m.token, timeoutMs: 8000, raw: true });
      if ([200, 401, 403].includes(r.status)) done.push(name);
    } catch {
      /* offline: the next tick */
    }
  }
  update((d) => {
    d.cancel = d.cancel.filter((x) => !done.includes(x));
  });
}

/** Take out the keys this module allowed (only those with its mark). */
export function removeAuthorizedKeys() {
  const f = authorizedFile();
  try {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    const kept = lines.filter((l) => !l.trim().endsWith(` ${MARK}`));
    if (kept.length !== lines.length) {
      fs.writeFileSync(f, kept.join('\n'), { mode: 0o600 });
      fs.chmodSync(f, 0o600);
    }
  } catch {
    /* nothing there */
  }
}

/**
 * `hoprig machines follow --json`, run by the new hub over SSH on a computer that could not dial it: the swap, with a token
 * made here and handed back (the SSH login is its right; the notice was checked when it arrived). → { ok, token, ... }
 */
export function acceptBySsh({ now = Date.now(), dashboard = { host: '127.0.0.1', port: 0 }, beforeSwap = null } = {}) {
  const d = readDuty();
  const pend = d.pending;
  if (!pend || !pend.notice) return { hoprig: 'follow', ok: false, code: 'nothing', message: 'no notice is waiting on this computer' };
  const p = pend.notice;
  if (p.epoch <= epochOf()) return { hoprig: 'follow', ok: false, code: 'notice-epoch', message: 'this computer already follows a main computer of that time or a later one' };
  const made = makeTokenEntry(p.to.label, { now, hub: pend.hub === true });
  if (beforeSwap) beforeSwap({ made });
  swap({ made, entry: null, p, callerTokenId: pend.callerTokenId, now });
  removeAuthorizedKeys();
  recordHubActivity(`Now follows ${p.to.label} as your main computer (it was ${p.from.label}), over SSH`);
  return { hoprig: 'follow', ok: true, token: made.token, tokenId: made.id, host: dashboard.host, port: dashboard.port, label: thisComputer().label };
}

// ======================= the old hub =======================

/**
 * Called by the move when the hand-over starts. `computers`: the linked computers [{ name, label, id }] (name: this hub's
 * name for it; label and id: the brain's), `grants`: { label: grant } made by the new hub, `to`: { label, id, url, pin? }.
 * Writes the outbox; the computers with no label or no grant are returned as `skipped`.
 */
export function handOver({ to, epoch, computers, grants, now = Date.now() }) {
  const skipped = [];
  const box = [];
  for (const c of computers) {
    if (!c || !c.label || !ID_RE.test(String(c.id)) || typeof grants[c.label] !== 'string') skipped.push(c && (c.name || c.label));
    else box.push({ name: c.name, label: c.label, id: c.id, grant: grants[c.label], epoch, to, at: now, tries: 0, state: 'waiting' });
  }
  update((d) => {
    d.outbox = box;
    d.stopped = false;
  });
  return { queued: box.length, skipped };
}

/** The old hub's way to a new grant: N's link-secret route, over the link this computer joined N by. → grant text or null. */
async function askGrant(entry) {
  const to = entry.to;
  const h = loadJoined().find((x) => x.via === 'link' && dashboardUrl(x.url) === to.url);
  if (!h) return null;
  const u = new URL(h.url);
  const ep = { protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80), basePath: u.pathname === '/' ? '' : u.pathname };
  try {
    const r = await callJson(ep, { machine: to.label, method: 'POST', path: '/api/follow/regrant', body: { label: entry.label, id: entry.id }, headers: { [LINK_HEADER]: h.secret }, timeoutMs: 15_000, raw: true, tls: linkTrust(h) });
    return r.status === 200 && r.json && typeof r.json.grant === 'string' ? r.json.grant : null;
  } catch {
    return null;
  }
}

/**
 * One round of the outbox: every computer that has not followed gets a freshly signed notice. `endpointOf(machine)`: where it
 * is reached now (the hub's own). Done with a computer: it answered 200, or no longer accepts this hub's token (it follows
 * already), or it already holds this epoch. A used or old grant is asked for anew from the new hub.
 */
export async function sendNotices({ endpointOf, now = Date.now(), send = callJson } = {}) {
  const d = readDuty();
  const done = [];
  for (const e of d.outbox) {
    const m = loadMachines().find((x) => x.name === e.name);
    if (!m) {
      done.push(e);
      continue;
    }
    let state = 'offline';
    try {
      const ep = await endpointOf(m);
      const body = makeNotice({ to: e.to, target: { label: e.label, id: e.id }, epoch: e.epoch, grant: e.grant, now });
      const r = await send(ep, { machine: m.label || m.name, method: 'POST', path: NOTICE_PATH, body, token: m.token, timeoutMs: 40_000, raw: true });
      const code = r.json && r.json.code;
      if (r.status === 200 && r.json && r.json.following) done.push(e);
      else if (r.status === 200) state = 'ssh';
      else if (r.status === 401 || (r.status === 409 && code === 'notice-epoch')) done.push(e);
      else if (code === 'grant-used' || code === 'grant-old' || code === 'grant') {
        const fresh = await askGrant(e);
        if (fresh) e.grant = fresh;
        state = 'grant';
      } else {
        state = 'refused';
        e.code = typeof code === 'string' ? code.slice(0, 40) : `status-${r.status}`; // the page can say why
      }
    } catch (err) {
      state = err && err.code === 'moved' ? 'waiting' : 'offline';
    }
    e.tries = (e.tries || 0) + 1;
    e.state = state;
    if (state !== 'refused') delete e.code;
  }
  update((cur) => {
    // The outbox as it is now (Stop may have emptied it while this round ran), with this round's marks.
    cur.outbox = cur.outbox.filter((x) => !done.some((y) => y.name === x.name)).map((x) => d.outbox.find((y) => y.name === x.name) || x);
  });
  return { done: done.length, left: readDuty().outbox.length };
}

/** The end of a move back on the old hub: its old outbox goes; what it expects and the grants its prepare made stay. */
export function clearOutbox() {
  update((d) => {
    d.outbox = [];
  });
}

/** Stop: nothing more is sent. The computers keep trusting this one, which commands nothing; link them again with a code. */
export function stopFollowing() {
  const n = readDuty().outbox.length;
  update((d) => {
    d.outbox = [];
    d.expected = [];
    d.stopped = true;
  });
  voidOpenGrants();
  return { stopped: true, cleared: n };
}

// ======================= the new hub =======================

/**
 * On the new hub, when it confirms: a grant for each computer that must follow (`computers`: [{ label, id, name?, target? }]),
 * the list it now expects. → { grants: { label: grant } }
 */
export function expectFollowers({ computers, epoch, ssh = null, from = null, now = Date.now() }) {
  const grants = {};
  const list = [];
  for (const c of computers) {
    if (!c || !LABEL_RE.test(String(c.label)) || !ID_RE.test(String(c.id))) continue;
    grants[c.label] = issueGrant({ to: c, epoch, ssh: c.target ? ssh : null, now }); // only a computer this hub can finish by SSH gets its key
    list.push({ label: c.label, id: c.id, ...(c.name ? { name: c.name } : {}), ...(c.target ? { target: c.target } : {}), ...(c.own === false ? { own: false } : {}), ...(from && LABEL_RE.test(String(from.label)) ? { from: String(from.label) } : {}), epoch, at: now });
  }
  update((d) => {
    d.expected = list;
  });
  return { grants };
}

/** A new grant for a computer this hub expects (it used the first one without finishing). null when it is not expected. */
export function regrantFor({ label, id, ssh = null, asker = null, now = Date.now() }) {
  const e = readDuty().expected.find((x) => x.label === label && x.id === id);
  // Only the computer the move came from may ask, and only if it is marked his own: any other linked computer that knows
  // the label and id (both are in the brain) must not be given a grant to claim as that computer.
  if (!e || !e.from || !asker || asker.own === false || !asker.info || asker.info.workspace !== e.from) return null;
  return issueGrant({ to: e, epoch: e.epoch, ssh, now });
}

/** Is the computer that will follow under this label marked as not his own? (kept from the dry run of the move) */
export const expectedNotOwn = (label) => readDuty().expected.some((x) => x.label === label && x.own === false);

/** The computer's claim arrived: it is no longer expected. */
export const markFollowed = (label) =>
  update((d) => {
    d.expected = d.expected.filter((x) => x.label !== label);
  });

/**
 * On the new hub: finish the computers that could not dial it and let it in by SSH instead (their notice said so). For each
 * expected computer with an SSH target it asks `hoprig machines follow --json` there; the answer holds the token that
 * computer made at its own swap. `run(target)` is the seam (the default is runHoprig over the hub's SSH).
 */
export async function followBySsh({ run, ssh = {}, now = Date.now() } = {}) {
  const go = run || (async (target) => {
    const r = await runHoprig(target, ['machines', 'follow', '--json'], { ...ssh, stdin: '{}' });
    return r.ok ? findJson(r.result.stdout, 'follow') : null;
  });
  let n = 0;
  for (const e of readDuty().expected.filter((x) => x.target)) {
    const r = await go(e.target).catch(() => null);
    if (!r || !r.ok || typeof r.token !== 'string') continue;
    const taken = loadMachines().map((m) => m.name);
    putMachine({ name: e.name || uniqueSlug(slug(e.label), taken), label: e.label, via: 'ssh', target: e.target, remoteHost: String(r.host || '127.0.0.1'), remotePort: r.port, token: r.token, tokenId: r.tokenId, added: now, ...(e.own === false ? { own: false } : {}), info: { workspace: e.label } });
    markFollowed(e.label);
    n++;
  }
  return n;
}

/**
 * On the new hub, at its confirm: this computer is now the hub of epoch `epoch`. The old hub's tokens (`revokeIds`: its own
 * token list here: N is the first to follow) are revoked in the same step. N follows nobody.
 */
export function becomeHub({ epoch, revokeIds = [], back = null, now = Date.now() }) {
  const patch = { follow: { epoch, hub: null, at: now } };
  // The old hub keeps a back right for seven days (tokens.mjs), written in the same step; its other tokens are revoked.
  if (back) backRight({ id: back.id, label: back.label, aid: back.aid, now, patch });
  else saveConfig(patch);
  for (const id of revokeIds) if (!back || id !== back.id) revokeToken(id);
}

// ======================= what the pages show =======================

/**
 * For the Computers page, only while it is so: the old hub's computers that have not followed (keep it on until they do),
 * and the new hub's expected ones (waiting for them). Never a token, a grant or an address.
 */
export function followState() {
  const d = readDuty();
  const moved = movedTo();
  return {
    moved: moved ? { label: moved.label, at: moved.at } : null,
    stopped: d.stopped,
    waiting: d.outbox.map((e) => ({ name: e.name, label: e.label, state: e.state || 'waiting' })),
    expecting: d.expected.map((e) => ({ label: e.label, ...(e.name ? { name: e.name } : {}) })),
    ssh: d.pending ? { hub: d.pending.notice.to.label } : null,
  };
}

/** The new move waits while computers still have to follow this one (they would be left with no hub). */
export function assertNoneToFollow() {
  const n = notFollowed();
  if (n > 0) throw fail(409, `${n} computer${n === 1 ? ' has' : 's have'} not followed this computer yet: keep it on until they do, or press Stop`, 'not-followed');
}

/** How many computers have not followed yet (the leave check and the pages ask). */
export const notFollowed = () => readDuty().outbox.length + readDuty().expected.length;

/**
 * Keep the outbox going: a round now and then while it is not empty. `endpointOf` is the hub's. Returns { stop, tick }.
 * The timer exists only while there is something to send.
 */
export function followKeeper({ endpointOf, ssh = {}, everyMs = 30_000, now = Date.now, send = callJson } = {}) {
  let timer = null;
  const busy = () => {
    const d = readDuty();
    return d.outbox.length > 0 || d.expected.some((x) => x.target) || d.cancel.length > 0;
  };
  const tick = async () => {
    if (!busy()) return stop();
    // The notices are the one duty a moved hub keeps; finishing a computer by SSH is a hub's, so a moved one skips it.
    if (readDuty().outbox.length) await sendNotices({ endpointOf, now: now() }).catch(() => {});
    if (!movedTo() && readDuty().expected.some((x) => x.target)) await followBySsh({ ssh, now: now() }).catch(() => {});
    if (!movedTo() && readDuty().cancel.length) await sendCancels({ endpointOf, send }).catch(() => {});
    if (!busy()) stop();
  };
  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  const start = () => {
    if (timer || !busy()) return;
    timer = setInterval(tick, everyMs);
    timer.unref?.();
  };
  return { start, stop, tick };
}
