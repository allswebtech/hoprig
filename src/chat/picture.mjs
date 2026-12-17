// A picture a chat names, for its picture viewer (web/chat/imageview.js): GET /api/chats/<id>/picture?path=
// `path` is what the chat said: an absolute path, or a path relative to the chat's folder. A reply often names a
// picture by its file name only, though it lies in another folder (a helper wrote it there, the chat read it there):
// such a path is looked for in the chat's folder first, then among the files and folders the chat's own events name
// (a tool's path, a path in a tool's answer, in a reply or in the owner's message), newest first.
//
// What is sent, behind the dashboard's sign-in (a page's cookie, or another dashboard's token through the hub):
//   - only a real picture: PNG, JPEG, GIF or WebP by its first bytes, whatever its name says, at most PICTURE_MAX;
//   - only a file inside the folders Files may open (folders.mjs reachRoots), or one the chat's events name (the file
//     itself, or a file in a folder they name whose name they say too);
//   - never a file that holds a sign-in or lies in a credentials, secrets or key folder, a private folder (no-ai),
//     git's own folder or the dashboard's own folders, all judged after symlinks are resolved.
// Each refusal says the path and why ({ error, path }), so the viewer can say it.
import fs from 'node:fs';
import path from 'node:path';
import { isGitName, isPrivateName, isSecret } from '../editor/paths.mjs';
import { isOwnFolder, realOr, within } from '../server/folders.mjs';

export const PICTURE_MAX = 50 * 1024 * 1024;
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
// A folder whose name says it holds keys: never shown, whatever the reach.
const KEY_FOLDER = /^(credentials(\.unused-.*)?|secrets?|\.ssh|\.gnupg|\.aws|\.password-store)$/i;
// An absolute picture path inside a text: POSIX or a drive letter, up to a space, a quote or a bracket.
const IN_TEXT = /(?:^|[\s'"`(<[=:,])((?:\/|[A-Za-z]:[\\/])[^\s'"`()<>|;*?]*\.(?:png|jpe?g|gif|webp))(?=$|[\s'"`)>\],.;:!?])/gim;
// A picture's file name inside a text.
const NAME_IN_TEXT = /[^\s'"`()<>|;*?\\/[\]]+\.(?:png|jpe?g|gif|webp)(?=$|[^A-Za-z0-9])/gi;

const fail = (status, message, at) => Object.assign(new Error(message), { status, details: { path: at } });
const isAbs = (p) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);

/** The kind of a picture by its first bytes: image/png, image/jpeg, image/gif, image/webp, or null. */
export function pictureType(b) {
  if (!b || b.length < 3) return null;
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * What the chat's events name: { files } absolute picture paths, { folders } their folders and the folders a tool
 * was pointed at, { names } the picture file names said anywhere; each oldest first.
 */
export function namedPictures(events) {
  const files = [];
  const folders = [];
  const names = new Set();
  const addFile = (p) => {
    const f = path.resolve(p);
    files.push(f);
    folders.push(path.dirname(f));
    names.add(path.basename(f));
  };
  const scan = (t) => {
    if (typeof t !== 'string' || !t) return;
    for (const m of t.matchAll(IN_TEXT)) addFile(m[1].replace(/\\/g, '/').replace(/^\/([A-Za-z]:\/)/, '$1'));
    for (const m of t.matchAll(NAME_IN_TEXT)) names.add(m[0]);
  };
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || typeof e !== 'object') continue;
    if (e.kind === 'tool' && e.input && typeof e.input === 'object') {
      for (const [k, v] of Object.entries(e.input)) {
        if (typeof v !== 'string') continue;
        if ((k === 'file_path' || k === 'notebook_path' || k === 'path') && isAbs(v) && PICTURE.test(v)) addFile(v);
        else if (k === 'path' && isAbs(v)) folders.push(path.resolve(v));
        else scan(v);
      }
    } else if (e.kind === 'tool-result' || e.kind === 'text' || e.kind === 'user') scan(e.text);
  }
  return { files, folders, names };
}

