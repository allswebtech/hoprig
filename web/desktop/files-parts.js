// Parts of Files (files.js): what a file is by its name, the folder picker of "Copy to" and "Move to", the picture
// viewer, an upload with its progress, a download, and the trash's own view with "Put back" and "Empty".
import { icon } from '../icons.js';
import { add, api, at, bytes, confirmSheet, fill, h, openSheet, toast, url } from '../lib.js';
import { errorLine, errorText, sortBy, table, when } from './native.js';

export const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
export const ARCHIVE = /\.(tar|tar\.gz|tgz|tar\.bz2|tbz2?|tar\.xz|txz|zip)$/i;
// Kinds that are never text: offered as a download (an archive also to unpack), never opened in the editor.
const BINARY = /\.(pdf|exe|dll|so|dylib|bin|iso|img|dmg|deb|rpm|apk|ipa|jar|class|o|a|wasm|pyc|mp3|wav|flac|ogg|mp4|mkv|mov|avi|webm|ico|bmp|tiff?|psd|heic|woff2?|ttf|otf|eot|sqlite3?|db|7z|rar|xz|gz|bz2|zst|docx?|xlsx?|pptx?|odt|ods)$/i;
export const EDITOR_MAX = 5 * 1024 * 1024; // the editor opens files up to this size

/** How Files opens a file: 'picture' | 'archive' | 'download' (not text) | 'too-large' (text, past EDITOR_MAX) | 'editor'. */
export function openKind(e) {
  if (PICTURE.test(e.name)) return 'picture';
  if (ARCHIVE.test(e.name)) return 'archive';
  if (BINARY.test(e.name)) return 'download';
  if ((e.size || 0) > EDITOR_MAX) return 'too-large';
  return 'editor';
}

/** Why a file that is only downloaded is not opened here, in a sentence. */
export const openText = (e) => (openKind(e) === 'too-large'
  ? `This file is too large to open in the editor (${bytes(e.size)}; the editor opens files up to ${EDITOR_MAX / 1024 / 1024} MB). It can be downloaded.`
  : 'This kind of file is not shown here. It can be downloaded.');

/** The sheet of a file Files does not open itself: `text` says why, `actions` [[value, label]] (the last one first). */
export const promptOpen = (e, text, actions) => openSheet({ title: e.name, subtitle: `${kindWord(e)}${e.size !== null && e.size !== undefined ? ` · ${bytes(e.size)}` : ''}` }, (close) => [
  h('p.sheet-text', text),
  h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Cancel'),
    actions.map(([v, label], i) => h(`button.btn.${i === actions.length - 1 ? 'primary' : 'secondary'}`, { type: 'button', onclick: () => close(v) }, label))),
]);

/**
 * The field of Find by name: it finds as one types (a moment after the last key, or at once on Enter); emptied, by its
 * cross or by hand, or on Escape, `clear()` goes back to the folder.
 */
export function findBox({ find, clear }) {
  let timer = null;
  return h('input.field.dapp-filter', { type: 'search', placeholder: 'Find by name', 'aria-label': 'Find by name in this folder', title: 'Find by name in this folder', autocomplete: 'off', spellcheck: 'false',
    oninput: (e) => {
      clearTimeout(timer);
      const v = e.target.value;
      if (!v.trim()) return void clear();
      timer = setTimeout(() => find(v), 300);
    },
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        clearTimeout(timer);
        find(e.target.value);
      }
      if (e.key === 'Escape') clear();
    } });
}

/** What an entry is, in a word for the Kind column. */
export function kindWord(e) {
  if (e.kind === 'dir') return 'Folder';
  if (PICTURE.test(e.name)) return 'Picture';
  if (ARCHIVE.test(e.name)) return 'Archive';
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(e.name);
  return ext ? `${ext[1].toUpperCase()} file` : 'File';
}

/** The parent folder and the name of a full path (either slash). */
export function splitPath(p) {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return { dir: i <= 0 ? p.slice(0, i + 1) || p : p.slice(0, i), name: p.slice(i + 1) };
}
export const joinPath = (dir, name) => (/[\\/]$/.test(dir) ? `${dir}${name}` : `${dir}${dir.includes('\\') && !dir.includes('/') ? '\\' : '/'}${name}`);

