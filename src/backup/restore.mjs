// Bringing a backup back (docs/BACKUP.md): first its dry run, then the restore. Both open the whole sealed file and
// check every frame before anything else (seal.mjs); the dry run writes nothing at all.
//
//   lookBackup()     what comes back, what it replaces here, what stays, what the backup left out, the pointers into
//                    git: names, counts and sizes only, never a value
//   restoreBackup()  the files are written to a stage of their own first (600 in 700, only the names a backup carries,
//                    content.mjs allowedBackupEntry), then swapped in the way Move's confirm swaps (src/move/confirm.mjs):
//                    every file that is replaced is kept in <state>/move-kept/kept-DATE (a key folder, as the stage
//                    <state>/backup-in is: a session's tools do not read either; the hourly sweep removes it
//                    after seven days), each step written to that folder's journal, and on any failure what was there is
//                    put back. Settings are taken only for the keys a move carries, rewritten for this home; the chats
//                    are added to this computer's own (mergeRecords). A restore cut by a kill is put back at the next
//                    start of a restore (healRestore).
// This computer's own identity (its id, label, keys, tokens) is never in a backup, so a restore always makes this
// computer what the old one was for the owner, never a second copy of it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveConfig } from '../config.mjs';
import { configFile, stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { SETTINGS_MOVE } from '../move/bundle.mjs';
import { keptRoot, mergeRecords, rewriteSettings } from '../move/confirm.mjs';
import { journal, rollbackKept } from '../move/kept.mjs';
import { readContainer } from '../move/parts.mjs';
import { mkParents, rewriteHome } from '../move/place.mjs';
import { bump } from '../move/swapped.mjs';
import { BACKUP_GROUPS, allowedBackupEntry, placeOfBackup } from './content.mjs';
import { gatewayImportSeam } from './gateway.mjs';
import { deskRestoreSeam } from './desk.mjs';
import { openSealed } from './seal.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, code, details: { code } });

export const TITLES = Object.freeze({
  settings: 'Settings', providers: 'Providers', connectors: 'Connectors', host: 'Server links and keys', store: 'Store keys', assistant: 'Tia', records: 'Chats and conversations',
  schedules: 'Schedules', work: 'Work', map: 'Workspace map', credentials: 'Workspace credentials', gateway: 'Gateway settings', desk: 'Inbox',
});
/** What a backup never brings, and why: one line each. */
export const STAYS = Object.freeze([
  { what: 'This computer\'s id, name, keys and tokens', why: 'They belong to one computer: this one keeps its own.' },
  { what: 'The Claude sign-in', why: 'Sign in again through Claude Code\'s own sign-in.' },
  { what: 'The links to your other computers', why: 'Link each one again with a code (Computers, Add).' },
  { what: 'Projects and the AI brain', why: 'They are in git: the backup points to each one.' },
  { what: 'Tools, add-ons and work trees', why: 'Set up this computer installs them again.' },
  { what: 'Inbox\'s WhatsApp links and its people\'s sign-ins', why: 'Link each WhatsApp number again in Inbox; people sign in again with a new link.' },
]);

const MERGED = { 'state/chats.json': 'id', 'state/chat-archived.json': 'conversationId', 'state/session-names.json': 'map' };
// The team's ledger and approvals (team/door.mjs): a restore never sends a task again. This computer's own ledger lines
// stay and the backup's are added (one line per task and person); its own approvals stay as they are. On another
// computer both come back, and the approvals hold nothing there (their key stays on the computer that signed them).
const TEAM_SENT = 'state/team-sent.json';
const TEAM_OK = 'state/team-ok.json';
const TEAM_BOT = 'config/team/bot.json';
function mergeSent(mine, theirs) {
  const own = mine && Array.isArray(mine.sent) ? mine.sent.filter((x) => x && typeof x === 'object') : [];
  const have = new Set(own.map((x) => `${x.item}|${x.person}`));
  const add = (theirs && Array.isArray(theirs.sent) ? theirs.sent : []).filter((x) => x && typeof x === 'object' && !have.has(`${x.item}|${x.person}`));
  return { v: 1, sent: [...add, ...own] };
}
const inDir = () => path.join(stateDir(), 'backup-in');
const stageDir = () => path.join(inDir(), 'stage');
const stateFile = () => path.join(inDir(), 'state.json');
export const gatewayExportDir = () => path.join(stateDir(), 'backup-gateway');
const day = (now) => new Date(now).toISOString().slice(0, 10).replaceAll('-', '');

const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const parse = (t) => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};
function ownerDir(d) {
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  fs.chmodSync(d, 0o700);
}
function writeOwner(abs, data) {
  const tmp = `${abs}.${process.pid}.rs`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  replaceFile(tmp, abs);
}

