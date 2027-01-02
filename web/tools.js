// Tools: daily tools (voice, media) of this computer, added only on a press and removed to free the disk. This file is
// the list; a tool's own screen is web/tools/<page>.js, loaded when the tool is opened (#/tools/<id>).
import { api, btn, bytes, confirmSheet, fill, h, link, toast } from './lib.js';
import { registerPage } from './registry.js';
import { emptyState, errorBox, skeletonRows } from './shell.js';
import { store } from './store.js';

const PAGE_RE = /^[a-z][a-z0-9]{0,30}$/;

/** What a tool's row says under its line, and what it offers: { state, primary: 'add'|'open'|'stop'|null, remove }. */
export function toolRow(t) {
  if (t.adding) {
    const part = t.adding.total ? ` ${Math.floor((t.adding.done / t.adding.total) * 100)}% of ${bytes(t.adding.total)}` : '';
    return { state: `Adding…${part}`, primary: 'stop', remove: false, update: false };
  }
  const added = Boolean(t.installed);
  const ready = !t.needsAdd || added;
  if (!t.runs.ok) return { state: t.runs.why, primary: null, remove: added, update: false };
  const state = !t.needsAdd ? 'Nothing to download' : added ? `${bytes(t.installed.bytes)} on the disk${t.update ? ' · Update available' : ''}` : t.size ? `Download: ${bytes(t.size)}` : 'Not added';
  return { state, primary: ready ? 'open' : 'add', remove: added, update: added && t.update };
}

function viewTools({ frame, sub }) {
  store.viewing = null;
  const id = /^[a-z][a-z0-9-]{0,30}$/.test(sub) ? sub : '';
  let alive = true;
  let timer = null;
  let closeTool = null;
  const box = h('div.tl', skeletonRows(3));
  const title = h('span', 'Tools');
  frame({
    title,
    place: 'Tools',
    page: 'tools',
    intro: id ? null : 'Daily tools on this computer. Nothing is downloaded or runs until you press.',
    back: id ? link('#/tools') : null,
    backLabel: 'Tools',
    body: box,
  });

  async function press(e, t, what) {
    const button = e.currentTarget;
    if (what === 'remove' && !(await confirmSheet({ title: `Remove ${t.title}?`, text: `It is deleted from this computer and frees ${bytes(t.installed.bytes)}. You can add it again.`, ok: 'Remove', danger: true }))) return;
    button.disabled = true;
    try {
      const r = await api(`/api/tools/${t.id}/${what}`, {});
      if (what === 'remove') toast(`${t.title} removed: ${bytes(r.freed)} freed`);
    } catch (err) {
      toast(err, { kind: 'error' });
    }
    load();
  }

  function row(t) {
    const v = toolRow(t);
    return h('div.row.static.tl-row',
      h('span.row-main',
        h('span.row-title', t.title),
        h('span.row-sub', t.does),
        h('span.row-sub', v.state),
        t.failed ? h('span.form-error', t.failed) : null),
      h('span.tl-acts',
        v.remove ? btn('small ghost', { icon: 'trash', label: 'Remove', onclick: (e) => press(e, t, 'remove') }) : null,
        v.update ? btn('small secondary', { icon: 'refresh', label: 'Update', onclick: (e) => press(e, t, 'add') }) : null,
        v.primary === 'add' ? btn('small primary', { icon: 'download', label: 'Add', onclick: (e) => press(e, t, 'add') }) : null,
        v.primary === 'stop' ? btn('small secondary', { icon: 'stop', label: 'Stop', onclick: (e) => press(e, t, 'stop') }) : null,
        v.primary === 'open' ? h('a.btn.small.primary', { href: link(`#/tools/${t.id}`) }, 'Open') : null));
  }

  async function openTool(t) {
    title.textContent = t.title;
    const v = toolRow(t);
    if (v.primary !== 'open') {
      fill(box, h('div.rows', row(t)));
      return;
    }
    if (!PAGE_RE.test(t.page)) throw new Error('This tool has no screen.');
    const mod = await import(`./tools/${t.page}.js`);
    if (!alive) return;
    const screen = h('div.tl-tool');
    fill(box, screen);
    closeTool = mod.render({ box: screen, tool: t, isAlive: () => alive }) || null;
  }

  async function load() {
    clearTimeout(timer);
    try {
      const { tools } = await api('/api/tools');
      if (!alive) return;
      const t = id ? tools.find((x) => x.id === id) : null;
      if (id && t) await openTool(t);
      else if (id) fill(box, emptyState('grid', 'This computer has no such tool.', h('a.btn.primary', { href: link('#/tools') }, 'See Tools')));
      else fill(box, tools.length ? h('div.rows', tools.map(row)) : emptyState('grid', 'No tools yet.'));
      // Looked at again only while something is being added, and only while this page is open.
      if (!closeTool && tools.some((x) => x.adding)) timer = setTimeout(load, 1000);
    } catch (e) {
      if (alive) fill(box, errorBox(e, load));
    }
  }
  load();

  return () => {
    alive = false;
    clearTimeout(timer);
    closeTool?.();
  };
}

registerPage({ id: 'tools', title: 'Tools', icon: 'grid', group: 'more', order: 23, perComputer: true, render: viewTools });
