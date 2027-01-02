// What a backup of Hoprig holds (docs/BACKUP.md), and where each of its files lands on a computer. One rule: what git
// holds is pointed to (its address and commit), what is in no git is carried, what can be installed again stays out.
//
// The sources are Move's own list (src/move/bundle.mjs gather: settings, providers, chats, Work history, schedules,
// conversations), so a move and a backup never read two lists, plus what a move does not carry:
//   connectors   the list, each connector's key file, the per-chat offs
//   host, store  the server keys (<config>/host: the panel links, their tokens, the passwords Hoprig made there) and
//                the store keys (<config>/store: the Play key, the App Store Connect key, which Apple gives only once)
//   assistant    Tia's conversations, watches, accepted texts, her usage and spend, her audit and her owner skills
//   work         Work's local side: what ran alone, the proposals, what was told; the team (<config>/team: the bot,
//                the people and their linked chats), what was sent to whom and approved, the calendar's address
//   gateway      the gateway's own settings export, asked of the running gateway (gateway.mjs); never a copy of its
//                database, never a stop
//   desk         Desk's store as a copy the running Desk makes (desk.mjs), its media and each number's or account's key file;
//                never a QR number's WhatsApp link, Desk's local key or the sign-ins of its people's devices
//   map, credentials  only when they are in no git (the map with Work's lists when the AI brain has no git server)
// Never in a backup: what NEVER_COPIED names, the links to other computers (they are made again with a code), the
// Claude sign-in, the gateway's database, logs and backups, tools, add-ons and work trees.
//
// A backup carries at most MAX_TOTAL (2 GB, the limit of a move and of one file on GitHub): above it the oldest
// conversations are left out first, then the oldest chat turns and Work history, and the backup says what it left out
// and why (manifest `left`), never in silence.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configDir, stateDir } from '../paths.mjs';
import { gitRead } from '../gitread.mjs';
import { cleanRemote } from '../pcsetup/projects.mjs';
import { credsDir } from '../workspace/credlinks.mjs';
import { collect as collectCreds } from '../workspace/credmove.mjs';
import { brainDir, isGitRepo, remoteOf } from '../workspace/layout.mjs';
import { mapFile, readMap } from '../workspace/map.mjs';
import { gather, walk } from '../move/bundle.mjs';
import { GROUPS, MAX_TOTAL } from '../move/parts.mjs';
import { allowedEntry, placeOf as movePlaceOf } from '../move/place.mjs';
import { CONVERSATIONS } from './settings.mjs';
import { deskSeam } from './desk.mjs';
import { accountsDir, apiKeysDir, mediaDir, storeFile } from '../desk/paths.mjs';

export { CONVERSATIONS };

const fail = (status, message, code) => Object.assign(new Error(message), { status, code, details: { code } });

