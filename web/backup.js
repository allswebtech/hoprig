// The backup on the page (docs/BACKUP.md), in two places and no page of its own:
//   backupRow()   one row on Computers → Before you format this computer: the last backup, Back up now, Set up
//   Settings → Backup: the same row, and where backups go and when (one Save); the recovery code once, in a sheet
// The words are in backupwords.js. A restore is a terminal's command (said on the row), never a press of the page.
import { api, btn, copyText, fill, h, link, openSheet, toast } from './lib.js';
import { registerSettingsPage } from './registry.js';
import { field, fold, panel, radioCards, saveBar } from './shell.js';
import * as W from './backupwords.js';

/** The recovery code, shown once: it is never shown again. */
export function showCode(code) {
  return openSheet({ title: W.CODE_TITLE, keep: true }, (close) => [
    h('p.sheet-text', W.CODE_TEXT),
    h('p.backup-code.mono', { 'aria-label': `Recovery code ${code.split('').join(' ')}` }, code),
    h('p.hint', W.WHERE_TO_KEEP),
    h('div.savebar',
      btn('secondary', { icon: 'copy', label: 'Copy', onclick: async () => toast((await copyText(code)) ? 'Copied' : 'Could not copy: write it down instead') }),
      btn('primary', { label: W.CODE_DONE, onclick: () => close(true) })),
  ]);
}

/** The row: the last backup in one line and one button. → { el, stop } */
export function backupRow({ setUp = true } = {}) {
  const line = h('span', { 'aria-live': 'polite' }, 'Looking…');
  const again = h('p.hint');
  const actions = h('div.savebar.start');
  let timer = null;
  let alive = true;
  async function paint() {
    clearTimeout(timer);
    let v;
    try {
      v = (await api('/api/backup')) || {};
    } catch (e) {
      if (alive) line.textContent = e.message;
      return;
    }
    if (!alive) return;
    line.textContent = W.lastLine(v);
    again.textContent = v.set ? W.restoreLine(v) : '';
    fill(actions,
      v.set ? btn('secondary', { icon: 'upload', label: 'Back up now', disabled: v.running, onclick: now }) : null,
      setUp ? h('a.btn.ghost', { href: link('#/settings/backup') }, v.set ? 'Change' : 'Set up') : null);
    if (v.running) timer = setTimeout(paint, 2000);
  }
  async function now() {
    try {
      await api('/api/backup/now', {});
    } catch (e) {
      toast(e, { kind: 'error' });
    }
    paint();
  }
  paint();
  const el = panel({ icon: 'archive', title: W.ROW_TITLE, desc: line }, actions, again);
  return { el, paint, stop: () => { alive = false; clearTimeout(timer); } };
}

/** Settings → Backup: the row, then where and when, saved at once with one button. */
function settingsPage({ isAlive }) {
  const row = backupRow({ setUp: false });
  const form = h('div');
  const state = { kind: 'github', path: W.DEFAULT_FOLDER, repo: '', endpoint: '', bucket: '', prefix: '', id: '', secret: '', daily: W.DEFAULT_TIME, on: true, keep: 7, conversations: 'recent' };
  const input = (key, attrs = {}) => h('input.field', { value: state[key], autocapitalize: 'off', spellcheck: 'false', oninput: (e) => (state[key] = e.target.value), ...attrs });
  function draw() {
    fill(form,
      h('p.field-label', { id: 'bk-where' }, 'Where backups go'),
      // the chosen place says its one sentence; the others only their names
      radioCards('bk-where', W.WHERE.map((x) => ({ value: x.kind, title: x.label, sub: x.kind === state.kind ? x.hint : null })), state.kind, (k) => { state.kind = k; draw(); }, { labelledBy: 'bk-where' }),
      state.kind === 'folder' ? field('Folder', input('path')) : null,
      state.kind === 'github' ? field('Repository (optional)', input('repo', { placeholder: 'hoprig-backups' })) : null,
      state.kind === 's3' ? [
        field('Address', input('endpoint', { placeholder: 'https://s3.example.com', inputmode: 'url' })),
        field('Bucket', input('bucket')),
        field('Key id', input('id', { autocomplete: 'off' })),
        field('Secret key', input('secret', { type: 'password', autocomplete: 'new-password' })),
      ] : null,
      h('label.fieldrow', h('span.field-label', 'Every day at'),
        h('div.inlineform', h('input.field', { type: 'time', value: state.daily, disabled: !state.on, oninput: (e) => (state.daily = e.target.value), 'aria-label': 'Time of the daily backup' }),
          h('label.check', h('input', { type: 'checkbox', checked: state.on, onchange: (e) => { state.on = e.target.checked; draw(); } }), h('span', 'Every day')))),
      fold('settings-backup', 'More',
        field('Keep the newest', h('input.field', { type: 'number', min: 1, max: 100, value: state.keep, oninput: (e) => (state.keep = Number(e.target.value)) })),
        field('Claude Code conversations', h('select.field', { onchange: (e) => (state.conversations = e.target.value) },
          [['recent', 'The last 7 days'], ['all', 'All of them'], ['none', 'None']].map(([v, t]) => h('option', { value: v, selected: v === state.conversations }, t)))),
        btn('ghost', { label: 'Make a new recovery code', onclick: () => save({ newCode: true }) })),
      saveBar('Save', () => save({})));
  }
  async function save(extra) {
    const target = state.kind === 'folder' ? { kind: 'folder', path: state.path.trim() } : state.kind === 'github' ? { kind: 'github', ...(state.repo.trim() ? { repo: state.repo.trim() } : {}) } : { kind: 's3', endpoint: state.endpoint.trim(), bucket: state.bucket.trim() };
    const body = { target, daily: state.on ? state.daily : null, keep: state.keep, conversations: state.conversations, ...extra, ...(state.kind === 's3' && state.id ? { s3Key: { id: state.id.trim(), secret: state.secret.trim() } } : {}) };
    const r = await api('/api/backup/setup', body);
    state.secret = '';
    row.paint();
    if (r.code) await showCode(r.code);
  }
  // What is set up already fills the form.
  api('/api/backup').then((v) => {
    if (!isAlive()) return;
    if (v.set) {
      const t = v.target;
      Object.assign(state, { kind: t.kind, on: Boolean(v.daily), daily: v.daily || W.DEFAULT_TIME, keep: v.keep, conversations: v.conversations }, t.kind === 'folder' ? { path: t.path } : t.kind === 'github' ? { repo: t.repo } : { endpoint: t.endpoint, bucket: t.bucket });
    }
    draw();
  }, () => draw());
  return [row.el, panel({ title: 'Where and when' }, form)];
}

registerSettingsPage({
  id: 'backup', title: 'Backup', icon: 'archive', order: 72, onlyHere: true, desc: W.DESC,
  summary: async () => W.summaryLine(await api('/api/backup')),
  render: settingsPage,
});
