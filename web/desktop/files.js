// Files: the folders of a computer (GET /api/files/list and the rest of src/desktop/files.mjs), with name, size,
// date and kind, a path bar, sort, hidden files on request. A text file opens in the Editor app at that file, a
// picture in a small viewer, anything else as a download (always a download, never a page of the dashboard). New
// folder and file, rename, "Copy to" and "Move to" with a folder picker, delete into Hoprig's own trash (put back,
// empty), upload (a button, or files dropped on the window), pack into a .tar.gz and unpack, find by name.
// It reaches as far as the dashboard's one setting allows (Settings → Security: the allowed folders or everything).
// mount(root, { machine, query, open, place }): `query` the address's (path, select), `open(app, hash)` opens
// another app (the Editor), `place(query, title)` keeps where it is (the window's layout, the page's address).
import { icon } from '../icons.js';
import { add, api, at, bytes, copyText, fill, h, link, prefs, promptSheet, tildePath, toast } from '../lib.js';
import { store } from '../store.js';
import { ARCHIVE, crumbsOf, download, findBox, joinPath, kindWord, openKind, openText, promptOpen, splitPath, trashView, viewPicture } from './files-parts.js';
import { fileOps } from './files-ops.js';
import { openMenu, withMenu } from './menu.js';
import { changedAt, errorLine, errorText, poll, sortBy, table } from './native.js';

/** The home folder of computer `machine` (null: this one), as its entry in the session poll says; '' when not known. */
const homeOf = (machine) => String((store.all.find((x) => x.machine === (machine || null)) || {}).home || '');

/** What Files reaches (`reach` of /api/files/list), its folders under ~ when `home` is that computer's home. */
export function reachWords(reach, home) {
  if (reach.kind === 'everything') return 'Files reaches everything your user can open on this computer.';
  const tops = reach.tops.map((t) => tildePath(t, home));
  return `Files reaches ${tops.length === 1 ? 'one folder' : `${tops.length} folders`}: ${tops.join(', ')}.`;
}