/** The path of folder answer `cur` as crumbs from its top: each a button that goes there (`go(path)`), the last one where it is. */
export function crumbsOf(cur, go) {
  const rest = cur.path.slice(cur.top.length).split(/[\\/]/).filter(Boolean);
  const parts = [[cur.top === '/' ? 'Computer' : splitPath(cur.top).name || cur.top, cur.top]];
  let p = cur.top;
  for (const s of rest) parts.push([s, (p = joinPath(p, s))]);
  return parts.map(([name, to], i) => [
    i ? h('span.dfiles-sep', { 'aria-hidden': 'true' }, icon('chevronRight', { size: 12 })) : null,
    i === parts.length - 1 ? h('span.dfiles-crumb', { 'aria-current': 'location', title: to }, name)
      : h('button.dfiles-crumb', { type: 'button', title: to, onclick: () => go(to) }, name),
  ]);
}

/** The address of a file's bytes on computer `m`: shown (a picture) or always as a download. */
export const rawUrl = (m, p, download) => url(at(m, `/api/files/raw?${new URLSearchParams({ path: p, ...(download ? { download: '1' } : {}) })}`));

/** Save the file at `p` as a download (the server sends it as an attachment: it is never shown as a page). */
export function download(m, p) {
  const a = h('a', { href: rawUrl(m, p, true), download: splitPath(p).name, hidden: true });
  add(document.body, a);
  a.click();
  a.remove();
}

/** A picture in a sheet, with its download. */
export function viewPicture(m, p) {
  const { name } = splitPath(p);
  return openSheet({ title: name, subtitle: p, wide: true }, (close) => [
    h('div.dfiles-viewer', h('img', { src: rawUrl(m, p, false), alt: name, onerror: (e) => e.target.replaceWith(h('p.dapp-note', 'This picture could not be shown.')) })),
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Close'),
      h('button.btn.primary', { type: 'button', onclick: () => download(m, p) }, icon('download', { size: 16 }), h('span', 'Download'))),
  ]);
}

/**
 * Pick a folder of computer `m`, starting at `start`: "Copy to" and "Move to". Resolves its full path or null.
 */
export function pickFolder(m, start, { title, ok, count = 2 }) {
  return openSheet({ title, subtitle: `Open the folder to put ${count === 1 ? 'it' : 'them'} in, then choose it.` }, (close) => {
    let cur = null;
    const where = h('nav.dfiles-crumbs', { 'aria-label': 'Path' });
    const rows = h('div.dfiles-picklist', { role: 'list' });
    // Up as an icon, as in Files, so the crumbs have the room for the folder one is in.
    const upBtn = h('button.dapp-btn', { type: 'button', title: 'Up one folder', 'aria-label': 'Up one folder', onclick: () => cur && cur.parent && go(cur.parent) }, icon('folderUp', { size: 15 }));
    const okBtn = h('button.btn.primary', { type: 'button', onclick: () => cur && close(cur.path) }, ok);
    async function go(p) {
      fill(rows, h('p.dapp-note', 'Reading…'));
      try {
        cur = await api(at(m, `/api/files/list?${new URLSearchParams({ path: p })}`));
      } catch (e) {
        fill(rows, errorLine(e));
        return;
      }
      fill(where, crumbsOf(cur, go));
      where.scrollLeft = where.scrollWidth; // a long path gives way at its start: the folder one is in stays in sight
      upBtn.disabled = !cur.parent;
      const dirs = cur.entries.filter((e) => e.kind === 'dir');
      fill(rows, dirs.length ? dirs.map((d) => h('button.dfiles-pick', { type: 'button', role: 'listitem', onclick: () => go(joinPath(cur.path, d.name)) }, icon('folder', { size: 16 }), h('span', d.name), icon('chevronRight', { size: 14 })))
        : h('p.dapp-note', 'No folders in here.'));
    }
    go(start);
    return [h('div.dapp-bar', upBtn, where), rows, h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Cancel'), okBtn)];
  });
}

/**
 * Upload `file` into folder `dir` of computer `m` (raw bytes, as the hub's rule for uploads wants), with its progress
 * in `status`. A name that is taken asks whether to replace the file. Resolves the answer, or null when skipped.
 */
export async function uploadFile(m, dir, file, status) {
  const send = (replace) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest(); // not fetch: XHR reports the progress of an upload
    xhr.open('POST', url(at(m, `/api/files/upload?${new URLSearchParams({ dir, name: file.name, ...(replace ? { replace: '1' } : {}) })}`)));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) status.textContent = `Uploading ${file.name}: ${Math.round((e.loaded / e.total) * 100)} % of ${bytes(e.total)}`;
    };
    xhr.onload = () => {
      let body = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status === 200) resolve(body);
      else reject(Object.assign(new Error(body.error || `The upload failed (${xhr.status})`), { status: xhr.status, code: body.code }));
    };
    xhr.onerror = () => reject(new Error('The upload stopped: the connection was lost'));
    xhr.send(file);
  });
  try {
    return await send(false);
  } catch (e) {
    if (e.status !== 409 || e.code !== 'exists') throw e;
    const yes = await confirmSheet({ title: `Replace ${file.name}?`, text: `A file named ${file.name} is in this folder already. Replacing it puts the uploaded one in its place.`, ok: 'Replace', danger: true });
    return yes ? send(true) : null;
  } finally {
    status.textContent = '';
  }
}

