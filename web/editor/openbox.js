// Open folder and Open file: a box for a full path that completes from the folders of the computer whose screen is
// open (src/editor/openbox.mjs), and the folders opened lately. Any folder or file this user can open, also outside
// the projects; the server refuses Hoprig's own folders, private folders and files that hold a sign-in.
import { api, fill, h, machine, openSheet, prefs, tildePath } from '../lib.js';
import { icon } from '../icons.js';
import { folderName, recentFolders } from './places.js';
import { codeHash } from './workbench.js';

/** A folder's path as the box shows it, ending in its separator, so the next name can be typed. */
export function asTyped(p, home = '') {
  const sep = p.includes('\\') && !p.includes('/') ? '\\' : '/';
  const s = tildePath(p, home);
  return s.endsWith(sep) ? s : `${s}${sep}`;
}

/** The refusal of the server in the box's words. */
export function whyText(e) {
  if (e.status === 404) return 'There is no such file or folder.';
  const m = String(e.message || 'It cannot be opened.');
  return `${m[0].toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? '' : '.'}`;
}

/** The sheet. `kind`: 'folder' (the list shows folders) or 'file' (folders and files). Opens what is chosen. */
export function openBox(kind = 'folder') {
  const folders = kind === 'folder';
  return openSheet({ title: folders ? 'Open folder' : 'Open file' }, (close) => {
    const start = prefs.get('editor.openAt', '') || '~/';
    const input = h('input.field.ed-pathbox', {
      type: 'text', value: start, autofocus: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go',
      'aria-label': folders ? 'Folder path' : 'File path', placeholder: '~/ or /',
    });
    const list = h('div.ed-pathlist', { role: 'list' });
    const why = h('p.form-error', { role: 'alert' });
    let seq = 0;
    let timer = null;
    let shown = [];

    const go = async (p) => {
      why.textContent = '';
      try {
        const r = await api(`/api/code/where?${new URLSearchParams({ path: p })}`);
        prefs.set('editor.openAt', asTyped(r.dir, window.__home || ''));
        close(true);
        location.hash = codeHash(r.dir, r.file ? { file: r.file } : {}, machine.current);
      } catch (e) {
        why.textContent = whyText(e);
      }
    };
    const into = (e) => {
      input.value = asTyped(e.path, window.__home || '');
      input.focus();
      load();
    };
    const row = (e) => h('button.ed-pathrow', { type: 'button', role: 'listitem', title: e.path, onclick: () => (e.kind === 'dir' ? into(e) : go(e.path)) },
      icon(e.kind === 'dir' ? 'folder' : 'text', { size: 16 }), h('span', e.name));
    async function load() {
      clearTimeout(timer);
      const v = input.value;
      const n = ++seq;
      if (!v.trim()) {
        shown = [];
        return fill(list);
      }
      try {
        const r = await api(`/api/code/complete?${new URLSearchParams({ path: v })}`);
        if (n !== seq) return;
        why.textContent = '';
        shown = folders ? r.entries.filter((e) => e.kind === 'dir') : r.entries;
        fill(list, shown.length ? shown.map(row) : h('p.muted.ed-pathnone', 'Nothing here starts with that.'));
      } catch (e) {
        if (n !== seq) return;
        shown = [];
        fill(list);
        why.textContent = whyText(e);
      }
    }
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(load, 150);
    });
    // Tab takes the first name in the list, as a terminal completes.
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.shiftKey && shown.length) {
        e.preventDefault();
        if (shown[0].kind === 'dir') into(shown[0]);
        else input.value = tildePath(shown[0].path, window.__home || '');
      }
    });
    queueMicrotask(() => {
      input.setSelectionRange(input.value.length, input.value.length);
      load();
    });
    const recent = recentFolders().filter((r) => (r.machine || null) === (machine.current || null)).slice(0, 5);
    return h('form', { onsubmit: (e) => {
      e.preventDefault();
      go(input.value);
    } },
    h('p.sheet-text', 'A full path on this computer. ~ is your home folder; Tab completes a name.'),
    input, why, list,
    recent.length ? h('div.ed-pathrecent', h('p.field-label', 'Opened lately'),
      recent.map((r) => h('a.ed-pathrow', { href: codeHash(r.dir, {}, r.machine || null), title: r.dir, onclick: () => close(true) }, icon('clock', { size: 16 }), h('span', folderName(r.dir)), h('span.muted', tildePath(r.dir))))) : null,
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Cancel'),
      h('button.btn.primary', { type: 'submit' }, 'Open')));
  });
}