/**
 * Whether the disk of `dir` takes two names that differ only in case as one (macOS and Windows as they come): the
 * folder is also there under its name with every letter's case turned.
 */
export function foldsCase(dir) {
  const base = path.basename(dir);
  const turned = [...base].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join('');
  if (turned === base) return false;
  try {
    const a = fs.statSync(dir);
    const b = fs.statSync(path.join(path.dirname(dir), turned));
    return a.ino === b.ino && a.dev === b.dev;
  } catch {
    return false;
  }
}

/**
 * On such a disk, the first two names of a backup that would be one (two Claude project folders made on Linux, say):
 * (group, name) → [the one before, this one] or null. Without it the second file stops the restore with a raw error.
 */
function caseClash() {
  const seen = new Map();
  return (g, p) => {
    const parts = [g, ...p.split('/')];
    for (let i = 2; i <= parts.length; i++) {
      const name = parts.slice(1, i).join('/');
      const was = seen.get(`${g}/${name.toLowerCase()}`);
      if (was === undefined) seen.set(`${g}/${name.toLowerCase()}`, name);
      else if (was !== name) return [was, name];
    }
    return null;
  };
}
const clashFail = ([a, b]) => fail(400, `the backup holds ${a} and ${b}, two names that differ only in case, and this computer's disk takes them as one: restore it on a computer whose disk tells them apart, such as Linux; nothing was changed`, 'case');

/** A restore that a kill cut in the middle: what its journal kept is put back. → true when one was healed */
export function healRestore() {
  const s = readJson(stateFile());
  if (!s || s.status !== 'restoring' || typeof s.kept !== 'string') return false;
  rollbackKept(s.kept);
  fs.rmSync(inDir(), { recursive: true, force: true });
  return true;
}

/** The plain chunks of a backup after the whole file was checked once. */
function checkedChunks(file, secret, key) {
  const o = openSealed(file, { secret, key });
  o.verify();
  return o;
}

/** The dry run: nothing is written. → the view */
export async function lookBackup({ file, secret = null, key = null, dir, home = os.homedir(), foldsCase: folds = foldsCase(home) } = {}) {
  const o = checkedChunks(file, secret, key);
  const clash = folds ? caseClash() : null;
  const groups = new Map();
  let manifest = null;
  let meta = null;
  let settings = null;
  let bot = false;
  await readContainer(o.frames(), (h) => {
    if (!allowedBackupEntry(h.g, h.p)) throw fail(400, 'the backup holds a file that a backup never carries: it was not read further', 'bundle');
    if (h.g === 'work' && h.p === TEAM_BOT) bot = true;
    const two = clash && clash(h.g, h.p);
    if (two) throw clashFail(two);
    const keepText = (set) => {
      const parts = [];
      return { write: (b) => parts.push(Buffer.from(b)), end: () => set(parse(Buffer.concat(parts).toString('utf8'))) };
    };
    if (h.g === 'backup') return keepText((v) => (manifest = v));
    if (h.g === 'settings' && h.p === 'meta.json') return keepText((v) => (meta = v));
    if (h.g === 'gateway' && h.p === 'passphrase') return null; // a part of the gateway's file, never shown
    const g = groups.get(h.g) || { id: h.g, title: TITLES[h.g] || h.g, count: 0, size: 0, replaces: 0 };
    groups.set(h.g, g);
    g.size += h.n;
    if (h.g === 'settings' && h.p === 'config.json') return keepText((v) => (settings = v));
    g.count++;
    const at = placeOfBackup(h.g, h.p, { dir, home, from: meta && meta.home, to: home });
    if (at.kind === 'file' && fs.existsSync(at.abs)) g.replaces++;
    return null;
  }, { groups: BACKUP_GROUPS });
  if (!manifest) throw fail(400, 'the backup has no list of what it holds', 'bundle');
  const s = groups.get('settings');
  if (s && settings) {
    const keys = Object.keys(settings).filter((k) => SETTINGS_MOVE.includes(k));
    s.count += keys.length;
    s.replaces += keys.length && fs.existsSync(configFile()) ? keys.length : 0;
  }
  const order = Object.keys(TITLES);
  return {
    made: o.header.made,
    from: meta && meta.label ? meta.label : null,
    groups: [...groups.values()].filter((g) => g.count > 0).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)),
    left: Array.isArray(manifest.left) ? manifest.left : [],
    pointers: Array.isArray(manifest.pointers) ? manifest.pointers : [],
    gateway: manifest.gateway || { included: false },
    stays: STAYS,
    // The team bot comes back and reads its chats here: Telegram lets one computer read a bot (the dry run says so).
    bot,
  };
}

