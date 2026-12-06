// What a move of Hoprig carries, and what it never does (docs/MOVE.md). ONE list of sources, read by the dry run
// (look.mjs: names, counts and sizes) and by the pack (the same files, in the bundle): the two can never differ.
//
// Carried, by group:
//   settings     the settings that are about HOW the owner works (config.json, a whitelist of keys), and a small
//                meta file: the old computer's home path, id and Work writer id (for the rewriting on the new one)
//   providers    the provider profiles (their keys), the per-folder choice, the gateways added by address
//   gateway      the gateway's own data folder, copied while it is stopped (storage.sqlite with -wal and -shm,
//                server.env, the first password, ...), never its command token, backups or logs (unless the owner says)
//   links        the list of linked computers WITHOUT a token or a secret: the links are made fresh by the follow lane
//   records      chats, Work history, and the coding tool's conversations
//   schedules    what each schedule handled last (so one never runs on two computers)
//   map          the workspace map
//   credentials  the credentials folder (credmove.mjs, "everything": one part of the bundle, not a second mechanism)
//   signin       the coding tool's own login files, only with the owner's switch
//
// NEVER carried (NEVER_COPIED, pinned by a test file by file): they belong to one computer, and copying them would make
// two of one: the transfer keys and pins, the computer's id, label and Work writer id, the browsers signed in here, the
// machine tokens and join secrets, Tia's and the command tokens, the process and run files, the service units, the
// settings keys `server` (tokens, label, listener), `computer`, `publicLink`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../config.mjs';
import { claudeDir, configFile, profilesDir, stateDir } from '../paths.mjs';
import { dataFolder } from '../gateway/trouteaibase.mjs';
import { readProfile } from '../profiles.mjs';
import { writerId } from '../work/runs.mjs';
import { collect as collectCreds } from '../workspace/credmove.mjs';
import { thisComputer } from '../workspace/computer.mjs';
import { mapFile } from '../workspace/map.mjs';
import { cleanPath } from './parts.mjs';

/** The files of the state folder and the config folder that a move never copies, by their names. */
export const NEVER_COPIED = Object.freeze([
  'transfer-keys.json', 'transfer-pins.json', 'work-writer', 'web-sessions.json', 'machines.json', 'joined.json', 'ssh-keys',
  'assistant-token', 'work-command-token', 'project-command-token', 'token-use.json', 'work-token-use.json',
  'dashboard.json', 'server.json', 'runs', 'service', 'hook-settings', 'launch', 'credmove-nonces.json', 'credmove.log',
  'join-reservations.json', 'dashboard-password.txt', 'move-out', 'move-in', 'move-kept', 'move-backup', 'move.json',
]);
/** The settings keys that stay with the computer. */
export const SETTINGS_STAY = Object.freeze(['server', 'computer', 'publicLink', 'hubOnly', 'workspaceLinks', 'claudeBin', 'launcher', 'allowEverythingAt', 'bypassKept', 'movedTo', 'addons']);
/** The settings keys that move (every other key of config.json is left: a new key must be named here to travel). */
export const SETTINGS_MOVE = Object.freeze(['claudeArgs', 'sessionDefaults', 'automation', 'operator', 'assistant', 'allowBypass', 'autoSwitch', 'work', 'handsOff', 'ship', 'sessionTitles', 'projectTemplate', 'missions', 'groupTools', 'fieldReports', 'codingTools', 'updates', 'router', 'acceptedNeeds', 'vscode']);
/** The gateway data: what stays out by name (a command token is made again, the rest is history). */
const GATEWAY_LEFT = new Set(['cli-token']);
const GATEWAY_LOGS = new Set(['db_backups', 'call_logs', 'logs']);
/** The lines of the gateway's server.env that are about the old computer's address (the new one makes its own). */
const ENV_LEFT = /^\s*(HOST|NEXT_PUBLIC_BASE_URL)\s*=/;
/** The coding tool's login files, relative to its folder and to the home. */
export const SIGNIN_FILES = Object.freeze([{ base: 'claude', p: '.credentials.json' }, { base: 'home', p: '.codex/auth.json' }]);

export const DEFAULT_OPTIONS = Object.freeze({ signIn: false, gatewayLogs: false, conversations: true, credentials: true });

