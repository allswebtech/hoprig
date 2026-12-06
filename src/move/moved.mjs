// The old computer A after a move (docs/MOVE.md): "moved mode", the sealed backup for seven days, and the way back.
//   movedTo { label, id, at, epoch } is in config.json, so it survives a restart. From then on every hub act of this
//   computer (a session, a chat, a schedule, Auto mode's switch, a provider's use, the relay of a command to another
//   computer) is refused with one sentence (refuseIfMoved); its scheduler does not run (movedMode in the tick).
//   The providers, the gateway's data and a login file that was moved with its switch go into ONE backup, sealed to
//   this computer's own key (transferkeys.mjs, the same sealed message), and are removed from their places. The backup
//   is deleted after 7 days (sweepBackup); only the owner's own page restores it, after he types N's name.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, saveConfig } from '../config.mjs';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { thisComputer } from '../workspace/computer.mjs';
import { logLeg } from '../workspace/credmove.mjs';
import { ensureKeys, parsePublic, publicKeys } from '../workspace/transferkeys.mjs';
import { gather } from './bundle.mjs';
import { movedMode } from './mode.mjs';
import { PART_BYTES, checkParts, containerWriter, openPart, partChunks, readContainer, sealParts } from './parts.mjs';
import { mkParents, placeOf } from './place.mjs';
import { bump } from './swapped.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code, details: { code } } : {}) });

export const BACKUP_DAYS = 7;
const DAY = 24 * 3600_000;
export const backupDir = () => path.join(stateDir(), 'move-backup');
const metaFile = () => path.join(backupDir(), 'backup.json');
const binFile = () => path.join(backupDir(), 'backup.bin');
const OWN_AGE = (BACKUP_DAYS + 2) * DAY;

// ---- the mode (mode.mjs: small, so the automations can ask it without loading the rest) ----
export { MOVED_REFUSES, movedGate, movedMode, movedWords, refuseIfMoved } from './mode.mjs';

// ---- the sealed backup ----

/** The own keys of this computer as the sealed message wants them. */
function self() {
  const c = thisComputer();
  if (!c.label || !c.id) throw fail(409, 'this computer has no label in the workspace yet');
  ensureKeys();
  const k = publicKeys();
  return { me: { label: c.label, id: c.id }, to: { label: c.label, id: c.id, x25519: parsePublic('x25519', k.x25519) }, ed: parsePublic('ed25519', k.ed25519) };
}

/** Seal the moving files to this computer's own key: one file of length-prefixed sealed parts. → { n, bytes } */
async function sealBackup(files, now) {
  const { me, to } = self();
  fs.mkdirSync(backupDir(), { recursive: true, mode: 0o700 });
  fs.chmodSync(backupDir(), 0o700);
  const tmp = path.join(backupDir(), `bundle-${crypto.randomBytes(4).toString('hex')}.tmp`);
  const w = containerWriter(tmp);
  try {
    for (const f of files) w.add(f.g, f.p, f.data ? f.data : { file: f.file }, f.mode);
  } catch (e) {
    w.abort();
    throw e;
  }
  const { size, sha } = w.end();
  const out = fs.openSync(binFile(), 'w', 0o600);
  let n = 0;
  try {
    for await (const part of sealParts({ file: tmp, size, sha, me, to, nonce: crypto.randomBytes(16).toString('hex'), now })) {
      const head = Buffer.alloc(4);
      head.writeUInt32BE(part.sealed.length);
      fs.writeSync(out, head);
      fs.writeSync(out, part.sealed);
      n = part.n;
    }
  } finally {
    fs.closeSync(out);
    fs.rmSync(tmp, { force: true });
  }
  fs.chmodSync(binFile(), 0o600);
  return { n, bytes: size };
}

/** The sealed parts of the backup as a list. */
function backupParts() {
  const buf = fs.readFileSync(binFile());
  const out = [];
  for (let i = 0; i < buf.length;) {
    const len = buf.readUInt32BE(i);
    out.push(buf.subarray(i + 4, i + 4 + len));
    i += 4 + len;
  }
  return out;
}

const readMeta = () => {
  try {
    return JSON.parse(fs.readFileSync(metaFile(), 'utf8'));
  } catch {
    return null;
  }
};
const writeMeta = (m) => {
  const tmp = `${metaFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(m)}\n`, { mode: 0o600 });
  replaceFile(tmp, metaFile());
};