export function mount(root, { machine, query = new URLSearchParams(), open = () => {}, place = () => {} }) {
  const call = (p, body) => api(at(machine, p), body);
  let cur = null; // the folder's answer
  let hidden = prefs.get('files.hidden', false) === true;
  let mode = 'folder'; // 'folder' | 'find' | 'trash'
  let found = null; // the answer of a find
  let saidHome = ''; // the home the reach line was said with: the session poll can name it later (walk F71), then again
  let sel = new Set(); // names (folder) or full paths (find) chosen
  let anchor = null; // where a Shift press reaches from
  let stopTrash = null;
  let pending = query.get('select'); // a name to choose once the folder is read
  let asked = null; // why the folder of the address is not the one shown (a line above the list)
  const back = [];
  const note = h('div');
  const status = h('span.dapp-status.dfiles-count', { role: 'status' });
  const busy = h('span.dapp-status', { role: 'status', 'aria-live': 'polite' });
  const crumbs = h('nav.dfiles-crumbs', { 'aria-label': 'Path' });
  const reach = h('span.dfiles-reach');
  const t = table('Files', [
    { key: 'name', label: 'Name', w: 'minmax(160px, 2fr)', narrow: 'minmax(0, 1fr)' },
    { key: 'size', label: 'Size', w: '84px', num: true, narrow: 'auto' },
    { key: 'mtime', label: 'Modified', w: '130px', num: true, narrow: false },
    { key: 'kindWord', label: 'Kind', w: '110px', narrow: false },
    { key: 'act', label: '', sort: false, w: '40px', narrow: '40px' },
  ], { sort: { key: 'name', desc: false }, onSort: () => draw() });
  t.el.classList.add('dfiles-table');
  const view = h('div.dapp-view');
  const none = h('p.dapp-note', { role: 'status', hidden: true }); // a find that found nothing says so
  const findField = findBox({ find: (v) => find(v), clear: () => mode === 'find' && toFolder() });
  const tool = (ic, label, run, extra = {}) => h('button.btn.secondary.small.dfiles-tool', { type: 'button', title: label, 'aria-label': label, onclick: run, ...extra }, icon(ic, { size: 14 }), h('span.dapp-word', label));
  const iconBtn = (ic, label, run) => h('button.dapp-btn', { type: 'button', title: label, 'aria-label': label, onclick: run }, icon(ic, { size: 15 }));
  const backBtn = iconBtn('back', 'Back', () => back.length && go(back.pop(), { push: false }));
  const upBtn = iconBtn('folderUp', 'Up one folder', () => cur && cur.parent && go(cur.parent));
  const hiddenBtn = tool('eye', 'Hidden files', () => {
    hidden = !hidden;
    prefs.set('files.hidden', hidden);
    hiddenBtn.setAttribute('aria-pressed', String(hidden));
    load();
  }, { 'aria-pressed': String(hidden) });
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    uploadAll(files);
  } });
  // One bar of tools: what can be made here, or, while something is chosen, what can be done with it. It keeps its
  // height either way (one line, words giving way to icons in a narrow window), so the rows never move between the
  // two presses of a double press.
  const toolsBar = h('div.dapp-bar.dfiles-tools');
  const selActs = h('span.dfiles-selacts', { role: 'group', 'aria-label': 'What is chosen' });

  // ---------- reading ----------

  async function load() {
    if (!cur && !query.get('path')) return go(null, { push: false });
    return go(cur ? cur.path : query.get('path'), { push: false, keep: true });
  }
  async function go(p, { push = true, keep = false, why = null } = {}) {
    let r;
    try {
      r = await call(`/api/files/list?${new URLSearchParams({ ...(p ? { path: p } : {}), ...(hidden ? { hidden: '1' } : {}) })}`);
    } catch (e) {
      // The folder of the address cannot be shown (outside the reach, or not there): the top, and a line that says why.
      if (!cur && p) {
        const t = errorText(e).replace(/\.$/, '');
        return go(null, { push: false, why: (r) => h('p.dapp-note', { role: 'status' }, `Could not open ${p}: ${t.charAt(0).toLowerCase()}${t.slice(1)}. Showing ${splitPath(r.path).name || r.path} instead.`) });
      }
      fill(note, errorLine(e));
      return;
    }
    if (push && cur && cur.path !== r.path) back.push(cur.path);
    const moved = !cur || cur.path !== r.path;
    cur = r;
    if (moved && !keep) sel = new Set();
    if (moved) anchor = null;
    sel = new Set([...sel].filter((n) => r.entries.some((e) => e.name === n)));
    if (pending && r.entries.some((e) => e.name === pending)) sel = new Set([pending]);
    pending = null;
    if (moved) asked = why ? why(r) : null;
    fill(note, asked);
    if (mode === 'find' && moved) mode = 'folder';
    paintCrumbs();
    if (moved) place(new URLSearchParams({ path: r.path }).toString(), splitPath(r.path).name || r.path);
    draw();
  }
  function paintCrumbs() {
    fill(crumbs, crumbsOf(cur, (to) => go(to)), iconBtn('pencil', 'Type a path', () => typePath()));
    backBtn.disabled = !back.length;
    upBtn.disabled = !cur.parent;
    // The words give way (…) in a narrow window, the link stays whole; on a phone the line wraps (desktop.css).
    saidHome = homeOf(machine);
    const words = reachWords(cur.reach, homeOf(machine));
    fill(reach, h('span.dfiles-reach-text', { title: words }, words), h('a', { href: link('#/settings/security', machine) }, 'Change in Settings'));
  }
  async function typePath() {
    const asked = promptSheet({ title: 'Go to a folder', text: 'Its full path on this computer.', value: cur ? cur.path : '', ok: 'Go', label: 'Folder path', check: (v) => (v.trim() ? '' : 'Type a path.') });
    // The folder shown is there to change, not to add to: it is chosen, so what is typed replaces it.
    const field = document.querySelector('dialog.sheet[open] input.field');
    if (field) field.select();
    const p = await asked;
    if (p) go(p.trim());
  }

  // ---------- drawing ----------

  const isFind = () => mode === 'find';
  /** The rows shown: a folder's entries, or what a find found ({ name, path, kind } with the folder as `where`). */
  function rows() {
    if (isFind()) return found.matches.map((m) => ({ ...splitPath(m.path), path: m.path, kind: m.kind, size: m.size ?? null, mtime: m.mtime ?? null, where: whereOf(m.path), key: m.path }));
    return cur.entries.map((e) => ({ ...e, path: joinPath(cur.path, e.name), key: e.name }));
  }
  /** The folder of what a find found, from the folder looked in; null when it is that folder. */
  const whereOf = (p) => (splitPath(p).dir === found.path ? null : splitPath(p).dir.slice(found.path.length).replace(/^[\\/]+/, ''));
  function draw() {
    if (!cur || mode === 'trash') return;
    const nothing = isFind() && !found.matches.length;
    none.hidden = !nothing;
    fill(none, nothing ? `Nothing with "${findField.value.trim()}" in its name in ${splitPath(found.path).name || found.path} or its folders.` : null);
    const list = sortBy(rows().map((e) => ({ ...e, kindWord: kindWord(e) })), t.sort.key, t.sort.desc);
    // Folders first whatever the order, as in every file manager.
    list.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'dir' ? -1 : 1));
    t.draw(list.map((e) => ({
      key: e.key,
      cls: sel.has(e.key) ? 'dapp-picked' : null,
      cells: [
        h('button.dfiles-name', { type: 'button', title: e.path, dataset: { key: e.key } },
          icon(e.kind === 'dir' ? 'folder' : ARCHIVE.test(e.name) ? 'archive' : 'text', { size: 15 }),
          h('span.dfiles-label', e.name), e.link ? h('span.badge.soft', 'link') : null,
          e.where ? h('span.dfiles-where', { title: splitPath(e.path).dir }, e.where) : null),
        h('span.dapp-dim', e.kind === 'dir' ? '–' : bytes(e.size)),
        h('span.dapp-dim', e.mtime ? changedAt(e.mtime) : ''),
        h('span.dapp-dim', e.kindWord),
        h('button.dapp-btn.dfiles-more', { type: 'button', title: `More for ${e.name}`, 'aria-label': `More for ${e.name}`, dataset: { key: e.key } }, icon('more', { size: 15 })),
      ],
    })));
    const n = cur.entries.length;
    status.textContent = isFind() ? `${found.matches.length}${found.truncated ? '+' : ''} found${found.timedOut ? ' (the search stopped at its time limit)' : ''}`
      : `${n}${cur.truncated ? '+' : ''} ${n === 1 ? 'item' : 'items'}${sel.size ? ` · ${sel.size} chosen` : ''}`;
    paintSelBar();
  }

  /** What can be done with what is chosen: buttons at the end of the bar of tools (words in their menu, ⋯). */
  function paintSelBar() {
    if (!sel.size) {
      fill(selActs);
      return placeSel();
    }
    const one = sel.size === 1 ? chosen()[0] : null;
    const act = (ic, label, run) => h('button.dapp-btn.dfiles-act', { type: 'button', title: label, 'aria-label': label, onclick: run }, icon(ic, { size: 15 }));
    fill(selActs,
      h('span.dapp-status.dfiles-chosen', `${sel.size} chosen`),
      one ? act('external', 'Open', () => openEntry(one)) : null,
      one && one.kind === 'file' ? act('download', 'Download', () => download(machine, one.path)) : null,
      one ? act('pencil', 'Rename', () => renameIt(one)) : null,
      act('copy', 'Copy to…', () => transfer(true)),
      act('swap', 'Move to…', () => transfer(false)),
      isFind() ? null : act('archive', 'Pack into an archive', () => packIt()),
      // Deleting keeps its word at every width: it is the one that loses something.
      h('button.btn.secondary.small.dfiles-delete', { type: 'button', title: 'Move to the trash', onclick: () => trashIt() }, icon('trash', { size: 14 }), h('span', 'Delete')),
      act('x', 'Choose none', () => {
        sel = new Set();
        draw();
      }));
    placeSel();
  }
  // Where the bar of tools cannot hold them as well (a phone), what is chosen gets a line of its own under the list:
  // every act in sight, and the rows above it do not move between the two presses of a double press.
  function placeSel() {
    if (selActs.parentNode !== toolsBar) add(toolsBar, selActs);
    selActs.className = 'dfiles-selacts';
    if (!sel.size || toolsBar.scrollWidth <= toolsBar.clientWidth + 1) return;
    selActs.className = 'dfiles-selacts dapp-bar';
    t.el.after(selActs);
  }

  // ---------- choosing and opening ----------

  const entryOf = (key) => rows().find((e) => e.key === key) || null;
  const chosen = () => rows().filter((e) => sel.has(e.key));

  function choose(key, e = {}) {
    if (e.shiftKey && anchor) {
      const order = [...t.el.querySelectorAll('.dapp-tbody [data-key]')].map((r) => r.dataset.key).filter((k, i, a) => a.indexOf(k) === i);
      const [a, b] = [order.indexOf(anchor), order.indexOf(key)].sort((x, y) => x - y);
      if (a >= 0 && b >= 0) sel = new Set(order.slice(a, b + 1));
    } else if (e.ctrlKey || e.metaKey) {
      if (sel.has(key)) sel.delete(key);
      else sel.add(key);
      anchor = key;
    } else {
      sel = new Set([key]);
      anchor = key;
    }
    draw();
  }

  async function openEntry(e) {
    if (e.kind === 'dir') return go(e.path);
    const how = openKind(e);
    if (how === 'picture') return viewPicture(machine, e.path);
    if (how === 'archive') {
      const ok = await promptOpen(e, 'Unpack it into a new folder next to it, or download it.', [['unpack', 'Unpack'], ['download', 'Download']]);
      if (ok === 'unpack') unpackIt(e);
      if (ok === 'download') download(machine, e.path);
      return;
    }
    if (how === 'download' || how === 'too-large') {
      const ok = await promptOpen(e, openText(e), [['download', 'Download']]);
      if (ok === 'download') download(machine, e.path);
      return;
    }
    inEditor(e);
  }

  /** The editor on folder `dir`. */
  const folderInEditor = (dir, name) => open('editor', `#/code?${new URLSearchParams({ dir })}`, { title: name });

  /** The editor on the repository the file is in (else its folder), at that file. */
  function inEditor(e) {
    const { dir } = splitPath(e.path);
    const top = !isFind() && cur.project && (e.path.startsWith(`${cur.project}/`) || e.path.startsWith(`${cur.project}\\`)) ? cur.project : dir;
    const rel = e.path.slice(top.length).replace(/^[\\/]+/, '').split('\\').join('/');
    open('editor', `#/code?${new URLSearchParams({ dir: top, file: rel })}`, { title: e.name });
  }

  const ops = fileOps({ machine, busy, cur: () => cur, chosen, isFind, clear: () => (sel = new Set()), load, after: async (msg, select) => {
    if (msg) toast(msg);
    if (select) pending = select;
    await load();
  } });
  const { make, renameIt, transfer, trashIt, packIt, unpackIt, uploadAll, downloadFolder } = ops;

  async function find(text) {
    if (!text.trim()) return toFolder();
    busy.textContent = 'Looking…';
    try {
      const r = await call(`/api/files/find?${new URLSearchParams({ path: cur.path, q: text.trim(), ...(hidden ? { hidden: '1' } : {}) })}`);
      if (findField.value.trim() !== text.trim()) return; // typed on since: a later find answers
      found = r;
      mode = 'find';
      sel = new Set();
      draw();
    } catch (e) {
      toast(errorText(e), { kind: 'error', ms: 7000 });
    } finally {
      busy.textContent = '';
    }
  }
  function toFolder() {
    mode = 'folder';
    found = null;
    findField.value = '';
    sel = new Set();
    if (cur) place(new URLSearchParams({ path: cur.path }).toString(), splitPath(cur.path).name || cur.path);
    show();
  }
  function toTrash() {
    mode = 'trash';
    sel = new Set();
    // The window says it shows the trash; its address keeps the folder, where a reload comes back to.
    if (cur) place(new URLSearchParams({ path: cur.path }).toString(), 'Trash');
    show();
  }

  // ---------- the menu of a row, presses and keys ----------

  function rowMenu(key) {
    if (!sel.has(key)) choose(key);
    const many = sel.size > 1;
    const e = entryOf(key);
    if (!e) return null;
    return [
      many ? null : { label: e.kind === 'dir' ? 'Open' : openKind(e) === 'editor' ? 'Open in Editor' : 'Open', icon: e.kind === 'dir' ? 'folder' : 'external', run: () => openEntry(e) },
      !many && e.kind === 'file' ? { label: 'Download', icon: 'download', run: () => download(machine, e.path) } : null,
      !many && e.kind === 'dir' ? { label: 'Download as .tar.gz', icon: 'download', run: () => downloadFolder(e) } : null,
      !many && e.kind === 'dir' ? { label: 'Open in Editor', icon: 'code', run: () => folderInEditor(e.path, e.name) } : null,
      !many && ARCHIVE.test(e.name) ? { label: 'Unpack here', icon: 'archive', run: () => unpackIt(e) } : null,
      !many ? { label: 'Rename', icon: 'pencil', run: () => renameIt(e) } : null,
      { label: 'Copy to…', icon: 'copy', run: () => transfer(true) },
      { label: 'Move to…', icon: 'swap', run: () => transfer(false) },
      isFind() ? null : { label: 'Pack into an archive', icon: 'archive', run: () => packIt() },
      !many ? { label: 'Copy the path', icon: 'clipboard', run: async () => toast((await copyText(e.path)) ? 'Path copied' : 'Could not copy') } : null,
      null,
      { label: 'Move to the trash', icon: 'trash', danger: true, run: () => trashIt() },
    ].filter((x, i, a) => x !== null || (i > 0 && a[i - 1] !== null));
  }

  t.el.addEventListener('click', (e) => {
    const more = e.target.closest('.dfiles-more');
    const row = e.target.closest('.dapp-tbody [data-key]');
    if (!row) return;
    const key = row.dataset.key;
    if (more) {
      const r = more.getBoundingClientRect();
      const items = rowMenu(key);
      if (items) openMenu(r.left, r.bottom, items, 'File');
      return;
    }
    // One press chooses, two open; on a touch screen one tap opens, as there is no hovering to see first.
    if (e.pointerType === 'touch' && !e.shiftKey) {
      const it = entryOf(key);
      if (it) openEntry(it);
      return;
    }
    choose(key, e);
  });
  t.el.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.dapp-tbody [data-key]');
    const it = row && !e.target.closest('.dfiles-more') ? entryOf(row.dataset.key) : null;
    if (it) openEntry(it);
  });
  withMenu(t.el, (e) => {
    const row = e.target.closest && e.target.closest('.dapp-tbody [data-key]');
    return row ? rowMenu(row.dataset.key) : mode === 'folder' ? [{ label: 'New folder', icon: 'folderPlus', run: () => make('dir') }, { label: 'New file', icon: 'filePlus', run: () => make('file') }, { label: 'Upload files', icon: 'upload', run: () => fileInput.click() },
      null, { label: 'Open this folder in Editor', icon: 'code', run: () => folderInEditor(cur.path, splitPath(cur.path).name || cur.path) }] : null;
  }, 'Files');
  root.addEventListener('keydown', (e) => {
    if (mode === 'trash' || e.target.closest('input, textarea, .sheet')) return;
    const names = [...t.el.querySelectorAll('.dfiles-name')];
    const i = names.indexOf(document.activeElement);
    const key = i >= 0 ? names[i].dataset.key : null;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && names.length) {
      e.preventDefault();
      const next = names[Math.max(0, Math.min(names.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)))];
      next.focus();
      choose(next.dataset.key, e.shiftKey ? e : {});
    } else if (e.key === 'Enter' && key) {
      e.preventDefault();
      const it = entryOf(key);
      if (it) openEntry(it);
    } else if (e.key === ' ' && key) {
      e.preventDefault();
      choose(key, { ctrlKey: true });
    } else if (e.key === 'Delete' && sel.size) trashIt();
    else if (e.key === 'F2' && sel.size === 1) renameIt(chosen()[0]);
    else if (e.key === 'Backspace' && cur && cur.parent && mode === 'folder') go(cur.parent);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && mode !== 'trash') {
      e.preventDefault();
      sel = new Set(rows().map((r) => r.key));
      draw();
    }
  });

  // Files dropped from the computer the browser runs on: uploaded into the folder shown.
  root.addEventListener('dragover', (e) => {
    if (mode !== 'folder' || !e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    root.classList.add('dfiles-drop');
  });
  root.addEventListener('dragleave', (e) => {
    if (!root.contains(e.relatedTarget)) root.classList.remove('dfiles-drop');
  });
  root.addEventListener('drop', (e) => {
    root.classList.remove('dfiles-drop');
    if (mode !== 'folder' || !e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    uploadAll([...e.dataTransfer.files]);
  });

  // ---------- the window ----------

  fill(toolsBar, tool('folderPlus', 'New folder', () => make('dir')), tool('filePlus', 'New file', () => make('file')), tool('upload', 'Upload', () => fileInput.click()),
    findField, hiddenBtn, tool('trashBack', 'Trash', () => toTrash()), h('span.desk-grow'), selActs);
  const folderBars = [h('div.dapp-bar.dfiles-path', backBtn, upBtn, crumbs), toolsBar];
  const foot = h('div.dfiles-foot', status, busy, reach);
  const sizer = new ResizeObserver(() => {
    root.classList.toggle('dfiles-tight', root.clientWidth > 0 && root.clientWidth < 1100);
    placeSel();
  });
  sizer.observe(root);
  function show() {
    if (stopTrash) stopTrash();
    stopTrash = null;
    if (mode === 'trash') {
      fill(view);
      stopTrash = trashView(view, machine, { done: () => toFolder(), changed: () => {} });
      return;
    }
    fill(view, folderBars, note, none, t.el, foot, fileInput);
    draw();
  }
  fill(root, view);
  root.classList.add('dapp-files');
  show();
  const live = poll(root, () => (mode === 'folder' ? load() : null), 15000);
  const offHome = store.subscribe(() => cur && homeOf(machine) !== saidHome && paintCrumbs()); // "~/…", not the full path
  return () => {
    live.stop();
    offHome();
    sizer.disconnect();
    t.stop();
    if (stopTrash) stopTrash();
  };
}
