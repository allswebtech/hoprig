// Where each file of a move lands on a computer, and how it is rewritten for it (confirm.mjs writes, moved.mjs puts
// a sealed backup back). One place, so the two never differ.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeDir, profilesDir, stateDir } from '../paths.mjs';
import { credsDir } from '../workspace/credlinks.mjs';
import { cleanRel as credentialsRel } from '../workspace/credmove.mjs';
import { mapFile } from '../workspace/map.mjs';
import { SIGNIN_FILES } from './bundle.mjs';

/** The folder name Claude Code makes of a folder's path (every character that is not a letter or digit becomes "-"). */
export const slugOf = (p) => String(p).replace(/[^A-Za-z0-9]/g, '-');

/**
 * `text` with the old home path replaced by the new one. A JSON file keeps a path as a string, so a Windows path is
 * there with each backslash doubled: that form is replaced as well (on Linux and macOS it is the same as the plain one).
 */
export function rewriteHome(text, from, to) {
  if (!from || !to || from === to) return text;
  const esc = (p) => JSON.stringify(String(p)).slice(1, -1);
  let out = String(text);
  if (esc(from) !== from) out = out.split(esc(from)).join(esc(to));
  return out.split(from).join(to);
}

/** The conversation folder of a path under the old home, as it is called under the new home. */
export function rewriteSlug(name, from, to) {
  if (!from || !to || from === to) return name;
  const a = slugOf(from);
  return name === a || name.startsWith(`${a}-`) ? slugOf(to) + name.slice(a.length) : name;
}

/**
 * The place of one file of the bundle on this computer, as { kind, abs }: kind 'file' (written as it is, or rewritten
 * when `text`), or 'config' / 'meta' / 'gateway' / 'follow' / 'schedules' (handled by confirm.mjs).
 * `from`, `to`: the old and the new home path.
 */
export function placeOf(g, p, { dir, home = os.homedir(), from = null, to = home } = {}) {
  const [first, ...rest] = p.split('/');
  switch (g) {
    case 'settings':
      return p === 'config.json' ? { kind: 'config' } : { kind: 'meta' };
    case 'providers':
      if (first === 'profiles') return { kind: 'file', abs: path.join(profilesDir(), ...rest), text: false };
      if (p === 'folder-providers.json') return { kind: 'file', abs: path.join(stateDir(), p), text: true };
      return { kind: 'gateways' };
    case 'gateway':
      return { kind: 'gateway' };
    case 'links':
      return { kind: 'follow' };
    case 'records':
      if (first === 'state') return { kind: 'file', abs: path.join(stateDir(), ...rest), text: rest.length === 1 && rest[0].endsWith('.json') };
      if (first === 'claude' && rest[0] === 'projects') return { kind: 'file', abs: path.join(claudeDir(), 'projects', rewriteSlug(rest[1], from, to), ...rest.slice(2)), text: false };
      return { kind: 'skip' };
    case 'schedules':
      return { kind: 'schedules' };
    case 'map':
      return { kind: 'file', abs: mapFile(dir), text: false };
    case 'credentials':
      return { kind: 'file', abs: path.join(credsDir(dir), ...p.split('/')), text: false, creds: true };
    case 'signin':
      return first === 'claude' ? { kind: 'file', abs: path.join(claudeDir(), ...rest), text: false } : { kind: 'file', abs: path.join(home, ...rest), text: false };
    default:
      return { kind: 'skip' };
  }
}

/** Make the folders above `file` (700 for each one made). */
export function mkParents(file, stopAt = null) {
  const made = [];
  const up = [];
  let cur = path.dirname(file);
  while (cur && !fs.existsSync(cur) && cur !== stopAt && cur !== path.dirname(cur)) {
    up.push(cur);
    cur = path.dirname(cur);
  }
  for (const d of up.reverse()) {
    fs.mkdirSync(d, { mode: 0o700 });
    fs.chmodSync(d, 0o700);
    made.push(d);
  }
  return made;
}

const STATE_FILES = new Set(['chats.json', 'chat-archived.json', 'session-names.json']);
const GW_FILES = /^(storage\.sqlite(-wal|-shm)?|server\.env|\.env|initial-admin-password\.txt|(db_backups|call_logs|logs)\/.+)$/;

/**
 * May the receiver take this file of a bundle at all? The sender builds the bundle, but the receiver does not trust it:
 * only the names a move carries (docs/MOVE.md). A sign-in file only by its two names, a state file only by its name, the
 * settings only as the one settings file. Anything else (a never-copied name, a path into the home) refuses the bundle.
 */
export function allowedEntry(g, p) {
  const [first, second, ...more] = String(p).split('/');
  switch (g) {
    case 'settings':
      return p === 'config.json' || p === 'meta.json';
    case 'providers':
      return (first === 'profiles' && /^[a-z0-9][a-z0-9_-]{0,31}\.env$/.test(second || '') && !more.length) || p === 'folder-providers.json' || p === 'gateways.json';
    case 'gateway':
      return GW_FILES.test(p);
    case 'links':
      return p === 'links.json';
    case 'records':
      if (first === 'state') return (STATE_FILES.has(second) && !more.length) || ((second === 'chat-turns' || second === 'work-history') && more.length > 0);
      return first === 'claude' && second === 'projects' && more.length > 0;
    case 'schedules':
      return p === 'last.json';
    case 'map':
      return p === 'workspace.json';
    case 'credentials':
      return credentialsRel(p) !== null; // what the credentials move itself carries: no .git, no move folder
    case 'signin':
      return SIGNIN_FILES.some((f) => `${f.base}/${f.p}` === p);
    default:
      return false;
  }
}