/**
 * The restore. → { ok, kept, gateway, gatewayExport (a file path or null), pointers, left }. Throws with nothing changed
 * (or everything put back) when anything is not right.
 * The gateway's file, once this computer's own files are in: handed to the running gateway with the passphrase the
 * backup holds (`gateway`: the seam, gateway.mjs gatewayImportSeam; null: none) → `gateway` { imported: true, secrets }.
 * When the gateway cannot take it, the file waits in <state>/backup-gateway, owner-only → `gateway` { imported: false,
 * why } and `gatewayExport`. The passphrase is never written anywhere.
 */
export async function restoreBackup({ file, secret = null, key = null, dir, home = os.homedir(), now = Date.now(), gateway, desk, foldsCase: folds = foldsCase(home) } = {}) {
  const importGateway = gateway === undefined ? gatewayImportSeam() : gateway;
  const deskSide = desk === undefined ? deskRestoreSeam() : desk;
  healRestore();
  const o = checkedChunks(file, secret, key);
  const clash = folds ? caseClash() : null;
  // 1. the stage: only the names a backup writes
  fs.rmSync(inDir(), { recursive: true, force: true });
  ownerDir(stageDir());
  const made = new Set();
  try {
    await readContainer(o.frames(), (h) => {
      if (!allowedBackupEntry(h.g, h.p)) throw fail(400, 'the backup holds a file that a backup never carries; nothing was changed', 'bundle');
      // The dry run said it first (hoprig backup restore always shows it before the yes); held here too, the stage removed.
      const two = clash && clash(h.g, h.p);
      if (two) throw clashFail(two);
      const rel = [h.g, ...h.p.split('/')];
      let cur = stageDir();
      for (const seg of rel.slice(0, -1)) {
        cur = path.join(cur, seg);
        if (!made.has(cur)) {
          ownerDir(cur);
          made.add(cur);
        }
      }
      const fd = fs.openSync(path.join(stageDir(), ...rel), 'wx', 0o600);
      return { write: (b) => fs.writeSync(fd, b), end: () => fs.closeSync(fd) };
    }, { groups: BACKUP_GROUPS });
  } catch (e) {
    fs.rmSync(inDir(), { recursive: true, force: true });
    throw e;
  }
  const stage = stageDir();
  const manifest = readJson(path.join(stage, 'backup', 'manifest.json'));
  if (!manifest) {
    fs.rmSync(inDir(), { recursive: true, force: true });
    throw fail(400, 'the backup has no list of what it holds; nothing was changed', 'bundle');
  }
  const meta = readJson(path.join(stage, 'settings', 'meta.json')) || {};
  const from = typeof meta.home === 'string' ? meta.home : manifest.home || null;

  // 2. keep, then swap, with a journal
  let keptName = `kept-${day(now)}`;
  for (let i = 2; fs.existsSync(path.join(keptRoot(), keptName)); i++) keptName = `kept-${day(now)}-${i}`;
  const keptDir = path.join(keptRoot(), keptName);
  ownerDir(keptDir);
  writeOwner(stateFile(), `${JSON.stringify({ status: 'restoring', kept: keptDir, at: now })}\n`);
  const replaced = [];
  const created = [];
  const keep = (abs, keyName) => {
    if (!fs.existsSync(abs) || replaced.some((r) => r.abs === abs)) return;
    const to = path.join(keptDir, ...keyName.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    fs.cpSync(abs, to, { recursive: true });
    replaced.push({ abs, to });
    journal(keptDir, { k: 'r', abs, to });
  };
  const mark = (x) => {
    created.push(x);
    journal(keptDir, { k: 'c', abs: x });
  };
  const walkStage = (root, rel = '') => {
    const out = [];
    for (const n of fs.readdirSync(path.join(root, ...rel.split('/').filter(Boolean))).sort()) {
      const r = rel ? `${rel}/${n}` : n;
      const st = fs.lstatSync(path.join(root, ...r.split('/')));
      if (st.isDirectory()) out.push(...walkStage(root, r));
      else if (st.isFile()) out.push(r);
    }
    return out;
  };
  // Desk's store is swapped only while Desk does not run: a running Desk is stopped first and started again after.
  const withDesk = deskSide && fs.existsSync(path.join(stage, 'desk'));
  let deskSaid = null;
  if (withDesk) {
    try {
      await deskSide.before();
    } catch (e) {
      fs.rmSync(inDir(), { recursive: true, force: true });
      fs.rmSync(keptDir, { recursive: true, force: true });
      throw fail(500, `Inbox could not be stopped for the restore, so nothing was changed: ${String(e.message || e).slice(0, 160)}`, 'desk');
    }
  }
  let config = null;
  let gatewayExport = null;
  let gatewayFile = null;
  let gatewayPass = null;
  let gatewayDone = null;
  try {
    for (const f of walkStage(stage)) {
      const g = f.split('/')[0];
      const p = f.slice(g.length + 1);
      const src = path.join(stage, ...f.split('/'));
      const at = placeOfBackup(g, p, { dir, home, from, to: home });
      if (at.kind === 'meta' || at.kind === 'skip') continue;
      if (at.kind === 'config') {
        const all = rewriteSettings(readJson(src) || {}, { from, to: home, writers: [meta.writer].filter(Boolean) });
        config = { ...(config || {}), ...Object.fromEntries(Object.entries(all).filter(([k]) => SETTINGS_MOVE.includes(k))) };
      } else if (at.kind === 'gateways') config = { ...(config || {}), gateways: readJson(src) };
      else if (at.kind === 'schedules') {
        const abs = path.join(stateDir(), 'automation', 'schedules.json');
        keep(abs, 'schedules/schedules.json');
        const existed = fs.existsSync(abs);
        for (const d of mkParents(abs)) mark(d);
        writeOwner(abs, `${JSON.stringify({ ...(readJson(abs) || {}), ...(readJson(src) || {}) })}\n`);
        if (!existed) mark(abs);
      } else if (at.kind === 'gateway-export') gatewayFile = src;
      else if (at.kind === 'gateway-passphrase') gatewayPass = fs.readFileSync(src, 'utf8');
      else if (at.kind === 'file') {
        if (g === 'work' && p === TEAM_OK && fs.existsSync(at.abs)) continue;
        keep(at.abs, f);
        // A SQLite file comes back whole: the write-ahead files of the one it replaces are kept and taken away.
        if (at.sqlite) {
          for (const x of ['-wal', '-shm']) {
            keep(`${at.abs}${x}`, `${f}${x}`);
            fs.rmSync(`${at.abs}${x}`, { force: true });
          }
        }
        const existed = fs.existsSync(at.abs);
        for (const d of mkParents(at.abs)) mark(d);
        let data = at.text && from ? Buffer.from(rewriteHome(fs.readFileSync(src, 'utf8'), from, home)) : fs.readFileSync(src);
        if (g === 'records' && MERGED[p] && existed) data = Buffer.from(`${JSON.stringify(mergeRecords(MERGED[p], readJson(at.abs), parse(data.toString('utf8'))))}\n`);
        if (g === 'work' && p === TEAM_SENT && existed) data = Buffer.from(`${JSON.stringify(mergeSent(readJson(at.abs), parse(data.toString('utf8'))))}\n`);
        writeOwner(at.abs, data);
        if (!existed) mark(at.abs);
      }
    }
    if (config) {
      keep(configFile(), 'settings/config.json');
      saveConfig(config);
    }
    // The gateway last: nothing after it can put this computer back, so it never takes settings twice.
    if (gatewayFile) {
      let r;
      try {
        r = importGateway ? await importGateway(fs.readFileSync(gatewayFile), gatewayPass) : { imported: false, why: 'the gateway was not asked' };
      } catch (e) {
        r = { imported: false, why: String(e.message || e).slice(0, 160) };
      }
      if (r && r.imported === true) gatewayDone = { imported: true, secrets: r.secrets || 'none' };
      else {
        // The file waits here for the gateway, owner-only.
        const abs = path.join(gatewayExportDir(), `gateway-settings-${day(manifest.made || now)}.json`);
        ownerDir(gatewayExportDir());
        keep(abs, `gateway/${path.basename(abs)}`);
        const existed = fs.existsSync(abs);
        writeOwner(abs, fs.readFileSync(gatewayFile));
        if (!existed) mark(abs);
        gatewayExport = abs;
        gatewayDone = { imported: false, why: (r && r.why) || 'the gateway did not take its settings' };
      }
    }
  } catch (e) {
    rollbackKept(keptDir);
    fs.rmSync(inDir(), { recursive: true, force: true });
    if (withDesk) await deskSide.after({ restored: false }).catch(() => null);
    throw fail(500, `the restore stopped before it was finished and this computer was put back as it was: ${String(e.message || e).slice(0, 160)}`, 'swap');
  }
  if (withDesk) deskSaid = ((await deskSide.after({ restored: true }).catch((e) => ({ said: `Inbox did not start again: ${e.message}` }))) || {}).said || null;
  fs.rmSync(path.join(keptDir, 'journal.jsonl'), { force: true });
  fs.rmSync(inDir(), { recursive: true, force: true });
  if (!replaced.length) fs.rmSync(keptDir, { recursive: true, force: true });
  bump(); // a running dashboard reads its chats again
  return { ok: true, kept: replaced.length ? keptName : null, gateway: gatewayDone, gatewayExport, pointers: manifest.pointers || [], left: manifest.left || [], made: manifest.made || null, ...(deskSaid ? { desk: deskSaid } : {}) };
}
