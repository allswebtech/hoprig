// Safe unpacking of a checked toolchain archive into an empty temporary folder, with the computer's own `tar` (Flutter's
// .tar.xz) and `unzip` (a .zip), started as programs with array arguments: no new dependency. On Windows a .zip is read
// by the system's own tar (bsdtar, which reads a .zip as it reads a tar), so a Windows computer needs no unzip.
//
//   1. The archive's list of entries is read FIRST and every entry checked: under the one top folder the kit expects,
//      no absolute path, no `..`, no link whose target leaves the top folder or holds a backslash, a colon or a NUL,
//      no hard link to outside it, nothing but files, folders and links. A tar that had to strip a leading `/` or `../`
//      from a name or a link target says so, and that refuses the archive too.
//   2. Then it is unpacked into the empty folder, without the archive's owners (tar --no-same-owner; unzip -n never
//      writes over a file).
//   1b. The sizes the list gives are summed: above the kit's ceiling, or above the free space of the disk, nothing is
//      unpacked (an archive that inflates far beyond its download would fill the disk of the workspace).
//   3. The result is walked with lstat once more: every link must still point inside, by its text and where the system
//      takes it (a chain of links can lead outside though each stays inside as text), and nothing else is there.
// With `links: false` (the browser kit: its zips hold none) an archive with any link, inside or not, is refused in 1 and
// in 3, so no link of an archive is ever followed.
// A refusal throws a FetchError (fetchkit.mjs); the caller removes the temporary folder.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FetchError, sizeWords } from './fetchkit.mjs';

const LIST_LIMIT = 64 << 20;
const UNPACK_MS = 30 * 60_000;