/** The real path of `p` checked against the locks that hold whatever the reach; throws 403 with the path and why. */
function locked(real, shown) {
  const parts = real.split(/[\\/]+/).filter(Boolean);
  if (isSecret(real) || parts.some((s) => KEY_FOLDER.test(s))) throw fail(403, `${shown} is in a folder that holds keys or a sign-in: the dashboard never shows it`, shown);
  if (parts.some((s) => isPrivateName(s))) throw fail(403, `${shown} is in a private folder: the dashboard never opens it`, shown);
  if (parts.some((s) => isGitName(s))) throw fail(403, `${shown} is in git's own folder`, shown);
  if (isOwnFolder(real)) throw fail(403, `${shown} is in the dashboard's own folders`, shown);
}

/**
 * The file chat events name for `asked` (as the chat said it), with { cwd } the chat's folder, { roots } the folders Files may
 * open. → { file (real path), type, size }; throws { status, message, details: { path } }.
 */
export function findPicture(asked, { cwd = '', events = [], roots = [] } = {}) {
  const said = String(asked || '').trim();
  if (!said || said.length > 4096 || said.includes('\0') || !PICTURE.test(said)) throw fail(400, 'name a png, jpeg, gif or webp file', said);
  // The chat's events are read only when needed: a file name not in the chat's folder, a file outside the reach.
  let named = null;
  const names = () => (named ||= namedPictures(events));
  const isFile = (t) => {
    try {
      return fs.statSync(t).isFile();
    } catch {
      return false;
    }
  };
  const tries = [];
  let at = null;
  if (isAbs(said)) tries.push(path.resolve(said));
  else {
    const rel = said.replace(/^\.[\\/]/, '');
    if (rel.split(/[\\/]/).some((s) => s === '..') || rel.startsWith('~')) throw fail(400, 'a picture path cannot go up', said);
    if (cwd) tries.push(path.join(cwd, rel));
    if (!tries.some(isFile)) {
      const tail = `/${rel.replace(/\\/g, '/')}`;
      for (const f of [...names().files].reverse()) if (f.replace(/\\/g, '/').endsWith(tail)) tries.push(f);
      for (const d of [...names().folders].reverse()) tries.push(path.join(d, rel));
    }
  }
  at = [...new Set(tries)].find(isFile) || null;
  const shown = at || tries[0] || said;
  if (!at) throw fail(404, `There is no picture at ${shown}`, shown);
  const real = realOr(at);
  locked(real, shown);
  if (!roots.some((r) => within(real, r))) {
    const n = names();
    const realFiles = new Set(n.files.map(realOr));
    const nameSaid = new Set(n.folders.map(realOr)).has(path.dirname(real)) && n.names.has(path.basename(real));
    if (!realFiles.has(real) && !realFiles.has(path.resolve(at)) && !nameSaid) {
      throw fail(403, `${shown} is outside the folders Files may open, and this chat never named it`, shown);
    }
  }
  return { file: real, shown };
}

/**
 * Send the picture `found` (findPicture) into `res`: checked on the open file itself (a plain file, its first bytes a
 * picture, not too big), never as a page of this site.
 */
export async function sendPicture(found, res) {
  const { file, shown } = found;
  let fh;
  try {
    fh = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
  } catch {
    throw fail(404, `There is no picture at ${shown}`, shown);
  }
  let type;
  let size;
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw fail(400, `${shown} is not a file`, shown);
    if (st.size > PICTURE_MAX) throw fail(413, `${shown} is too big to show here (${Math.round(st.size / 1048576)} MB)`, shown);
    const head = Buffer.alloc(16);
    const { bytesRead } = await fh.read(head, 0, 16, 0);
    type = pictureType(head.subarray(0, bytesRead));
    if (!type) throw fail(415, `${shown} is not a picture: its content is not PNG, JPEG, GIF or WebP`, shown);
    size = st.size;
  } catch (e) {
    await fh.close();
    throw e;
  }
  const name = path.basename(file);
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': String(size),
    'Content-Disposition': `inline; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  await new Promise((resolve) => {
    const stream = fh.createReadStream({ start: 0 });
    stream.on('error', () => res.destroy());
    res.on('close', () => {
      stream.destroy();
      resolve();
    });
    stream.pipe(res);
  });
}
