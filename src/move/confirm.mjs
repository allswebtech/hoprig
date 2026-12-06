// The owner's press on the new computer N: Make this my hub (docs/MOVE.md). In this order:
//   1. the gateway check (the copy is started on a free loopback port and must report the numbers the dry run said);
//   2. the old computer is told to hand over and does (moved mode), so at no moment do two computers command;
//   3. N's own files that are about to be replaced are copied to <state>/move-kept/kept-DATE (the way back);
//   4. the staged files are swapped in, rewritten for N (its home path, the conversation folders, the schedules);
//   5. the old computer's token is revoked in N's own list (N is the first to follow);
//   6. N starts as the hub (its gateway, its scheduler: the settings and the "handled last" record are N's now).
// A step that fails before the swap leaves N as it was; one that fails during it puts the kept files back.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ARCHIVED_MAX } from '../chat/archived.mjs';
import { loadConfig, saveConfig } from '../config.mjs';
import { configFile, stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { thisComputer } from '../workspace/computer.mjs';
import { logLeg } from '../workspace/credmove.mjs';
import { writerId } from '../work/runs.mjs';
import { cleanPath } from './parts.mjs';
import { journal, setSwapping } from './kept.mjs';
import { SETTINGS_MOVE } from './bundle.mjs';
import { mkParents, placeOf, rewriteHome } from './place.mjs';
import { bump } from './swapped.mjs';
import { clearIncoming, liveState, readState, stageDir, writeState } from './stage.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code, details: { code } } : {}) });

export const keptRoot = () => path.join(stateDir(), 'move-kept');
export const followFile = () => path.join(stateDir(), 'move-follow.json');
const day = (now) => new Date(now).toISOString().slice(0, 10).replaceAll('-', '');

function walkFiles(root, rel = '') {
  const here = rel ? path.join(root, ...rel.split('/')) : root;
  let out = [];
  let names = [];
  try {
    names = fs.readdirSync(here).sort();
  } catch {
    return out;
  }
  for (const n of names) {
    const r = rel ? `${rel}/${n}` : n;
    const st = fs.lstatSync(path.join(here, n));
    if (st.isDirectory()) out = out.concat(walkFiles(root, r));
    else if (st.isFile()) out.push(r);
  }
  return out;
}

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const readJson = (f) => {
  try {
    return parseJson(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

function writeFileOwner(abs, data, { creds = false } = {}) {
  const tmp = `${abs}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.mv`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  replaceFile(tmp, abs);
  void creds;
}

// The chat records a move adds to the receiver's own, and the key of one record in each.
const MERGED = { 'state/chats.json': 'id', 'state/chat-archived.json': 'conversationId', 'state/session-names.json': 'map' };
const hasName = (r) => !!r && typeof r.title === 'string' && r.title.trim() !== '';

/**
 * The receiver's records (`mine`) with the moved ones (`theirs`) added, by `key`: a list keeps its order and adds what is
 * new (the archived list is then sorted newest first and cut, as its own add() does); for an id on both sides the
 * moved record wins, and a name (title) only one side has is kept.
 */
export function mergeRecords(key, mine, theirs) {
  const one = (a, b) => (a && typeof a === 'object' && b && typeof b === 'object' ? { ...a, ...b, ...(!hasName(b) && hasName(a) ? { title: a.title } : {}) } : b);
  if (key === 'map') {
    const out = mine && typeof mine === 'object' && !Array.isArray(mine) ? { ...mine } : {};
    if (theirs && typeof theirs === 'object' && !Array.isArray(theirs)) for (const [k, v] of Object.entries(theirs)) out[k] = one(out[k], v);
    return out;
  }
  const out = Array.isArray(mine) ? mine.filter((r) => r && typeof r === 'object') : [];
  for (const r of Array.isArray(theirs) ? theirs : []) {
    if (!r || typeof r !== 'object') continue;
    const i = r[key] === undefined ? -1 : out.findIndex((x) => x[key] === r[key]);
    if (i < 0) out.push(r);
    else out[i] = one(out[i], r);
  }
  // The archived list, as its own add() keeps it: newest first, the newest ARCHIVED_MAX.
  if (key === 'conversationId') return out.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, ARCHIVED_MAX);
  return out;
}

/** Only the settings keys a move carries: the receiver never takes another key, whatever the bundle holds. */
const onlyMoved = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => SETTINGS_MOVE.includes(k)));

/** The settings of the bundle, rewritten for this computer: its home path, and no schedule that points at a computer by id. */
export function rewriteSettings(settings, { from, to, writers }) {
  const text = rewriteHome(JSON.stringify(settings), from, to);
  const out = JSON.parse(text);
  const list = out.automation && out.automation.schedules && Array.isArray(out.automation.schedules.list) ? out.automation.schedules.list : null;
  if (list) for (const s of list) if (s && typeof s === 'object' && writers.includes(s.computer)) delete s.computer; // it ran on that computer: it runs here now
  return out;
}

/**
 * The move, on N. `deps`: { gw, dir, now, handover(state) (the old computer hands over), revoke(tokenId), onHub(info) }.
 * → { ok, kept, follow }
 */
export async function confirm({ gw, dir, now = Date.now(), handover = async () => {}, revoke = () => {}, onHub = async () => {}, home = null, follow = null } = {}) {
  const s = liveState(now);
  if (!s || s.status !== 'staged') throw fail(409, 'there is no move waiting here', 'none');
  const stage = stageDir();
  const meta = readJson(path.join(stage, 'settings', 'meta.json')) || {};
  const me = thisComputer();
  const homeNow = home || process.env.HOME || (await import('node:os')).homedir();
  const files = walkFiles(stage);
  const bad = files.find((f) => !cleanPath(f));
  if (bad) throw fail(400, 'a staged file has a name that is not allowed', 'bundle');

  // 1. the gateway check, on the copy
  const hasGw = files.some((f) => f.startsWith('gateway/'));
  if (hasGw) {
    if (!gw || !gw.check) throw fail(409, 'the gateway cannot be checked on this computer: the move did not start', 'gateway');
    let r;
    try {
      r = await gw.check(path.join(stage, 'gateway'));
    } catch (e) {
      throw fail(409, `the gateway copy did not start: ${String(e.message || e).slice(0, 200)}`, 'gateway');
    }
    const want = meta.gateway || {};
    if (!r || r.ok === false || r.accounts !== want.accounts || r.combos !== want.combos || r.keys !== want.keys) {
      if (r && r.ok === false && r.reason) throw fail(409, `the gateway copy could not be used: ${String(r.reason).slice(0, 200).replace(/[.\s]+$/, '')}. Nothing was changed.`, 'gateway');
      throw fail(409, `the gateway copy does not match what ${s.from} showed (accounts ${r && r.accounts}/${want.accounts}, combos ${r && r.combos}/${want.combos}, keys ${r && r.keys}/${want.keys})${r && r.reason ? `: ${String(r.reason).slice(0, 200)}` : ''}. Nothing was changed`, 'gateway');
    }
  }

  // 2. the old computer hands over: from here it commands nobody
  // One folder per confirm: a second one the same day gets a suffix, so the first one's kept files stay.
  let keptName = `kept-${day(now)}`;
  for (let i = 2; fs.existsSync(path.join(keptRoot(), keptName)); i++) keptName = `kept-${day(now)}-${i}`;
  const keptDir = path.join(keptRoot(), keptName);
  const epoch = Number(meta.epoch) || (Number(loadConfig().hubEpoch) || 0) + 1;
  // The computers that followed the old hub follow this one: a grant for each, which the old hub carries to them.
  let followPlan = null;
  if (follow && follow.prepare) {
    try {
      const links = readJson(path.join(stage, 'links', 'links.json'));
      followPlan = await follow.prepare({ from: { label: s.from, id: s.fromId }, epoch, computers: links });
    } catch (e) {
      throw fail(409, `the computers could not be prepared to follow: nothing was changed (${String(e.message || e).slice(0, 160)})`, 'follow');
    }
  }
  fs.rmSync(path.join(keptDir, 'journal.jsonl'), { force: true }); // a journal left from an earlier confirm never undoes this one
  writeState({ ...s, status: 'confirming', at: now, kept: keptDir, ...(followPlan ? { followPlan } : {}) });
  setSwapping(true);
  try {
    await handover({ ...s });
  } catch (e) {
    setSwapping(false);
    if (follow && follow.abort) await follow.abort().catch(() => {});
    const cur = readState();
    if (cur && cur.withdrawn === true) {
      clearIncoming(); // the old computer took the move back: nothing stays here
      throw fail(409, `${s.from} took this move back: nothing was changed here`, 'withdrawn');
    }
    writeState({ ...s, status: 'staged' });
    throw fail(409, `${s.from} did not hand over in time: nothing was changed here (${String(e.message || e).slice(0, 160)}). Press Make this my hub again, or Discard`, 'handover');
  }

  // 3 and 4. keep, then swap
  const created = [];
  const replaced = [];
  const keep = (abs, key) => {
    if (!fs.existsSync(abs)) return;
    const to = path.join(keptDir, ...key.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    fs.cpSync(abs, to, { recursive: true });
    replaced.push({ abs, to });
    journal(keptDir, { k: 'r', abs, to });
  };
  const made = (x) => {
    created.push(x);
    journal(keptDir, { k: 'c', abs: x });
  };
  const from = meta.home || null;
  const writers = [meta.writer, writerId({ make: false })].filter(Boolean);
  let gatewayMoved = null;
  let config = null;
  try {
    fs.mkdirSync(keptDir, { recursive: true, mode: 0o700 });
    for (const f of files) {
      const g = f.split('/')[0];
      const p = f.slice(g.length + 1);
      const at = placeOf(g, p, { dir, home: homeNow, from, to: homeNow });
      const src = path.join(stage, ...f.split('/'));
      if (at.kind === 'skip' || at.kind === 'meta') continue;
      if (at.kind === 'config') {
        const settings = onlyMoved(rewriteSettings(readJson(src) || {}, { from, to: homeNow, writers }));
        keep(configFile(), 'settings/config.json');
        config = settings;
      } else if (at.kind === 'gateways') {
        keep(configFile(), 'settings/config.json');
        config = { ...(config || {}), gateways: readJson(src) };
      } else if (at.kind === 'follow') {
        const list = readJson(src) || [];
        keep(followFile(), 'follow/move-follow.json');
        writeFileOwner(followFile(), `${JSON.stringify({ from: s.from, fromId: s.fromId, at: now, computers: list })}\n`);
        made(followFile());
      } else if (at.kind === 'schedules') {
        const abs = path.join(stateDir(), 'automation', 'schedules.json');
        const theirs = readJson(src) || {};
        keep(abs, 'schedules/schedules.json');
        const mine = readJson(abs) || {};
        mkParents(abs).forEach((d) => made(d));
        writeFileOwner(abs, `${JSON.stringify({ ...mine, ...theirs })}\n`);
      } else if (at.kind === 'gateway') {
        gatewayMoved ||= true;
      } else if (at.kind === 'file') {
        keep(at.abs, `${g}/${p}`);
        const existed = fs.existsSync(at.abs);
        for (const d of mkParents(at.abs)) made(d);
        let data = at.text && from ? Buffer.from(rewriteHome(fs.readFileSync(src, 'utf8'), from, homeNow)) : fs.readFileSync(src);
        // This computer's own chats, their names and its archived list stay: the moved ones are added (mergeRecords).
        // A corrupt moved file counts as empty, as the chat feature reads it: the confirm goes on with this computer's own.
        if (g === 'records' && MERGED[p] && existed) data = Buffer.from(`${JSON.stringify(mergeRecords(MERGED[p], readJson(at.abs), parseJson(data.toString('utf8'))))}\n`);
        writeFileOwner(at.abs, data, { creds: at.creds });
        if (!existed) made(at.abs);
      }
    }
    if (config) {
      const keys = Object.keys(config);
      keep(configFile(), 'settings/config.json');
      saveConfig(Object.fromEntries(keys.map((k) => [k, config[k]])));
    }
    if (gatewayMoved) {
      const folder = gw.folder();
      if (gw.stop) await gw.stop();
      keep(folder, 'gateway/data');
      fs.rmSync(folder, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(folder), { recursive: true });
      fs.cpSync(path.join(stage, 'gateway'), folder, { recursive: true });
      for (const f of walkFiles(folder)) fs.chmodSync(path.join(folder, ...f.split('/')), 0o600);
      fs.chmodSync(folder, 0o700);
    }
    // The hub's epoch (the follow notices count it): one higher than the old hub's. movedTo is cleared when N was a hub before.
    saveConfig({ hubEpoch: epoch, movedTo: undefined });
  } catch (e) {
    // Put back what was there, and remove what was made: N is as it was.
    for (const r of replaced.reverse()) {
      try {
        fs.rmSync(r.abs, { recursive: true, force: true });
        fs.cpSync(r.to, r.abs, { recursive: true });
      } catch {
        /* the kept copy stays */
      }
    }
    for (const c of created.reverse()) fs.rmSync(c, { recursive: true, force: true });
    fs.rmSync(path.join(keptDir, 'journal.jsonl'), { force: true });
    if (follow && follow.abort) await follow.abort().catch(() => {});
    setSwapping(false);
    writeState({ ...s, status: 'staged' });
    logLeg({ leg: 'move-confirm', from: s.from, result: 'failed', why: e.code || 'error' });
    throw fail(500, `the move stopped before it was finished and this computer was put back as it was: ${String(e.message || e).slice(0, 160)}`, 'swap');
  }

  setSwapping(false);
  // 5 and 6. the old computer's token goes, N is the hub (what the automations cached is read again)
  bump();
  try {
    if (follow && follow.become) await follow.become({ epoch, revokeIds: s.tokenId ? [s.tokenId] : [], back: s.tokenId && s.from ? { id: s.tokenId, label: s.from, aid: s.fromId || '' } : null });
    else if (s.tokenId) revoke(s.tokenId);
  } catch {
    /* the token list is N's own: a refusal there is shown by the Computers page */
  }
  clearIncoming();
  // The move state is gone: only now its journal goes (a cut before this still heals), so a later cut never undoes this one.
  fs.rmSync(path.join(keptDir, 'journal.jsonl'), { force: true });
  try {
    if (gw && gw.start && gatewayMoved) await gw.start();
    if (gw && gw.autostartOn && gatewayMoved) await gw.autostartOn();
  } catch {
    /* the page shows the gateway's own state */
  }
  const list = readJson(followFile());
  const followed = list && Array.isArray(list.computers) ? list.computers.length : 0;
  logLeg({ leg: 'move-confirm', from: s.from, result: 'ok', files: files.length });
  await onHub({ from: s.from, fromId: s.fromId, computers: followed, label: me.label });
  return { ok: true, kept: keptName, follow: followed };
}

export { readState };