/**
 * A stop inside enterMoved, after the mark and before the sealed backup: nothing was removed yet (removal comes only after
 * the backup's meta file is written, the last thing the backup makes), so the mark goes and this computer is the hub.
 * → true when the mark was cleared. The caller says there is a move still on the way and that it is not handed over.
 */
export function healMark() {
  if (!movedMode() || readMeta()) return false;
  saveConfig({ movedTo: undefined });
  fs.rmSync(backupDir(), { recursive: true, force: true });
  logLeg({ leg: 'move-mark-cleared' });
  return true;
}

/** What the removal after the backup takes away: the files, and whether the gateways added by address go. */
const removalOf = (files) => ({ files: files.filter((f) => f.file && !(f.g === 'providers' && f.p === 'gateways.json')).map((f) => f.file), gateways: files.some((f) => f.g === 'providers' && f.p === 'gateways.json') });

/**
 * A stop inside enterMoved after the sealed backup and before the end of the removal: the providers would stay on disk of a
 * computer that is no longer the hub. At start the removal is finished from the backup's record. -> true when it did.
 */
export function healRemoval() {
  const m = readMeta();
  if (!movedMode() || !m || !m.removing) return false;
  for (const f of Array.isArray(m.removing.files) ? m.removing.files : []) fs.rmSync(f, { force: true });
  if (m.removing.gateways) saveConfig({ gateways: undefined });
  const { removing: _done, ...rest } = m;
  writeMeta(rest);
  logLeg({ leg: 'move-removal-finished' });
  return true;
}

/** The backup deleted when its seven days are over. → true when it was deleted now */
export function sweepBackup(now = Date.now()) {
  const m = readMeta();
  if (!m || now < m.expires) return false;
  fs.rmSync(backupDir(), { recursive: true, force: true });
  logLeg({ leg: 'move-backup-expired' });
  return true;
}

/** { label, at, daysLeft, last: the last day (the page says so a day before) } or null. */
export function backupState(now = Date.now()) {
  sweepBackup(now);
  const m = readMeta();
  if (!m) return null;
  const left = Math.max(0, Math.ceil((m.expires - now) / DAY));
  return { to: m.to, at: m.at, daysLeft: left, lastDay: left <= 1, bytes: m.bytes };
}

// ---- entering moved mode ----

/**
 * A hands over. `to`: { label, id }, `epoch`. `signIn`: the login files were part of the move (they go too, WITHOUT the
 * maker's sign-out). `gw`: { folder(), stop(), autostartOff() }; `stopPublic()`. Order: the mark first (every refusal is
 * on from that moment), then the sealed backup (verified by opening it), then the removal; a backup that cannot be
 * made takes the mark away again and removes nothing.
 */
export async function enterMoved({ to, epoch, signIn = false, back = false, gw = {}, stopPublic = async () => {}, dir, projects, now = Date.now(), run } = {}) {
  if (movedMode()) return movedMode();
  // back: this computer handed Hoprig back to the hub it came from; it holds no back right there, so it has no undo.
  const marker = { label: to.label, id: to.id, at: now, epoch: Number(epoch) || 1, ...(back === true ? { back: true } : {}) };
  saveConfig({ movedTo: marker });
  let files;
  try {
    if (gw.stop) await gw.stop();
    const g = await gather({ dir, projects, options: { signIn, conversations: false, credentials: false }, gw, run, home: os.homedir() });
    // The chats went with the move: their list, the archived ones, the names given here and their turns (chat-turns) are
    // sealed with the providers (Restore here brings them back) and removed.
    files = g.files.filter((f) => f.g === 'providers' || f.g === 'gateway' || f.g === 'signin' || (f.g === 'records' && (['state/chats.json', 'state/chat-archived.json', 'state/session-names.json'].includes(f.p) || f.p.startsWith('state/chat-turns/'))));
    const r = await sealBackup(files, now);
    // The backup must open before anything is removed.
    const { me, ed } = self();
    const parts = backupParts();
    checkParts({ get: (i) => parts[i] || null, n: parts.length, me, now, peerOf: () => ed });
    // The record says what is still to be removed until the removal is over: a kill in between is finished at start (healRemoval).
    writeMeta({ v: 1, to: to.label, toId: to.id, at: now, expires: now + BACKUP_DAYS * DAY, n: r.n, bytes: r.bytes, removing: removalOf(files) });
  } catch (e) {
    saveConfig({ movedTo: undefined });
    fs.rmSync(backupDir(), { recursive: true, force: true });
    throw fail(e.status || 500, `the move could not be finished here: ${String(e.message || e).slice(0, 160)}`, e.code || 'backup');
  }
  // removed from their places
  let gateways = false;
  for (const f of files) {
    if (f.g === 'providers' && f.p === 'gateways.json') {
      gateways = true;
      continue;
    }
    if (f.file) {
      try {
        fs.rmSync(f.file, { force: true });
      } catch {
        /* a file that is gone */
      }
    }
  }
  if (gateways) saveConfig({ gateways: undefined });
  bump(); // the running chat feature reads its list again: the chats that went leave it
  const { removing: _done, ...meta } = readMeta() || {};
  writeMeta(meta);
  try {
    if (gw.autostartOff) await gw.autostartOff();
    await stopPublic();
  } catch {
    /* the page shows what still runs */
  }
  logLeg({ leg: 'move-handover', to: to.label, files: files.length });
  return marker;
}