export const BACKUP_GROUPS = Object.freeze([...GROUPS, 'connectors', 'host', 'store', 'assistant', 'work', 'backup', 'desk']);
// Desk's names (src/desk/paths.mjs): an API number's key file `n_<id>.env`; another channel's account in a folder
// `n_<id>/` with its key file (keys.json: social and Meta; mail.json: email; key: a posting vendor); media under media/,
// named by Desk (a post's files under media/posts/).
const DESK_ACCOUNT = /^n_[A-Za-z0-9_-]{4,40}(?:\/(?:keys\.json|mail\.json|key))?$/;
const deskAccountFile = (rel) => rel.includes('/') && DESK_ACCOUNT.test(rel);
const DESK_KEY = /^n_[A-Za-z0-9_-]{4,40}\.env$/;
// The names the key folders of the server and the store keep (host/links.mjs, store/keys.mjs): one level, no other.
const HOST_NAME = /^(?:links\.json|[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?(?:\.[a-z0-9][a-z0-9_-]{0,63})?\.env)$/;
const STORE_NAME = /^(?:play\.json|apple\.json|AuthKey_[A-Z0-9]{10}\.p8)$/;
export const RECENT_DAYS = 7;
const DAY = 24 * 3600_000;
// Tia's state folder: what is made again by itself stays out (her running jobs, the digest's working folder).
const ASSISTANT_LEFT = new Set(['jobs', 'digest']);
const WORK_STATE = ['work-alone', 'work-proposals'];
const WORK_FILES = ['work-told.json', 'team-sent.json', 'team-ok.json'];
// The key files of Work's team and its meetings (team/people.mjs, calendar.mjs), carried as they are: one level, no other.
const WORK_KEYS = { team: ['bot.json', 'team.json'], calendar: ['ical.json'] };
const WORK_LEFT = new Set(['work-alone/trees.json']); // the work trees it names are not in a backup

const lst = (p) => {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
};
const isFile = (p) => {
  const s = lst(p);
  return s && s.isFile() ? s : null;
};

/** The words of a left-out group, as the manifest and the dry run say them. */
const leftRow = (what, count, size, why) => ({ what, count, size, why });

/** A git folder as a pointer: { what, name?, remote, commit } (the address without any sign-in in it), or null. */
async function pointerOf(what, folder, { name = null, run } = {}) {
  if (!lst(folder) || !isGitRepo(folder)) return null;
  const remote = remoteOf(folder);
  if (!remote) return null;
  let commit = null;
  try {
    const r = await gitRead(folder, ['rev-parse', 'HEAD'], run ? { run } : {});
    if (r && r.ok && /^[0-9a-f]{40,64}$/.test(String(r.stdout).trim())) commit = String(r.stdout).trim();
  } catch {
    commit = null;
  }
  return { what, ...(name ? { name } : {}), remote: cleanRemote(remote), commit };
}

/**
 * Everything a backup holds now. `conversations`: 'none' | 'recent' | 'all'. `gateway()`: the seam (gateway.mjs) →
 * { included: true, data } | { included: false, why } | { none: true }. `desk()`: Desk's seam (desk.mjs deskSeam, the
 * default; null for none), the same answers. `limit`: the most it carries (tests pass less).
 * → { files: [{ g, p, size, file | data }], manifest }
 */
export async function gatherBackup({ dir, projects, conversations = 'recent', gateway = null, desk, now = Date.now(), home = os.homedir(), run, limit = MAX_TOTAL, version = null } = {}) {
  if (!CONVERSATIONS.includes(conversations)) throw fail(400, 'the conversations in a backup are none, recent or all', 'options');
  const g = await gather({ dir, projects, options: { signIn: false, gatewayLogs: false, conversations: conversations !== 'none', credentials: false }, gw: { folder: () => '' }, run, home });
  const left = [];
  let files = g.files.filter((f) => !['links', 'map', 'credentials', 'signin', 'gateway'].includes(f.g));
  const add = (gr, p, f) => {
    const st = isFile(f);
    if (st) files.push({ g: gr, p, size: st.size, file: f, mode: 0o600 });
  };
  const addTree = (gr, prefix, root, skip) => {
    for (const f of walk(root, skip).files) files.push({ g: gr, p: `${prefix}${f.p}`, size: f.size, file: f.file, mode: 0o600 });
  };

  // the conversations of the last days only, unless all were chosen
  const isConv = (f) => f.g === 'records' && f.p.startsWith('claude/projects/');
  for (const f of files) if (isConv(f)) f.at = (lst(f.file) || { mtimeMs: 0 }).mtimeMs;
  if (conversations === 'recent') {
    const old = files.filter((f) => isConv(f) && f.at < now - RECENT_DAYS * DAY);
    if (old.length) {
      left.push(leftRow('Claude Code conversations older than 7 days', old.filter((f) => f.p.endsWith('.jsonl')).length, old.reduce((a, f) => a + f.size, 0), 'by the backup\'s setting: hoprig backup setup --conversations all takes them all'));
      files = files.filter((f) => !old.includes(f));
    }
  } else if (conversations === 'none') left.push(leftRow('Claude Code conversations', null, null, 'by the backup\'s setting'));

  // what a move does not carry
  const cfg = configDir();
  const st = stateDir();
  add('settings', 'hubprov.json', path.join(cfg, 'hubprov.json'));
  add('connectors', 'connectors.json', path.join(cfg, 'connectors.json'));
  addTree('connectors', 'keys/', path.join(cfg, 'connectors'), (r) => !/^[a-z0-9][a-z0-9._-]{0,79}\.env$/i.test(r));
  add('connectors', 'chats.json', path.join(st, 'connectors', 'chats.json'));
  addTree('host', '', path.join(cfg, 'host'), (r) => !HOST_NAME.test(r));
  addTree('store', '', path.join(cfg, 'store'), (r) => !STORE_NAME.test(r));
  addTree('assistant', 'state/', path.join(st, 'assistant'), (r) => ASSISTANT_LEFT.has(r.split('/')[0]));
  add('assistant', 'audit.jsonl', path.join(st, 'assistant-audit.jsonl'));
  addTree('assistant', 'config/', path.join(cfg, 'assistant'), () => false);
  for (const d of WORK_STATE) addTree('work', `state/${d}/`, path.join(st, d), (r) => WORK_LEFT.has(`${d}/${r}`));
  for (const n of WORK_FILES) add('work', `state/${n}`, path.join(st, n));
  for (const [d, names] of Object.entries(WORK_KEYS)) for (const n of names) add('work', `config/${d}/${n}`, path.join(cfg, d, n));

  // git: pointers; what is in no git: carried
  const pointers = [];
  const brain = brainDir(dir);
  const bp = await pointerOf('brain', brain, { run });
  if (bp) pointers.push(bp);
  else {
    if (isFile(mapFile(dir))) add('map', 'workspace.json', mapFile(dir));
    addTree('work', 'brain/', path.join(brain, 'work'), () => false);
    if (lst(brain)) left.push(leftRow('Your AI brain\'s rules, skills and memory', null, null, 'the AI brain is on no git server: give it one, then every backup points to it'));
  }
  const map = readMap(dir).map || {};
  for (const p of Array.isArray(map.projects) ? map.projects : []) {
    if (!p || typeof p.name !== 'string' || typeof p.url !== 'string') continue;
    const here = p.in ? null : await pointerOf('project', path.join(projects || '', p.name), { name: p.name, run });
    pointers.push(here || { what: 'project', name: p.name, remote: cleanRemote(p.url), commit: null });
  }
  const creds = credsDir(dir);
  if (lst(creds)) {
    const cp = await pointerOf('credentials', creds, { run });
    if (cp) pointers.push(cp);
    else {
      try {
        const c = await collectCreds({ dir, projects, scope: { all: true }, run });
        for (const f of c.files) files.push({ g: 'credentials', p: f.p, size: f.data.length, data: f.data, mode: 0o600 });
      } catch (e) {
        if (!['no-creds', 'empty'].includes(e.code)) throw e;
      }
    }
  }

  // the gateway: its own export while it runs, or a plain line why not
  let gw = { included: false, why: 'no gateway on this computer' };
  if (gateway) {
    let r;
    try {
      r = await gateway();
    } catch (e) {
      r = { included: false, why: String(e.message || e).slice(0, 160) };
    }
    if (r && r.none) gw = { included: false, none: true, why: 'no gateway on this computer' };
    else if (r && r.included && Buffer.isBuffer(r.data)) {
      files.push({ g: 'gateway', p: 'export.json', size: r.data.length, data: r.data, mode: 0o600 });
      // the passphrase that seals the gateway's accounts and keys: only here, inside this sealed backup
      if (typeof r.passphrase === 'string' && r.passphrase) {
        const pass = Buffer.from(r.passphrase);
        files.push({ g: 'gateway', p: 'passphrase', size: pass.length, data: pass, mode: 0o600 });
      }
      gw = { included: true };
    } else {
      gw = { included: false, why: (r && r.why) || 'the gateway did not give its settings' };
      left.push(leftRow('The gateway\'s accounts and settings', null, null, gw.why));
    }
  }

  // Desk: its store as the copy the running Desk made, its media and its keys (never a QR link, never a sign-in)
  let dk = { included: false, none: true };
  const askDesk = desk === undefined ? deskSeam() : desk;
  if (askDesk) {
    let r;
    try {
      r = await askDesk();
    } catch (e) {
      r = { included: false, why: String(e.message || e).slice(0, 160) };
    }
    if (r && r.included && Buffer.isBuffer(r.data)) {
      files.push({ g: 'desk', p: 'desk.sqlite', size: r.data.length, data: r.data, mode: 0o600 });
      addTree('desk', 'media/', mediaDir(), () => false);
      addTree('desk', 'api/', apiKeysDir(), (rel) => !DESK_KEY.test(rel));
      addTree('desk', 'accounts/', accountsDir(), (rel) => !DESK_ACCOUNT.test(rel)); // the walk asks of each folder too
      dk = { included: true };
    } else if (!(r && r.none)) {
      dk = { included: false, why: (r && r.why) || 'Inbox did not give its store' };
      left.push(leftRow('Inbox\'s chats, contacts and numbers', null, null, dk.why));
    }
  }

  // the limit: the oldest first, each left-out kind said
  const total = () => files.reduce((a, f) => a + f.size, 0);
  const shed = [
    ['Claude Code conversations', isConv],
    ['Chat turns', (f) => f.g === 'records' && f.p.startsWith('state/chat-turns/')],
    ['Work history', (f) => f.g === 'records' && f.p.startsWith('state/work-history/')],
    ['Inbox media', (f) => f.g === 'desk' && f.p.startsWith('media/')],
  ];
  for (const [what, pick] of shed) {
    if (total() <= limit) break;
    const list = files.filter(pick).map((f) => ({ f, at: f.at ?? (lst(f.file) || { mtimeMs: 0 }).mtimeMs })).sort((a, b) => a.at - b.at);
    const gone = new Set();
    let over = total() - limit;
    for (const x of list) {
      if (over <= 0) break;
      gone.add(x.f);
      over -= x.f.size;
    }
    if (gone.size) {
      const out = [...gone];
      left.push(leftRow(`${what}, the oldest`, out.length, out.reduce((a, f) => a + f.size, 0), `over the ${Math.round(limit / 1024 ** 3) || 2} GB a backup holds`));
      files = files.filter((f) => !gone.has(f));
    }
  }
  if (total() > limit) throw fail(413, `Hoprig's own state is more than a backup holds (${Math.round(limit / 1024 ** 3) || 2} GB) even without conversations, chat turns, Work history and Inbox media`, 'too-big');

  const counts = {};
  for (const f of files) counts[f.g] = (counts[f.g] || 0) + 1;
  const manifest = { v: 1, made: now, home, version, conversations, counts, files: files.length, size: total(), pointers, gateway: gw, desk: dk, left, chats: g.facts.chats, schedules: g.facts.schedules, providers: g.facts.providers.map((p) => p.name) };
  for (const f of files) delete f.at;
  return { files, manifest };
}

// ---- where each file lands ----

const NAME_ENV = /^[a-z0-9][a-z0-9._-]{0,79}\.env$/i;

/** May a restore take this file of a backup at all? Only the names a backup writes, whatever the file says. */
export function allowedBackupEntry(g, p) {
  const [first, ...rest] = String(p).split('/');
  switch (g) {
    case 'backup':
      return p === 'manifest.json';
    case 'settings':
      return p === 'hubprov.json' || allowedEntry(g, p);
    case 'providers':
    case 'records':
    case 'schedules':
    case 'map':
    case 'credentials':
      return allowedEntry(g, p);
    case 'gateway':
      return p === 'export.json' || p === 'passphrase';
    case 'desk':
      return p === 'desk.sqlite' || (first === 'media' && rest.length > 0) || (first === 'api' && rest.length === 1 && DESK_KEY.test(rest[0])) || (first === 'accounts' && deskAccountFile(rest.join('/')));
    case 'connectors':
      return p === 'connectors.json' || p === 'chats.json' || (first === 'keys' && rest.length === 1 && NAME_ENV.test(rest[0]));
    case 'host':
      return HOST_NAME.test(p);
    case 'store':
      return STORE_NAME.test(p);
    case 'assistant':
      return p === 'audit.jsonl' || ((first === 'state' || first === 'config') && rest.length > 0 && !(first === 'state' && ASSISTANT_LEFT.has(rest[0])));
    case 'work':
      if (first === 'brain') return rest.length > 0;
      if (first === 'config') return rest.length === 2 && Object.hasOwn(WORK_KEYS, rest[0]) && WORK_KEYS[rest[0]].includes(rest[1]);
      if (first !== 'state' || !rest.length) return false;
      return (WORK_STATE.includes(rest[0]) && rest.length > 1 && !WORK_LEFT.has(rest.join('/'))) || (rest.length === 1 && WORK_FILES.includes(rest[0]));
    default:
      return false;
  }
}

/** The place of a file of a backup on this computer: Move's place for its groups, and the backup's own ones. */
export function placeOfBackup(g, p, { dir, home = os.homedir(), from = null, to = home } = {}) {
  const [first, ...rest] = p.split('/');
  const json = (x) => x.endsWith('.json');
  switch (g) {
    case 'backup':
      return { kind: 'meta' };
    case 'settings':
      if (p === 'hubprov.json') return { kind: 'file', abs: path.join(configDir(), p), text: true };
      return movePlaceOf(g, p, { dir, home, from, to });
    case 'gateway':
      return { kind: p === 'passphrase' ? 'gateway-passphrase' : 'gateway-export' };
    case 'desk':
      if (p === 'desk.sqlite') return { kind: 'file', abs: storeFile(), text: false, sqlite: true };
      return { kind: 'file', abs: path.join({ media: mediaDir, api: apiKeysDir, accounts: accountsDir }[first](), ...rest), text: false };
    case 'connectors':
      if (first === 'keys') return { kind: 'file', abs: path.join(configDir(), 'connectors', ...rest), text: false };
      if (p === 'chats.json') return { kind: 'file', abs: path.join(stateDir(), 'connectors', 'chats.json'), text: true };
      return { kind: 'file', abs: path.join(configDir(), 'connectors.json'), text: true };
    case 'host':
    case 'store':
      return { kind: 'file', abs: path.join(configDir(), g, p), text: false };
    case 'assistant':
      if (p === 'audit.jsonl') return { kind: 'file', abs: path.join(stateDir(), 'assistant-audit.jsonl'), text: false };
      return { kind: 'file', abs: path.join(first === 'state' ? stateDir() : configDir(), 'assistant', ...rest), text: json(p) };
    case 'work':
      if (first === 'brain') return { kind: 'file', abs: path.join(brainDir(dir), 'work', ...rest), text: false };
      if (first === 'config') return { kind: 'file', abs: path.join(configDir(), ...rest), text: false };
      return { kind: 'file', abs: path.join(stateDir(), ...rest), text: json(p) };
    default:
      return movePlaceOf(g, p, { dir, home, from, to });
  }
}
