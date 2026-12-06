// The receiving side of a move, up to the confirm card (docs/MOVE.md). On the new computer N:
//   expect()      the one-time number of this move (kind 'move'), N's public keys; for the present hub's token only
//   receivePart() one sealed part: opened in memory at once (receiver, the sender's signature against the pin of the AI
//                 brain, age, the one-time number, index); kept SEALED, as it came, in <state>/move-in/parts
//   finish()      when every part is here: ALL are opened again and checked together (indexes, size, SHA-256 of the
//                 whole) and only then is the bundle written, to <state>/move-in/stage (600 in 700), never through a
//                 link and never to a place of the real state. N's own state is copied to <state>/move-kept/kept-DATE
//                 for what the confirm will replace; the card says what would come.
//   discard()     everything of this move on N is removed; N's own state was never touched, so it is what it was
// Nothing here changes N's providers, settings, schedules or gateway: that is confirm.mjs, on the owner's press.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { thisComputer } from '../workspace/computer.mjs';
import { checkNonce, issueNonce, logLeg, useNonce } from '../workspace/credmove.mjs';
import { ensureKeys, publicKeys } from '../workspace/transferkeys.mjs';
import { cleanLabel } from '../workspace/computer.mjs';
import { voidOpenGrants } from '../machines/grants.mjs';
import { expectFollowers } from '../machines/follow.mjs';
import { rollbackKept, swapping } from './kept.mjs';
import { allowedEntry } from './place.mjs';
import { GROUPS, MAX_TOTAL, PART_BYTES, checkParts, openPart, partChunks, readContainer } from './parts.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code, details: { code } } : {}) });

/** How long a staged move waits for the owner's press on N. */
export const STAGE_MS = 60 * 60_000;
const NONCE_MS = 60 * 60_000;

export const inDir = () => path.join(stateDir(), 'move-in');
export const partsDir = () => path.join(inDir(), 'parts');
export const stageDir = () => path.join(inDir(), 'stage');
const stateFile = () => path.join(inDir(), 'state.json');

function ownerDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
}
function writeOwnerOnly(file, data) {
  ownerDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  replaceFile(tmp, file);
}

export function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    return s && typeof s === 'object' ? s : null;
  } catch {
    return null;
  }
}
export const writeState = (s) => writeOwnerOnly(stateFile(), `${JSON.stringify(s, null, 2)}\n`);

/** Remove everything of an incoming move (not the kept copy). */
export function clearIncoming() {
  fs.rmSync(inDir(), { recursive: true, force: true });
}

/**
 * A swap that was cut (the dashboard stopped after the old computer handed over): no confirm of this process owns the
 * confirming state, so the kept files are put back and the move is waiting again, as it was before the press.
 */
function healCut() {
  const s = readState();
  if (!s || s.status !== 'confirming' || swapping()) return s;
  if (s.kept) rollbackKept(s.kept);
  const { kept, handed, ...rest } = s;
  void kept;
  void handed;
  writeState({ ...rest, status: 'staged' });
  // the old computer may take its state back: it must not move the linked computers to this one, nor are they waited for
  expectFollowers({ computers: [], epoch: 0 });
  voidOpenGrants();
  logLeg({ leg: 'move-confirm', from: s.from, result: 'cut', why: 'restored' });
  return readState();
}

/** A move that waited too long is cleared. → the state, or null */
export function liveState(now = Date.now()) {
  const s = healCut();
  if (s && now - s.at > STAGE_MS && s.status !== 'confirming') {
    clearIncoming();
    return null;
  }
  return s;
}

const me = () => {
  const m = thisComputer();
  if (!m.label || !m.id) throw fail(409, 'this computer has no label in the workspace yet: give it one first (hoprig workspace label)');
  return m;
};

/** What N refuses before it takes a move at all. */
export function mayReceive(c = thisComputer(), cfg = {}) {
  if (c.notMine) throw fail(403, 'this computer is marked as not yours: a move of Hoprig never goes to such a computer', 'not-own');
  if (cfg.movedTo) throw fail(409, `Hoprig moved to ${cfg.movedTo.label}. This computer is no longer your hub: undo that first.`, 'moved');
}