// ---- the way back ----

/**
 * This computer is the hub again: nothing of the hand-over may go on. The notices still in its outbox stop, and what it made
 * when it followed the new computer (its joined entry, that token, the hub it follows) goes.
 */
export async function dropFollowing(m) {
  try {
    (await import('../machines/follow.mjs')).clearOutbox();
    const J = await import('../machines/join.mjs');
    const T = await import('../machines/tokens.mjs');
    const mine = J.loadJoined().filter((h) => h.hubLabel === m.label);
    if (mine.length) J.saveJoined(J.loadJoined().filter((h) => !mine.includes(h)));
    for (const h of mine) T.revokeToken(h.tokenId, { log: false });
    const f = loadConfig().follow;
    if (f && f.hub && f.hub.label === m.label) saveConfig({ follow: { ...f, hub: null } });
  } catch {
    /* the outbox is stopped first: what is left is shown on the page */
  }
}

/** Put the backup back (N is lost). `typed`: N's name as the owner typed it. */
export async function restoreBackup({ typed, dir, gw = {}, now = Date.now(), home = os.homedir() } = {}) {
  const m = movedMode();
  if (!m) throw fail(409, 'this computer is the hub: there is nothing to undo', 'not-moved');
  if (typed !== m.label) throw fail(400, `type ${m.label} to undo the move`, 'type-name');
  sweepBackup(now);
  const meta = readMeta();
  if (!meta) throw fail(410, 'the backup is gone (it is kept for seven days): link your computers again with a code, or move Hoprig back from the new computer', 'gone');
  const { me, ed } = self();
  const parts = backupParts();
  checkParts({ get: (i) => parts[i] || null, n: parts.length, me, now, peerOf: () => ed });
  if (gw.stop) await gw.stop();
  let gatewayData = false;
  await readContainer(partChunks({ get: (i) => parts[i], n: parts.length, me, now, peerOf: () => ed }), (h) => {
    const at = placeOf(h.g, h.p, { dir, home, from: home, to: home });
    if (at.kind === 'gateway') {
      gatewayData = true;
      const abs = path.join(gw.folder(), ...h.p.split('/'));
      mkParents(abs);
      const fd = fs.openSync(abs, 'w', 0o600);
      return { write: (b) => fs.writeSync(fd, b), end: () => fs.closeSync(fd) };
    }
    if (at.kind === 'gateways') {
      const chunks = [];
      return { write: (b) => chunks.push(Buffer.from(b)), end: () => saveConfig({ gateways: JSON.parse(Buffer.concat(chunks).toString('utf8')) }) };
    }
    if (at.kind !== 'file') return null;
    mkParents(at.abs);
    const fd = fs.openSync(at.abs, 'w', 0o600);
    return { write: (b) => fs.writeSync(fd, b), end: () => fs.closeSync(fd) };
  });
  saveConfig({ movedTo: undefined });
  bump(); // the chats of the backup are read again by the running chat feature
  await dropFollowing(m);
  fs.rmSync(backupDir(), { recursive: true, force: true });
  try {
    if (gatewayData && gw.start) await gw.start();
  } catch {
    /* the page shows the gateway's own state */
  }
  logLeg({ leg: 'move-restore', from: m.label });
  return { ok: true, relink: true };
}

export { PART_BYTES, openPart };