/** The trash's view in `box`: what is in it, "Put back" each, "Empty". `done()` goes back to the folder. */
export function trashView(box, m, { done, changed }) {
  const call = (p, body) => api(at(m, p), body);
  const note = h('div');
  const status = h('span.dapp-status', { role: 'status' });
  const t = table('Trash', [
    { key: 'name', label: 'Name', w: 'minmax(140px, 1.2fr)', narrow: 'minmax(0, 1fr)' },
    { key: 'from', label: 'Where it was', w: 'minmax(160px, 1.6fr)', narrow: false },
    { key: 'at', label: 'Deleted', w: '130px', num: true, narrow: false },
    { key: 'act', label: '', sort: false, w: '120px', narrow: 'auto' },
  ], { sort: { key: 'at', desc: true }, onSort: () => draw() });
  let items = [];
  const emptyBtn = h('button.btn.secondary.small', { type: 'button', onclick: () => empty() }, icon('trash', { size: 14 }), h('span', 'Empty the trash'));
  function draw() {
    t.draw(sortBy(items, t.sort.key, t.sort.desc).map((i) => ({
      key: i.id,
      cells: [
        h('span.dfiles-name.dapp-strong', { title: i.name }, icon(i.kind === 'dir' ? 'folder' : 'text', { size: 15 }), h('span.dfiles-label', i.name)),
        h('span.dapp-dim.mono', { title: i.from }, splitPath(i.from).dir),
        h('span.dapp-dim', when(i.at)),
        h('button.btn.secondary.small.dapp-act', { type: 'button', title: `Put ${i.name} back`, onclick: () => putBack(i) }, icon('undo', { size: 14 }), h('span.dapp-word', 'Put back')),
      ],
    })));
    status.textContent = items.length ? `${items.length} in the trash` : 'The trash is empty';
    emptyBtn.disabled = !items.length;
  }
  async function load() {
    try {
      items = (await call('/api/files/trash')).items;
      fill(note);
    } catch (e) {
      fill(note, errorLine(e));
    }
    draw();
  }
  async function putBack(i) {
    try {
      const r = await call('/api/files/trash/restore', { id: i.id });
      toast(`${i.name} is back in ${splitPath(r.path).dir}`);
      changed();
    } catch (e) {
      toast(errorText(e), { kind: 'error', ms: 8000 });
    }
    load();
  }
  async function empty() {
    const yes = await confirmSheet({ title: 'Empty the trash?', text: items.length === 1 ? '1 thing goes for good: it cannot be put back.' : `${items.length} things go for good: they cannot be put back.`, ok: 'Empty the trash', danger: true });
    if (!yes) return;
    try {
      await call('/api/files/trash/empty', { confirm: true });
      toast('The trash is empty');
    } catch (e) {
      toast(errorText(e), { kind: 'error', ms: 8000 });
    }
    load();
  }
  fill(box,
    h('div.dapp-bar', h('button.btn.secondary.small', { type: 'button', onclick: done }, icon('back', { size: 14 }), h('span', 'Back to the files')), emptyBtn, h('span.desk-grow'), status),
    h('p.hint.dapp-hint', 'Things deleted in Files on this computer stay here until they are put back or the trash is emptied.'),
    note, t.el);
  load();
  return () => t.stop();
}