/** The receiver's one-time number and public keys. `publish`: writes this computer's file in the brain. */
export async function expect({ from = null, now = Date.now(), publish = async () => {}, cfg = {} } = {}) {
  const c = me();
  mayReceive(c, cfg);
  const k = ensureKeys();
  await publish();
  const f = from ? cleanLabel(from) : null;
  const n = issueNonce({ from: f, now, kind: 'move', ms: NONCE_MS });
  logLeg({ leg: 'move-expect', ...(f ? { from: f } : {}) });
  return { ...n, label: c.label, id: c.id, keys: k };
}

const partFile = (i) => path.join(partsDir(), `${i}.sealed`);

/**
 * One sealed part. `dir`: the workspace folder (the brain's computers' files hold the sender's pinned key). When the
 * last one is in, the whole is checked and staged (finish). → { ok, got, n, staged? }
 */
export async function receivePart({ sealed, dir, now = Date.now(), tokenId = null, cfg = {} }) {
  if (!Buffer.isBuffer(sealed) || !sealed.length || sealed.length > PART_BYTES + 64 * 1024) throw fail(400, 'there is no sealed part, or it is too large');
  const c = me();
  mayReceive(c, cfg);
  ensureKeys();
  const p = openPart(sealed, { me: { label: c.label, id: c.id }, dir, now });
  const h = p.header;
  checkNonce(h.nonce, { from: h.from, now, kind: 'move' });
  let s = readState();
  if (s && s.status !== 'receiving') throw fail(409, 'a move is waiting here already: press Make this my hub, or Discard it first', 'busy');
  if (s && (s.nonce !== h.nonce || s.from !== h.from || s.fromId !== h.fromId || s.n !== p.scope.n || s.size !== p.scope.size || s.sha !== p.scope.sha)) throw fail(403, 'this part is not of the move that started here', 'mixed');
  if (!s) {
    s = { v: 1, status: 'receiving', from: h.from, fromId: h.fromId, nonce: h.nonce, n: p.scope.n, size: p.scope.size, sha: p.scope.sha, got: [], at: now, tokenId };
    ownerDir(partsDir());
  }
  writeOwnerOnly(partFile(p.scope.i), sealed);
  s.got = [...new Set([...s.got, p.scope.i])].sort((a, b) => a - b);
  writeState(s);
  if (s.got.length < s.n) return { ok: true, got: s.got.length, n: s.n };
  return { ok: true, got: s.got.length, n: s.n, staged: await finish({ dir, now, cfg }) };
}

/** Counts of the stage for the card: names and numbers only. */
function cardOf(stage) {
  const read = (rel) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(stage, ...rel.split('/')), 'utf8'));
    } catch {
      return null;
    }
  };
  const count = (rel, re) => {
    try {
      return fs.readdirSync(path.join(stage, ...rel.split('/'))).filter((n) => re.test(n)).length;
    } catch {
      return 0;
    }
  };
  const meta = read('settings/meta.json') || {};
  const settings = read('settings/config.json') || {};
  const list = settings.automation && settings.automation.schedules && Array.isArray(settings.automation.schedules.list) ? settings.automation.schedules.list : [];
  const links = read('links/links.json');
  const gw = meta.gateway && typeof meta.gateway === 'object' ? meta.gateway : null;
  return { providers: count('providers/profiles', /\.env$/), gatewayAccounts: gw ? gw.accounts : null, schedules: list.length, links: Array.isArray(links) ? links.length : 0, from: meta.label || null };
}

/** The sentence of the confirm card (no value, only counts). */
export function cardWords(card, from) {
  const bits = [`${card.providers} ${card.providers === 1 ? 'provider' : 'providers'}`];
  if (card.gatewayAccounts !== null && card.gatewayAccounts !== undefined) bits.push(`the gateway with ${card.gatewayAccounts} ${card.gatewayAccounts === 1 ? 'account' : 'accounts'}`);
  bits.push(`${card.schedules} ${card.schedules === 1 ? 'schedule' : 'schedules'}`);
  bits.push(`the links to ${card.links} ${card.links === 1 ? 'computer' : 'computers'}`);
  const last = bits.pop();
  return `Make this computer your hub? It gets ${from}'s ${bits.join(', ')} and ${last}. ${from} stops being your hub.`;
}