const lst = (p) => {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
};
const readText = (p) => {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
};
const readJsonFile = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

/** Every plain file under `root` (a link or a special file is skipped and counted): [{ p, file, size, mode }]. */
function walk(root, skip = () => false, out = { files: [], skipped: 0 }, rel = '') {
  const here = rel ? path.join(root, ...rel.split('/')) : root;
  let names;
  try {
    names = fs.readdirSync(here).sort();
  } catch {
    return out;
  }
  for (const name of names) {
    const r = rel ? `${rel}/${name}` : name;
    if (skip(r, name)) continue;
    const full = path.join(here, name);
    const st = lst(full);
    if (!st) continue;
    if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) out.skipped++;
    else if (st.isDirectory()) walk(root, skip, out, r);
    else if (!cleanPath(r)) out.skipped++;
    else out.files.push({ p: r, file: full, size: st.size, mode: 0o600 });
  }
  return out;
}

/** The settings of config.json that move, as an object (read from the file, not defaults). */
export function settingsOf(raw = readJsonFile(configFile()) || {}) {
  const out = {};
  for (const k of SETTINGS_MOVE) if (raw[k] !== undefined) out[k] = raw[k];
  return out;
}

const profileNames = () => {
  try {
    return fs.readdirSync(profilesDir()).filter((n) => /^[a-z0-9][a-z0-9_-]{0,31}\.env$/.test(n)).map((n) => n.slice(0, -4)).sort();
  } catch {
    return [];
  }
};

/** The gateway's server.env without the lines about the old address. */
export const cleanServerEnv = (text) => String(text).split('\n').filter((l) => !ENV_LEFT.test(l)).join('\n');

/**
 * Everything a move carries now. `gw`: { folder() } (the gateway's data folder; tests pass their own).
 * → { files: [{ g, p, size, file | data, mode }], facts, skipped }
 */
