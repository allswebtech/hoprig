// Files for the chat's composer: the @ picker's search inside the chat's folder, and the files of a message (what
// the upload route saved) turned into what the coding tool reads: a picture goes in as an image, any other file is
// named in the text (@path) and read by the coding tool itself.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readCommand } from '../gitread.mjs';
import { within } from '../server/folders.mjs';

const LIST_MAX = 20_000; // files of one folder looked at
const SHOWN_MAX = 50;
const CACHE_MS = 10_000;
const SKIP = new Set(['.git', 'node_modules', '.hg', '.svn', 'dist', 'build', '.next', '.cache', '__pycache__', '.venv', 'venv', 'target']);
const cache = new Map(); // folder → { at, files }

/**
 * The folder's files, relative: git's list (tracked and untracked, not ignored) where it is a repository, else a walk.
 * git goes through the reader, so the folder's own git settings never start a program; when the reader cannot read
 * them, the walk.
 */
async function listFiles(cwd) {
  // quotepath off: a name with a letter outside ASCII comes as it is, not as git's quoted form that names no file.
  const c = await readCommand(cwd, ['-c', 'core.quotepath=false', 'ls-files', '-co', '--exclude-standard']);
  return new Promise((resolve) => {
    if (c.refused) return walkFiles(cwd, resolve);
    execFile(c.argv[0], c.argv.slice(1), { cwd, env: c.env, timeout: 5000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, out) => {
      if (!err) return resolve(out.split('\n').filter(Boolean).slice(0, LIST_MAX));
      walkFiles(cwd, resolve);
    });
  });
}

/** The folder's files without git (no repository, or its settings could not be read). */
function walkFiles(cwd, resolve) {
  const files = [];
  const walk = (dir, rel, depth) => {
    if (files.length >= LIST_MAX || depth > 8) return;
    let names = [];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of names) {
      if (files.length >= LIST_MAX) return;
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) {
        if (!SKIP.has(d.name)) walk(path.join(dir, d.name), r, depth + 1);
      } else if (d.isFile()) files.push(r);
    }
  };
  walk(cwd, '', 0);
  resolve(files);
}

/** How well `file` matches `q`: the letters of q in order, better when in the file's name and close together; -1 when not. */
function score(file, q) {
  const f = file.toLowerCase();
  const bare = f.endsWith('/') ? f.slice(0, -1) : f; // a folder ("src/parts/") is named by its last part
  const name = bare.slice(bare.lastIndexOf('/') + 1);
  if (name.startsWith(q)) return 1000 - f.length;
  if (name.includes(q)) return 800 - f.length;
  if (f.includes(q)) return 600 - f.length;
  let at = -1;
  let gaps = 0;
  for (const ch of q) {
    const n = f.indexOf(ch, at + 1);
    if (n < 0) return -1;
    if (at >= 0) gaps += n - at - 1;
    at = n;
  }
  return 300 - gaps - f.length / 10;
}

/** The folders that hold `files`, each ending in "/" ("src/", "src/parts/"), in the order first met. */
function foldersOf(files) {
  const out = new Set();
  for (const f of files) for (let i = f.indexOf('/'); i > 0; i = f.indexOf('/', i + 1)) out.add(f.slice(0, i + 1));
  return [...out];
}

/**
 * The @ picker: up to 50 files and folders of `cwd` (paths relative to it, a folder ending in "/") that match `q`, best
 * first; with nothing typed, the top folders and then the files (CHATREST-1).
 */
export async function searchFiles(cwd, q) {
  const now = Date.now();
  let hit = cache.get(cwd);
  if (!hit || now - hit.at > CACHE_MS) {
    const files = await listFiles(cwd);
    hit = { at: now, files, all: [...foldersOf(files), ...files] };
    cache.set(cwd, hit);
    if (cache.size > 50) cache.delete(cache.keys().next().value);
  }
  const query = String(q || '').trim().toLowerCase().replace(/^@/, '');
  if (!query) return [...hit.all.filter((f) => f.endsWith('/') && f.indexOf('/') === f.length - 1), ...hit.files].slice(0, SHOWN_MAX);
  return hit.all.map((f) => [f, score(f, query)]).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1]).slice(0, SHOWN_MAX).map(([f]) => f);
}

