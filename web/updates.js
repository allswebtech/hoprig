// Settings → Version and updates (#/settings/updates): which version this is, the switch "Update by itself at quiet
// moments", beside it "Fix by itself at quiet moments" (the doctor's by-itself fixes after the dashboard's own looks:
// src/server/doctorroutes.mjs; on unless turned off, `fixes: false`) and one line about the last run. "Each part" (a fold) holds Check now, Update all and one card each for
// the gateway, Hoprig, the coding tools and the tunnel helper with the installed and the newest version, Update now
// (or Install) and what an update does to what is running. Health's card has the first-screen Update. The field
// reports (Hoprig's developers) are a fold at the foot, on this computer's own settings only. The server side is
// src/automation/updater.mjs (routes /api/updates…).
//
//   on (the default)  Hoprig looks every 6 hours and installs what is new in the plan's order, each step at its quiet
//                     moment; Hoprig, the gateway and Claude Code wait a day after this computer first saw a newer version, then take the newest (src/automation/updates.mjs)
//   off               nothing is installed by itself; Notifications can tell about new versions
import { api, ago, btn, fill, h, link, toast } from './lib.js';
import { kindBadge } from './kinds.js';
import { icon } from './icons.js';
import { registerSettingsPage } from './registry.js';
import { fieldReports } from './field.js';
import { fold, panel, savedMark, toggle } from './shell.js';

/** The switch's one sentence: what "on" does (src/automation/updates.mjs, auto). */
export const AUTO_SENTENCE = 'Hoprig looks every 6 hours and installs what is new when no work uses it; a new Hoprig, gateway or Claude Code waits a day first.';
/** The fix switch's one sentence: what "on" does (src/server/doctorroutes.mjs). */
export const FIX_SENTENCE = 'Hoprig checks after each start and every 6 hours and fixes what it may fix by itself; a restart waits until no work uses it.';

/**
 * The one line about the last update run (GET /api/updates/log): what it did, or that it runs now. `title(id)`: the
 * name of a part. Null while nothing could be read.
 */
export function lastRunLine(j, title = (id) => id) {
  if (!j) return null;
  if (j.running) return `An update runs now${j.waiting ? `: it waits for a quiet moment (${j.waiting})` : ''}.`;
  const res = Object.entries(j.results || {}).filter(([, r]) => r && !r.skipped && Number.isFinite(r.at));
  if (!res.length) return 'No update has run here yet.';
  const at = Math.max(...res.map(([, r]) => r.at));
  const said = res.map(([id, r]) => {
    if (r.ok) return r.unchanged ? `${title(id)} stayed as it was` : `${title(id)} ${r.version || r.to || ''} installed`.replace(/\s+installed$/, ' installed');
    if (r.waited) return `${title(id)} waits for a quiet moment`;
    return `${title(id)} did not update${r.rolledBack ? ', the version before is back' : ''}`;
  });
  return `Last run ${ago(at)}: ${said.join(', ')}.`;
}

/** The state word of one item, for its card's tag and the Settings list. */
export function stateOf(it) {
  if (it.error) return 'Could not look';
  if (!it.installed) return 'Not installed';
  if (it.updateAvailable) return 'Update available';
  if (!it.latest) return it.method === 'git checkout' ? 'Git checkout' : it.canUpdate ? 'Newest unknown' : 'Installed';
  return 'Up to date';
}

/** The line about the last update or install of an item, or null. */
function lastLine(l) {
  if (!l.ok) return `The last ${l.installed ? 'install' : 'update'} failed ${ago(l.at)}: ${l.error}`;
  const what = `${l.installed ? 'Installed' : 'Updated'} ${ago(l.at)}${l.version ? `: now ${l.version}` : ''}.`;
  return l.restart ? `${what} Restart the dashboard to use it.` : what;
}

/** Put focus back where it was after a part of the page was drawn again (a keyboard user keeps their place). */
function keepFocus(root, redraw) {
  const all = () => [...root.querySelectorAll('input, button, select, textarea, a[href]')];
  const at = all().indexOf(document.activeElement);
  redraw();
  if (at >= 0) all()[at]?.focus();
}

/** The newest version of a row of GET /api/updates. */
export const newestOf = (i) => i.latest;

/**
 * The updates that wait, from that computer's Settings → Version and updates (GET /api/updates): the same rows its
 * update plan takes (src/automation/updater.mjs pendingUpdates): used, an update, newer, part of a plan.
 */
export function pendingOf(v) {
  return (v && Array.isArray(v.items) ? v.items : []).filter((i) => i.used !== false && i.action === 'update' && i.updateAvailable && !i.notInAll && !i.blocked);
}

/** "Hoprig 0.4.28 · Claude Code 2.1.342 at the next quiet moment": the Update line; the moment only when they come by themselves. */
export function updateLine(v, list = pendingOf(v)) {
  if (!list.length) return null;
  // A version whose update was undone here (row `undone`) comes only when Update is pressed.
  const auto = list.every((i) => i.auto && ((v.itemModes || {})[i.id] || v.mode) === 'auto' && i.undone !== newestOf(i));
  return `${list.map((i) => `${i.title} ${newestOf(i)}`).join(' · ')}${auto ? ' at the next quiet moment' : ''}`;
}