/** Check the whole, then write the stage. → the card. */
export async function finish({ dir, now = Date.now(), cfg = {} }) {
  const s = readState();
  if (!s || s.status !== 'receiving' || s.got.length < s.n) throw fail(409, 'there is no complete move here', 'missing');
  const c = me();
  const meId = { label: c.label, id: c.id };
  const get = (i) => {
    try {
      return fs.readFileSync(partFile(i));
    } catch {
      return null;
    }
  };
  try {
    // Every part, opened in memory: receiver, signature, indexes, the size and the SHA-256 of the whole. Nothing is written yet.
    checkParts({ get, n: s.n, me: meId, dir, now });
    checkNonce(s.nonce, { from: s.from, now, kind: 'move' });
    mayReceive(c, cfg);
  } catch (e) {
    clearIncoming();
    logLeg({ leg: 'move-receive', from: s.from, result: 'refused', why: e.code || 'error' });
    throw e;
  }
  useNonce(s.nonce, { from: s.from, now, kind: 'move' });
  fs.rmSync(stageDir(), { recursive: true, force: true });
  ownerDir(stageDir());
  const made = new Set();
  try {
    await readContainer(partChunks({ get, n: s.n, me: meId, dir, now }), (h) => {
      // The sender decides nothing here: only the places a move writes to are taken, whatever the bundle says.
      if (!allowedEntry(h.g, h.p)) throw fail(400, 'the bundle holds a file that a move never carries; nothing was written', 'bundle');
      const rel = [h.g, ...h.p.split('/')];
      const dest = path.join(stageDir(), ...rel);
      let cur = stageDir();
      for (const seg of rel.slice(0, -1)) {
        cur = path.join(cur, seg);
        if (!made.has(cur)) {
          fs.mkdirSync(cur, { recursive: true, mode: 0o700 });
          fs.chmodSync(cur, 0o700);
          made.add(cur);
        }
      }
      const fd = fs.openSync(dest, 'wx', 0o600);
      return { write: (b) => fs.writeSync(fd, b), end: () => fs.closeSync(fd) };
    });
  } catch (e) {
    clearIncoming();
    throw e;
  }
  fs.rmSync(partsDir(), { recursive: true, force: true });
  const card = cardOf(stageDir());
  writeState({ ...s, status: 'staged', card, at: now, stagedAt: now });
  logLeg({ leg: 'move-receive', from: s.from, result: 'staged', providers: card.providers, schedules: card.schedules });
  return { ...card, words: cardWords(card, s.from), from: s.from };
}

/** The state for N's page: what waits, in words and counts. → null when nothing waits */
export function waiting(now = Date.now()) {
  const s = liveState(now);
  if (!s) return null;
  if (s.status === 'receiving') return { status: 'receiving', from: s.from, got: s.got.length, n: s.n };
  return { status: s.status, from: s.from, card: s.card, words: cardWords(s.card, s.from), expires: s.stagedAt + STAGE_MS };
}

/** Discard: the stage and the parts are removed; N's own state was never changed. */
export function discard() {
  const s = healCut();
  if (s && s.status === 'confirming') throw fail(409, 'the move is being confirmed right now', 'busy');
  clearIncoming();
  logLeg({ leg: 'move-discard' });
  return { ok: true, discarded: Boolean(s) };
}

/**
 * The old computer took its move back (it restored its own state): what waits here is dropped, byte for byte, and its grants
 * are void. A confirm that waits for the hand-over is told to stop (`withdrawn`); it puts this computer back as it was.
 * Only the token that sent the move may say it. A move already handed over cannot be withdrawn.
 */
export function withdraw(tokenId) {
  const s = readState();
  if (!s) return { ok: true, withdrawn: false };
  if (s.tokenId && s.tokenId !== tokenId) throw fail(403, 'the withdrawal does not come from the computer that sent the move', 'hub-only');
  if (s.status === 'confirming') {
    if (s.handed === true) throw fail(409, 'the hand-over is done', 'handed');
    writeState({ ...s, withdrawn: true });
    return { ok: true, withdrawn: true };
  }
  clearIncoming();
  expectFollowers({ computers: [], epoch: 0 }); // what a prepare expected and granted goes with the move
  voidOpenGrants();
  logLeg({ leg: 'move-withdrawn' });
  return { ok: true, withdrawn: true };
}

export { GROUPS, MAX_TOTAL, publicKeys };