export async function gather({ dir, projects, options = {}, gw = {}, run, home = os.homedir(), gwLook = null, epoch = null } = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const files = [];
  const facts = { settings: 0, providers: [], gateway: null, links: [], chats: 0, conversations: { count: 0, size: 0 }, schedules: 0, work: { count: 0, size: 0 }, map: false, credentials: { count: 0, size: 0 }, signin: [] };
  let skipped = 0;
  const add = (g, p, source, mode = 0o600) => {
    const size = Buffer.isBuffer(source) ? source.length : source.size;
    files.push({ g, p, size, mode, ...(Buffer.isBuffer(source) ? { data: source } : { file: source.file }) });
  };

  // settings
  const raw = readJsonFile(configFile()) || {};
  const settings = settingsOf(raw);
  facts.settings = Object.keys(settings).length;
  add('settings', 'config.json', Buffer.from(`${JSON.stringify(settings, null, 2)}\n`));
  const me = thisComputer();
  add('settings', 'meta.json', Buffer.from(`${JSON.stringify({ v: 1, home, label: me.label, id: me.id, writer: writerId({ make: false }), at: Date.now(), gateway: gwLook ? { accounts: gwLook.accounts, combos: gwLook.combos, keys: gwLook.keys } : null, epoch })}\n`));

  // providers
  for (const name of profileNames()) {
    const f = path.join(profilesDir(), `${name}.env`);
    const st = lst(f);
    if (!st || !st.isFile()) continue;
    let p = null;
    try {
      p = readProfile(name);
    } catch {
      p = null;
    }
    facts.providers.push({ name, kind: p ? p.kind : 'unknown' });
    add('providers', `profiles/${name}.env`, { file: f, size: st.size });
  }
  const fp = path.join(stateDir(), 'folder-providers.json');
  if (lst(fp) && lst(fp).isFile()) add('providers', 'folder-providers.json', { file: fp, size: lst(fp).size });
  if (raw.gateways !== undefined) add('providers', 'gateways.json', Buffer.from(`${JSON.stringify(raw.gateways)}\n`));

  // gateway
  const gfolder = gw.folder ? gw.folder() : dataFolder();
  const gst = lst(gfolder);
  if (gst && gst.isDirectory()) {
    const w = walk(gfolder, (r, name) => GATEWAY_LEFT.has(r) || (!r.includes('/') && GATEWAY_LOGS.has(name) && !o.gatewayLogs) || name === '.git');
    let logs = 0;
    for (const d of GATEWAY_LOGS) logs += walk(path.join(gfolder, d)).files.reduce((a, f) => a + f.size, 0);
    skipped += w.skipped;
    let size = 0;
    for (const f of w.files) {
      if (f.p === 'server.env' || f.p === '.env') {
        const t = readText(f.file);
        if (t !== null) {
          const data = Buffer.from(cleanServerEnv(t));
          add('gateway', f.p, data);
          size += data.length;
          continue;
        }
      }
      add('gateway', f.p, f);
      size += f.size;
    }
    facts.gateway = { files: w.files.length, size, logsSize: logs };
  }

  // links: the computers, without a token or a secret
  try {
    const { loadMachines } = await import('../machines/store.mjs');
    const list = loadMachines().map((m) => ({ name: m.name, label: m.label || m.name, via: m.via, own: m.own !== false, ...(m.via === 'ssh' && typeof m.target === 'string' ? { target: m.target } : {}), ...(m.info && m.info.workspace ? { workspace: m.info.workspace } : {}) }));
    facts.links = list;
    add('links', 'links.json', Buffer.from(`${JSON.stringify(list)}\n`));
  } catch {
    /* no list */
  }

  // records
  for (const n of ['chats.json', 'chat-archived.json', 'session-names.json']) {
    const f = path.join(stateDir(), n);
    const st = lst(f);
    if (st && st.isFile()) add('records', `state/${n}`, { file: f, size: st.size });
  }
  const chats = readJsonFile(path.join(stateDir(), 'chats.json'));
  facts.chats = Array.isArray(chats) ? chats.length : chats && typeof chats === 'object' ? Object.keys(chats.chats || chats).length : 0;
  for (const sub of ['chat-turns', 'work-history']) {
    const w = walk(path.join(stateDir(), sub));
    skipped += w.skipped;
    for (const f of w.files) {
      add('records', `state/${sub}/${f.p}`, f);
      facts.work.count++;
      facts.work.size += f.size;
    }
  }
  if (o.conversations) {
    const w = walk(path.join(claudeDir(), 'projects'));
    skipped += w.skipped;
    for (const f of w.files) {
      add('records', `claude/projects/${f.p}`, f);
      if (f.p.endsWith('.jsonl')) facts.conversations.count++;
      facts.conversations.size += f.size;
    }
  }

  // schedules: the handled-last record (the list itself is in the settings)
  const list = raw.automation && raw.automation.schedules && Array.isArray(raw.automation.schedules.list) ? raw.automation.schedules.list : [];
  facts.schedules = list.length;
  const last = path.join(stateDir(), 'automation', 'schedules.json');
  if (lst(last) && lst(last).isFile()) add('schedules', 'last.json', { file: last, size: lst(last).size });

  // map
  const mf = mapFile(dir);
  if (lst(mf) && lst(mf).isFile()) {
    facts.map = true;
    add('map', 'workspace.json', { file: mf, size: lst(mf).size });
  }

  // credentials: the whole folder, through credmove's own collect
  if (o.credentials) {
    try {
      const c = await collectCreds({ dir, projects, scope: { all: true }, run });
      skipped += c.skipped;
      for (const f of c.files) add('credentials', f.p, f.data);
      facts.credentials = { count: c.files.length, size: c.bytes };
    } catch (e) {
      if (!['no-creds', 'empty'].includes(e.code)) throw e;
    }
  }

  // the sign-in files, only with the switch
  for (const s of SIGNIN_FILES) {
    const f = path.join(s.base === 'claude' ? claudeDir() : home, ...s.p.split('/'));
    const st = lst(f);
    if (!st || !st.isFile()) continue;
    facts.signin.push({ where: s.base, p: s.p, file: f, size: st.size });
    if (o.signIn) add('signin', `${s.base}/${s.p}`, { file: f, size: st.size });
  }
  return { files, facts, skipped, options: o };
}

/** The total size of the bundle's files. */
export const totalOf = (files) => files.reduce((a, f) => a + f.size, 0);