/** The one line in the Settings list: whether updates come by themselves, and how many wait. */
export function summaryOf(v) {
  const n = v.items.filter((i) => i.updateAvailable).length;
  return `${v.mode === 'auto' ? 'By itself' : 'Only when you press Update'} · ${n ? `${n} update${n === 1 ? '' : 's'} available` : 'nothing new'}`;
}

function itemCard(it, act, own, platform) {
  const out = h('pre.output.hidden', { 'aria-live': 'polite', 'data-item': it.id });
  const mark = savedMark();
  // Nothing to look up (an install Hoprig does not update): no "Newest" and no "Looked" line, the hint says why. Not
  // installed: no rows at all (the tag says so, its one line says what Install gives).
  const looks = !!it.installed && !(it.why && !it.canUpdate && !it.error);
  const rows = !it.installed ? [] : [
    info('Installed', it.installed),
    looks ? info('Newest', it.latest || (it.error ? 'could not look' : 'unknown (offline?)')) : null,
    it.method ? info('Installed by', it.method) : null,
    it.id === 'hoprig' && platform ? info('Computer system', platform) : null,
  ];
  const fresh = it.last && it.last.ok && it.last.version && it.last.version === it.latest;
  const doIt = it.action
    ? btn(it.updateAvailable || it.action === 'install' ? 'primary' : 'secondary', {
      icon: 'download',
      label: it.action === 'install' ? 'Install' : 'Update now',
      disabled: !!it.blocked || act.busy(),
      title: it.blocked || '',
      onclick: () => act.run(it.id),
    })
    : null;
  return {
    out,
    // What an update does to running work matters only once it is installed.
    el: panel({ icon: it.id === 'hoprig' ? 'info' : it.id === 'cloudflared' ? 'lock' : 'code', title: it.title, desc: it.installed ? it.whenRunning : null, tag: stateOf(it) },
      rows.length ? h('div.info-list', rows) : null,
      own ? h('p.banner.info', icon('clock', { size: 18 }), h('span', `${it.title} ${own === 'auto' ? 'updates by itself' : 'is only updated when you press Update now'}: your earlier choice for it, kept when this page replaced it.`),
        btn('small secondary', { label: 'Follow the choice above', onclick: () => act.follow(it.id) })) : null,
      it.updateAvailable && !fresh ? h('p.banner.info', icon('download', { size: 18 }), h('span', it.undone && it.undone === it.latest ? `${it.latest} is available. Its update was undone here, so it is not tried again by itself: Update now tries it.` : `${it.latest} is available.`)) : null,
      it.blocked && it.action ? h('p.banner.warn', icon('clock', { size: 18 }), h('span', `${it.blocked}.`)) : null,
      it.why ? h('p.hint', it.why) : null,
      it.note ? h('p.hint', it.note) : null,
      it.error ? h('p.form-error', it.error) : null,
      it.last ? h(`p.banner.${it.last.ok ? 'ok-box' : 'error-box'}`, icon(it.last.ok ? 'check' : 'alert', { size: 18 }), h('span', lastLine(it.last)),
        it.last.ok && it.last.restart ? btn('small primary', { label: 'Restart now', onclick: () => act.restart() }) : null) : null,
      out,
      h('div.savebar', looks && it.checkedAt ? h('span.hint', `Looked ${ago(it.checkedAt)}`) : null, mark, doIt)),
  };
}

const info = (label, value) => h('div.inforow', h('div.inforow-top', h('span', label), h('strong', value)));