/** Run a program (array arguments, no input): { ok, code, stdout, stderr }. Output past the limit fails it. */
export function runTool(argv, { timeout = UNPACK_MS, env = process.env, signal } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      resolve({ ok: false, code: null, stdout: '', stderr: e.message });
      return;
    }
    const out = [];
    const err = [];
    let size = 0;
    let over = false;
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
    // A stop ends the program at once, not when it is done (the caller removes what it wrote).
    const stop = () => child.kill('SIGTERM');
    if (signal) {
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
    }
    child.stdout.on('data', (c) => {
      size += c.length;
      if (size > LIST_LIMIT) {
        over = true;
        child.kill('SIGTERM');
      } else out.push(c);
    });
    child.stderr.on('data', (c) => err.length < 200 && err.push(c));
    child.on('error', (e) => err.push(Buffer.from(e.message)));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', stop);
      resolve({ ok: code === 0 && !over, code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

/**
 * The tar to start (the first words of its argv). On Windows the system's own, %SystemRoot%\System32\tar.exe (bsdtar),
 * by its full path: the first tar on PATH is often Git for Windows' GNU tar, which reads C:\… as a remote host ("Cannot
 * connect to C: resolve failed"). Without the system's, a GNU tar is told the path is local (--force-local, which only
 * GNU tar knows); another tar is started as it is. Every other system: `tar` as PATH has it, nothing asked.
 * `run(argv)` answers `tar --version`; `exists` and `env` are the system's (a test gives Windows' own).
 */
export async function tarCommand(run = runTool, { platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  if (platform !== 'win32') return ['tar'];
  const own = systemTar(env);
  if (exists(own)) return [own];
  const v = await run(['tar', '--version']);
  return /GNU tar/i.test(String((v && v.stdout) || '')) ? ['tar', '--force-local'] : ['tar'];
}

/** Windows' own tar, %SystemRoot%\System32\tar.exe (bsdtar, in Windows 10 1803 and later), by its full path. */
function systemTar(env) {
  const root = Object.entries(env || {}).find(([k]) => /^(systemroot|windir)$/i.test(k))?.[1] || 'C:\\Windows';
  return path.win32.join(root, 'System32', 'tar.exe');
}

/**
 * The tar that reads a .zip here, or null for unzip. On Windows the system's own tar by its full path, when it is there
 * (bsdtar lists and unpacks a .zip as it does a tar, so the zip is checked as a tar is: checkTar); without it an unzip
 * on PATH. Linux and macOS: unzip, as PATH has it.
 */
export function zipTar({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  if (platform !== 'win32') return null;
  const own = systemTar(env);
  return exists(own) ? [own] : null;
}

/** The programs an archive of this kind needs here, missing ones named: [] when all are there. */
export function missingTools(kind, sys) {
  if (kind === 'zip' && zipTar(sys)) return [];
  const want = kind === 'zip' ? ['unzip'] : sys.platform === 'darwin' ? ['tar'] : ['tar', 'xz'];
  return want.filter((b) => !sys.has(b));
}

/** Does `rel` (posix, relative) stay inside the top folder `top`? */
const underTop = (rel, top) => rel === top || rel.startsWith(`${top}/`);

/** One entry's name: plain, relative, under `top`. */
function checkName(name, top) {
  const n = name.replace(/\/+$/, '');
  if (!n || name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw new FetchError('unpack', `the archive holds an absolute path (${name.slice(0, 200)}): refused`);
  if (n.split('/').includes('..')) throw new FetchError('unpack', `the archive holds a path with .. (${name.slice(0, 200)}): refused`);
  if (/[\0\\]/.test(n)) throw new FetchError('unpack', `the archive holds a name Hoprig does not take (${JSON.stringify(n.slice(0, 200))}): refused`);
  if (!underTop(path.posix.normalize(n), top)) throw new FetchError('unpack', `the archive holds ${n.slice(0, 200)}, outside its ${top}/ folder: refused`);
  return path.posix.normalize(n);
}

/**
 * A link's target with a backslash, a colon or a NUL, refused as in a name: Windows reads `C:/…`, `\…` and `..\…` as
 * ways out of the folder, and its tar writes a link's target as the archive has it. No kit's link holds one.
 */
function oddTarget(rel, target) {
  if (/[\0\\:]/.test(target)) throw new FetchError('unpack', `the archive holds a link with a backslash, a colon or a NUL in its target (${rel} → ${JSON.stringify(target.slice(0, 200))}): refused`);
}

/** A link at `rel` whose `target` is relative to its own folder: it must stay under `top`. */
function checkLinkTarget(rel, target, top) {
  if (!target || target.startsWith('/')) throw new FetchError('unpack', `the archive holds a link that points outside (${rel} → ${target.slice(0, 200)}): refused`);
  oddTarget(rel, target);
  const to = path.posix.normalize(path.posix.join(path.posix.dirname(rel), target));
  if (to.startsWith('../') || to === '..' || !underTop(to, top)) throw new FetchError('unpack', `the archive holds a link that points outside (${rel} → ${target.slice(0, 200)}): refused`);
}

/**
 * The names a listing gives, one per line (tar's default quoting turns a newline in a name into \n). Windows' tar ends
 * its lines with \r\n; a raw \r in a name is quoted by tar like the newline, so it never ends a line elsewhere.
 */
const linesOf = (text) => text.split(/\r?\n/).filter((l) => l !== '');

/** An entry's size in a listing line: GNU tar's "mode owner/group size …", bsdtar's "mode links owner group size …", unzip -Z's "mode version system size …". */
function sizeIn(line, kind) {
  const m = kind === 'zip' ? /^\S+\s+\S+\s+\S+\s+(\d+)\s/.exec(line) : /^\S+\s+\S+\/\S+\s+(\d+)\s/.exec(line) || /^\S+\s+\d+\s+\S+\s+\S+\s+(\d+)\s/.exec(line);
  if (!m) throw new FetchError('unpack', `the size of an entry could not be read (${line.slice(0, 200)}): refused`);
  return Number(m[1]);
}

/**
 * Read and check a tar archive's entries: `tar -tf` gives the names, `tar -tvf` (the same order) the type and a link's
 * target, all that follows the known name (" -> target" for a link, " link to target" for a hard link). bsdtar lists a
 * .zip in the same lines (a folder's name ends with /, a link's target follows " -> "), so Windows' own tar is checked
 * here. An owner's name and a link's target are the archive's own text, printed as they are: a line that holds
 * " <name> -> " twice cannot say where the target starts, and is refused.
 */
export async function checkTar(file, top, run = runTool, tar = ['tar'], { links = true } = {}) {
  const names = await run([...tar, '-t', '-f', file]);
  const long = await run([...tar, '-t', '-v', '-f', file]);
  if (!names.ok || !long.ok) throw new FetchError('unpack', `tar could not read the archive (${String(names.stderr || long.stderr).trim().split('\n').pop() || 'no reason given'})`);
  if (/Removing leading/i.test(`${names.stderr}\n${long.stderr}`)) throw new FetchError('unpack', 'the archive holds an absolute path or a .. in a name or a link: refused');
  const ns = linesOf(names.stdout);
  const ls = linesOf(long.stdout);
  if (!ns.length || ns.length !== ls.length) throw new FetchError('unpack', 'the archive\'s list of entries could not be read whole: refused');
  let bytes = 0;
  for (const [i, name] of ns.entries()) {
    const rel = checkName(name, top);
    const line = ls[i];
    const type = line[0];
    bytes += sizeIn(line, 'tar');
    if (!links && (type === 'l' || type === 'h' || line.includes(` ${name} link to `))) throw noLink(rel);
    // What follows the one copy of `sep` in the line, or null where there is none.
    const after = (sep) => {
      const at = line.indexOf(sep);
      if (at < 0) return null;
      if (line.indexOf(sep, at + 1) >= 0) throw new FetchError('unpack', `the archive's entry ${rel} could not be read: refused`);
      return line.slice(at + sep.length);
    };
    if (type === 'l') {
      const target = after(` ${name} -> `);
      if (target === null) throw new FetchError('unpack', `the archive's link ${rel} could not be read: refused`);
      checkLinkTarget(rel, target, top);
    } else if (type === 'h' || type === '-') {
      // bsdtar marks a hard link '-' and GNU tar 'h': either way " link to " says it is one, even where its target
      // ends with " <name>" as a file's line does.
      const target = after(` ${name} link to `);
      if (target === null) {
        if (type === 'h') throw new FetchError('unpack', `the archive's hard link ${rel} could not be read: refused`);
        if (!line.endsWith(` ${name}`)) throw new FetchError('unpack', `the archive's entry ${rel} could not be read: refused`);
        continue;
      }
      oddTarget(rel, target);
      if (target.startsWith('/') || target.split('/').includes('..') || !underTop(path.posix.normalize(target), top)) throw new FetchError('unpack', `the archive holds a hard link to outside (${rel} → ${target.slice(0, 200)}): refused`);
    } else if (type !== 'd') {
      throw new FetchError('unpack', `the archive holds ${rel}, which is neither a file, a folder nor a link: refused`);
    } else if (!line.endsWith(` ${name}`)) {
      throw new FetchError('unpack', `the archive's entry ${rel} could not be read: refused`);
    }
  }
  return { entries: ns.length, bytes };
}

/** Escape a name for unzip's own pattern matching ([, *, ? are patterns there). */
const zipPattern = (name) => name.replace(/[[*?]/g, (c) => `[${c}]`);

/** The refusal of a link where the kit takes none (`links: false`). */
const noLink = (rel) => new FetchError('unpack', `the archive holds a link (${rel}), and this one may hold none: refused`);

/** Read and check a zip archive's entries: `unzip -Z1` the names, `unzip -Z` (the same order) the type; a link's target is its content. */
export async function checkZip(file, top, run = runTool, { links = true } = {}) {
  const names = await run(['unzip', '-Z1', file]);
  const long = await run(['unzip', '-Z', file]);
  if (!names.ok || !long.ok) throw new FetchError('unpack', `unzip could not read the archive (${String(names.stderr || long.stderr).trim().split('\n').pop() || 'no reason given'})`);
  const ns = linesOf(names.stdout);
  // `unzip -Z`: two lines before the entries, one summary line after them.
  const ls = linesOf(long.stdout).slice(2, 2 + ns.length);
  if (!ns.length || ls.length !== ns.length) throw new FetchError('unpack', 'the archive\'s list of entries could not be read whole: refused');
  let bytes = 0;
  for (const [i, name] of ns.entries()) {
    const rel = checkName(name, top);
    const line = ls[i];
    if (!line.endsWith(` ${name}`)) throw new FetchError('unpack', `the archive's entry ${rel} could not be read: refused`);
    bytes += sizeIn(line, 'zip');
    if (line[0] === 'l' && !links) throw noLink(rel);
    if (line[0] === 'l') {
      const t = await run(['unzip', '-p', file, zipPattern(name)]);
      if (!t.ok) throw new FetchError('unpack', `the archive's link ${rel} could not be read: refused`);
      checkLinkTarget(rel, t.stdout, top);
    } else if (!['-', 'd', '?'].includes(line[0])) {
      throw new FetchError('unpack', `the archive holds ${rel}, which is neither a file, a folder nor a link: refused`);
    }
  }
  return { entries: ns.length, bytes };
}

/** The bytes free for this user on the disk that holds `dir` (null when it cannot be read). */
export function freeBytes(dir) {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

/**
 * Where the system takes the link `p` whose target is `t`: the system follows a link in the target before it applies a
 * `..` after it (in one folder, `p -> ..` and `e -> p/../../x` both stay inside as text, yet e leads outside), so the
 * real path is read by realpath(3) (Node's own realpathSync folds a link's target as text first in Node 24). A link
 * that leads nowhere yet: the real path of the longest part of its target that is there, the rest added as text.
 */
function landing(p, t) {
  const parts = t.split(path.sep === '\\' ? /[\\/]+/ : /\/+/);
  const from = fs.realpathSync.native(path.dirname(p));
  for (let n = parts.length; n > 0; n--) {
    try {
      return path.join(fs.realpathSync.native([from, ...parts.slice(0, n)].join(path.sep)), ...parts.slice(n));
    } catch {
      // that part is not there (or not a folder): one part less
    }
  }
  return path.join(from, ...parts);
}

/**
 * Walk `dir` with lstat (never through a link): every link points inside `dir`, by its text and where the system takes
 * it (landing), and nothing but files, folders, links is there.
 */
export function walkInside(dir, { links = true } = {}) {
  const root = path.resolve(dir);
  const real = fs.realpathSync.native(root);
  const inside = (to, r) => to === r || to.startsWith(r + path.sep);
  const stack = [root];
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) {
        if (!links) throw new FetchError('unpack', `after unpacking, ${path.relative(root, p)} is a link, and this archive may hold none: refused`);
        const t = fs.readlinkSync(p);
        if (path.isAbsolute(t) || !inside(path.resolve(path.dirname(p), t), root) || !inside(landing(p, t), real)) throw new FetchError('unpack', `after unpacking, ${path.relative(root, p)} points outside: refused`);
      } else if (st.isDirectory()) stack.push(p);
      else if (!st.isFile()) throw new FetchError('unpack', `after unpacking, ${path.relative(root, p)} is neither a file, a folder nor a link: refused`);
    }
  }
}

/**
 * Unpack `file` (kind 'tar.xz' or 'zip') into the empty folder `into`, checked before and after: → the path of its
 * top folder `top` inside `into`. `most`: the most it may unpack to (bytes, the sum of its entries' sizes); it must
 * also fit in the free space of the disk. A .zip goes through `zip` (a tar's argv; by default zipTar's answer) or,
 * when that is null, unzip. `platform`, `env` and `exists` are the system's (a test gives Windows' own).
 */
// `links: false`: an archive with any link is refused, before and after unpacking.
export async function unpackChecked(file, kind, into, top, { run = runTool, signal, most = Infinity, free = freeBytes, tar = null, zip, platform = process.platform, env = process.env, exists = fs.existsSync, links = true } = {}) {
  const stopped = () => new FetchError('stopped', 'the install was stopped', 'Start it again when you want it.');
  const go = (argv) => run(argv, { signal });
  const sys = { platform, env, exists };
  const tarArgv = kind === 'zip' ? (zip !== undefined ? zip : zipTar(sys)) : tar || (await tarCommand(go, sys));
  let size;
  try {
    size = (tarArgv ? await checkTar(file, top, go, tarArgv, { links }) : await checkZip(file, top, go, { links })).bytes;
  } catch (e) {
    throw signal && signal.aborted ? stopped() : e;
  }
  if (size > most) throw new FetchError('size', `the archive unpacks to ${sizeWords(size, false)}, more than Hoprig's ceiling of ${sizeWords(most, false)} for it: refused, nothing was unpacked`);
  const room = free(into);
  if (room !== null && size > room) throw new FetchError('size', `the archive unpacks to ${sizeWords(size, false)}, and the disk has ${sizeWords(room, false)} free: nothing was unpacked`, 'Make room on the disk, then run this again.');
  const r = tarArgv
    ? await go([...tarArgv, '-x', '-f', file, '-C', into, '--no-same-owner'])
    : await go(['unzip', '-q', '-n', file, '-d', into]);
  if (signal && signal.aborted) throw stopped();
  if (!r.ok) throw new FetchError('unpack', `${tarArgv ? 'tar' : 'unzip'} could not unpack it (${String(r.stderr).trim().split('\n').pop() || `exit ${r.code}`})`, 'Check that there is room on the disk, then run it again.');
  walkInside(into, { links });
  const names = fs.readdirSync(into);
  if (names.length !== 1 || names[0] !== top || !fs.lstatSync(path.join(into, top)).isDirectory()) throw new FetchError('unpack', `the archive did not unpack into one ${top}/ folder: refused`);
  return path.join(into, top);
}
