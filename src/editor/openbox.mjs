// The editor's Open folder and Open file box: a typed full path ("~" is the home folder) completed from one folder's
// names, and where a full path opens. Every folder listed and every path opened is held to paths.mjs (locate): no
// private folder (no-ai), no git folder, no file or folder with a sign-in, none of Hoprig's own, symlinks resolved
// first. A relative path is refused: the box has no folder of its own to start from.
//
//   GET /api/code/complete?path   { dir, entries: [{ name, kind: dir | file, path }], truncated }
//   GET /api/code/where?path      { dir } (a folder) | { dir, file } (a file: its repository, else its own folder)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isOwnFolder } from '../server/folders.mjs';
import { planItem } from './codeopen.mjs';
import { fsError } from './files.mjs';
import { fail, isGitName, isPrivateName, isSecret, locate } from './paths.mjs';

export const COMPLETE_MAX = 50;
const SEP = /[\\/]/;

/** The typed path as a full one: "~" and "~/..." are the home folder. Throws 400 for anything else that is not full. */
export function fullPath(typed) {
  if (typeof typed !== 'string' || !typed.trim() || typed.length > 4096 || typed.includes('\0')) throw fail(400, 'type a full path');
  let p = typed.trim();
  if (p === '~' || /^~[\\/]/.test(p)) p = path.join(os.homedir(), p.slice(1));
  if (!path.isAbsolute(p)) throw fail(400, 'type a full path: it starts with / or ~');
  return p;
}

/** The names in the folder of `typed` that start with its last part (any case), folders first. */
export function complete(typed, roots, { max = COMPLETE_MAX } = {}) {
  const full = fullPath(typed);
  const open = SEP.test(full.slice(-1));
  const dir = path.resolve(open ? full : path.dirname(full));
  const start = open ? '' : path.basename(full).toLowerCase();
  const at = locate(dir, roots);
  let list;
  try {
    if (!fs.statSync(at.abs).isDirectory()) throw fail(400, 'that is not a folder');
    list = fs.readdirSync(at.abs, { withFileTypes: true });
  } catch (e) {
    throw fsError(e);
  }
  const out = [];
  for (const d of list) {
    const n = d.name;
    if (!n.toLowerCase().startsWith(start) || (n.startsWith('.') && !start.startsWith('.')) || isGitName(n) || isPrivateName(n)) continue;
    const p = path.join(at.abs, n);
    if (isSecret(p) || isOwnFolder(p)) continue;
    let kind = d.isDirectory() ? 'dir' : d.isFile() ? 'file' : null;
    if (d.isSymbolicLink()) {
      try {
        kind = fs.statSync(locate(p, roots).abs).isDirectory() ? 'dir' : 'file'; // only where it may be opened
      } catch {
        kind = null;
      }
    }
    if (kind) out.push({ name: n, kind, path: p });
    if (out.length > max * 4) break; // a folder of many thousands: enough to choose from
  }
  out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) : a.kind === 'dir' ? -1 : 1));
  return { dir: at.abs, entries: out.slice(0, max), truncated: out.length > max };
}

/** Where the full path `typed` opens in the editor: { dir } or { dir, file }. */
export function where(typed, roots) {
  const p = planItem({ path: path.resolve(fullPath(typed)) }, null, roots);
  return p.file ? { dir: p.dir, file: p.file } : { dir: p.dir };
}