function updatesPage({ isAlive, here, settings }) {
  const top = h('div');
  const last = h('p.hint', { role: 'status' });
  const list = h('div', h('div.empty', h('div.spinner', { 'aria-hidden': 'true' }), h('p', 'Looking at what is installed and what is new…')));
  let view = null;
  let outs = new Map();
  let following = false;

  const act = {
    busy: () => !!(view && view.running),
    async check(id) {
      try {
        draw(await api('/api/updates/check', id ? { id } : {}));
      } catch (e) {
        toast(e, { kind: 'error' });
        if (view) paintList(view); // the list it showed before, not "Looking for new versions…" for good
      }
    },
    async follow(id) {
      try {
        await api('/api/updates/settings', { itemModes: { [id]: null } });
        await load();
      } catch (e) {
        toast(e, { kind: 'error' });
      }
    },
    async run(id) {
      try {
        const r = await api('/api/updates/run', { id });
        if (!r.started) {
          toast(r.skipped && r.skipped.length ? `Nothing could start now: ${r.skipped.map((s) => s.why).join('; ')}` : 'Nothing to update.');
          return;
        }
        if (r.skipped && r.skipped.length) toast(`Waits: ${r.skipped.map((s) => s.why).join('; ')}`, { ms: 7000 });
        await load(); // draws the running item and follows its output
      } catch (e) {
        toast(e, { kind: 'error', ms: 6000 });
      }
    },
    async restart() {
      try {
        const r = await api('/api/updates/restart', {});
        if (r && r.restarting) toast('The dashboard is restarting to use the new version. Reload this page in a few seconds.', { ms: 8000 });
        else toast((r && r.why) || 'The dashboard could not restart itself.', { kind: 'error', ms: 8000 });
      } catch (e) {
        toast(e, { kind: 'error', ms: 6000 });
      }
    },
  };

  async function follow(from) {
    following = true;
    try {
      const r = await api(`/api/updates/log?from=${from}`);
      const out = outs.get(r.id);
      if (out && r.lines.length) {
        out.classList.remove('hidden');
        out.textContent += `${r.lines.join('\n')}\n`;
        out.scrollTop = out.scrollHeight;
      }
      if (r.running && isAlive()) {
        setTimeout(() => follow(r.next), 1000);
        return;
      }
      following = false;
      const res = Object.entries(r.results || {});
      const bad = res.filter(([, x]) => !x.ok);
      if (res.length) toast(bad.length ? 'An update did not finish: see its output' : 'Updated', { kind: bad.length ? 'error' : 'info' });
      const keep = new Map([...outs].map(([k, o]) => [k, o.textContent]));
      await load();
      for (const [k, text] of keep) if (text && outs.get(k)) { outs.get(k).textContent = text; outs.get(k).classList.remove('hidden'); }
    } catch (e) {
      following = false;
      toast(e, { kind: 'error' });
    }
  }

  function draw(v) {
    view = v;
    const mark = savedMark();
    const set = async (patch) => {
      try {
        await api('/api/updates/settings', patch);
        view = { ...view, ...patch };
        mark.show();
        keepFocus(top, drawTop);
        return true;
      } catch (e) {
        toast(e, { kind: 'error' });
        return false;
      }
    };
    const waiting = v.items.filter((i) => i.updateAvailable && i.action === 'update').length;
    const checkAll = btn('secondary', { icon: 'refresh', label: 'Check now', onclick: async () => {
      fill(list, h('div.empty', h('div.spinner', { 'aria-hidden': 'true' }), h('p', 'Looking for new versions…')));
      await act.check(null);
    } });
    const own = v.items.find((i) => i.id === 'hoprig');
    function drawTop() {
      fill(top,
        panel({ icon: 'download', title: ['How updates happen', kindBadge('rule')], desc: own && own.installed ? `This is Hoprig ${own.installed}.` : null },
          toggle('Update by itself at quiet moments', view.mode === 'auto', (on) => set({ mode: on ? 'auto' : 'manual' }), AUTO_SENTENCE, { key: 'upd-auto' }),
          toggle('Fix by itself at quiet moments', view.fixes !== false, (on) => set({ fixes: on }), FIX_SENTENCE, { key: 'upd-fixes' }),
          last));
      fill(parts,
        h('p.hint', 'Notifications tells you about new versions: ', h('a', { href: link('#/settings/notifications') }, 'Open Notifications'), '.'),
        h('div.savebar', mark,
          checkAll,
          btn(waiting ? 'primary' : 'secondary', { icon: 'download', label: 'Update all', disabled: !waiting || act.busy(), title: waiting ? '' : 'Nothing to update', onclick: () => act.run('all') })));
    }
    drawTop();
    lastRun();
    paintList(v);
    if (v.running && !following) follow(0);
  }

  function paintList(v) {
    outs = new Map();
    fill(list, v.items.map((it) => {
      const c = itemCard(it, act, (v.itemModes || {})[it.id] || null, settings && settings.platform);
      outs.set(it.id, c.out);
      return c.el;
    }));
  }

  const parts = h('div');
  // The last run's line under the switch (the update's own log: what ran last, or what runs now).
  async function lastRun() {
    try {
      const title = (id) => (view && view.items.find((i) => i.id === id)?.title) || id;
      fill(last, lastRunLine(await api('/api/updates/log?from=0'), title) || '');
    } catch {
      fill(last);
    }
  }

  async function load() {
    try {
      draw(await api('/api/updates'));
    } catch (e) {
      fill(list, h('div.empty', icon('alert', { size: 32 }), h('p', e.message), btn('secondary', { label: 'Try again', icon: 'refresh', onclick: load })));
    }
  }
  load();
  return [top,
    fold('settings-updates-parts', 'Each part', parts, list, h('p.hint', 'The same from the command line: hoprig update (everything, in order), hoprig update --check (only look), hoprig doctor.')),
    here ? fold('settings-field', 'Reports to Hoprig\'s developers', ...fieldReports()) : null];
}

registerSettingsPage({
  id: 'updates', title: 'Version and updates', icon: 'download', order: 65,
  desc: 'Which version this is, and new versions of Hoprig, the coding tools and the helper for the public link (cloudflared): when they are installed, and what that does to running sessions.',
  summary: async () => summaryOf(await api('/api/updates')),
  render: updatesPage,
});