export const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
export const IMAGE_MAX = 5 * 1024 * 1024; // the Messages API's limit for one image
const ATTACH_MAX = 10;

/**
 * The real path of a chat's uploads folder, only while it is still inside the chat's folder (a repository can commit
 * `.uploads` as a symlink to anywhere; the upload route refuses to write there, and nothing is read from there either).
 * Throws { status: 404 } when it does not exist, { status: 400 } when it points out of the folder.
 */
export function uploadsReal(cwd, uploadsDir) {
  const fail = (status, msg) => Object.assign(new Error(msg), { status });
  let dir;
  let root;
  try {
    root = fs.realpathSync(cwd);
    dir = fs.realpathSync(uploadsDir);
  } catch {
    throw fail(404, 'upload the file first');
  }
  if (!within(dir, root) || dir === root) throw fail(400, 'the uploads folder is not inside the chat\'s folder');
  return dir;
}

/**
 * The files of a message, each a path the upload route returned. Only files inside `uploadsDir` (the chat folder's
 * uploads folder, real path, itself inside the folder) are taken. → { images: [{ mime, data }], mentions: ["@path"],
 * attachments: [{ type, name, mime }] }
 */
export function readAttachments(list, { cwd, uploadsDir }) {
  const fail = (msg) => Object.assign(new Error(msg), { status: 400 });
  if (!Array.isArray(list) || list.length > ATTACH_MAX) throw fail(`a message takes up to ${ATTACH_MAX} files`);
  if (!list.length) return { images: [], mentions: [], attachments: [] };
  let dir;
  try {
    dir = uploadsReal(cwd, uploadsDir);
  } catch (e) {
    throw fail(e.message);
  }
  const out = { images: [], mentions: [], attachments: [] };
  for (const a of list) {
    const p = a && typeof a.path === 'string' ? a.path : null;
    if (!p || !path.isAbsolute(p) || p.includes('\0')) throw fail('bad file');
    let real;
    try {
      real = fs.realpathSync(p);
    } catch {
      throw fail('that file is gone; upload it again');
    }
    if (!within(real, dir) || real === dir || !fs.statSync(real).isFile()) throw fail('only files uploaded to this chat can be attached');
    const name = path.basename(real);
    const mime = IMAGE_TYPES[path.extname(real).toLowerCase()];
    if (mime && fs.statSync(real).size <= IMAGE_MAX) {
      out.images.push({ mime, data: fs.readFileSync(real).toString('base64') });
      out.attachments.push({ type: 'image', name, mime });
    } else {
      const rel = path.relative(fs.realpathSync(cwd), real).split(path.sep).join('/');
      out.mentions.push(`@${/\s/.test(rel) ? `"${rel}"` : rel}`);
      out.attachments.push({ type: 'file', name, mime: mime || '' });
    }
  }
  return out;
}

/**
 * The start of a file the folder names, only when it is a plain file. Opened without waiting (a FIFO or a device in
 * its place would block the whole dashboard on a synchronous read) and checked on the open file itself, so nothing
 * can be swapped in between the check and the read. null for anything else.
 */
function smallFile(p, max = 4096) {
  let fd;
  try {
    fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    if (!fs.fstatSync(fd).isFile()) return null;
    const buf = Buffer.alloc(max);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, max, 0));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * The git branch the folder is on, for the status line: read from .git/HEAD (a worktree's .git file names where its
 * HEAD is), no git process. null when it is no repository or HEAD is detached.
 */
export function gitBranch(cwd) {
  try {
    let git = path.join(cwd, '.git');
    if (!fs.statSync(git).isDirectory()) {
      const m = /^gitdir:\s*(.+)\s*$/m.exec(smallFile(git) || '');
      if (!m) return null;
      git = path.resolve(cwd, m[1].trim());
    }
    const m = /^ref:\s*refs\/heads\/(.+)\s*$/.exec(smallFile(path.join(git, 'HEAD')) || '');
    return m ? m[1].trim().slice(0, 200) : null;
  } catch {
    return null;
  }
}
