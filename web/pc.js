// One computer's page (#/computer, #/m/<computer>/computer), opened from Computers. Three parts, each with its own
// address so back and links work: Overview (#/computer: status, load, memory, disks, Claude Code, sessions, whether
// it can be reached from anywhere), Setup (#/computer/setup, pcsetup.js; Home → Get started opens it) and Advanced
// (#/computer/advanced: processes, listening ports, rename / test / remove, power). The last answers of each
// computer are kept while the page is open, so switching between the parts draws at once, without a jump.
import { APP_NAME } from './brand.js';
import { icon } from './icons.js';
import { MACHINE_STATE, add, api, at, btn, bytes, clockAt, confirmSheet, fill, h, link, machine, openSheet, prefs, promptSheet, span, stateOf, toast, wayLink } from './lib.js';
import { registerPage } from './registry.js';
import { errorBox, groupHead, okBox, tabBar } from './shell.js';
import { sessionHref } from './sessionitem.js';
import { store } from './store.js';
import { setupSection } from './pcsetup.js';
import { healthSection } from './health.js';
import { hubMoveBox } from './moveuser.js';
import { partOf, showPart } from './showpart.js';

// The Public link's switch, opened at itself (the same address as computers.js PUBLIC_LINK_SWITCH, which imports this file).
const LINK_SWITCH = '#/settings/public-link?show=public-link-switch';

export const PARTS = [
  { id: '', title: 'Overview', text: 'How it is doing now: load, memory, disks, Claude Code and the sessions on it.' },
  { id: 'setup', title: 'Setup', text: 'What it has for coding, what is missing, and one button to install it.' },
  { id: 'health', title: 'Health', text: 'Its checks (with a Fix where one can run), its versions, its service, and its gateways.' },
  { id: 'advanced', title: 'Advanced', text: 'The programs running on it, its open ports, its name, and power.' },
];

// A computer that no longer lets this dashboard in (state unauthorised): nothing of it can be read, so each part says
// so instead of promising load, checks or programs. Advanced stays: Rename and Remove from this list are this
// dashboard's own and still work there, and Remove is found nowhere else.
const NOT_ALLOWED_TEXT = {
  '': 'How it is doing cannot be read now. To rename it or take it off this list, open Advanced.',
  setup: 'What it has for coding cannot be checked while it does not let this dashboard in.',
  health: 'Its checks cannot be read while it does not let this dashboard in.',
  advanced: 'Its name, and taking it off this list. Its programs, ports and power can be used again once it lets this dashboard in.',
};
/** Whether `m` (an entry of store.all) no longer lets this dashboard in. */
export const notAllowed = (m) => Boolean(m) && m.status === 'unauthorised';
/** The line under the tabs for `part` of computer `m`. */
export const partText = (part, m) => (notAllowed(m) && NOT_ALLOWED_TEXT[part.id]) || part.text;
/** What a list of Advanced says when the computer's figures could not be read. */
export const unreadWords = (label, m) => (notAllowed(m) ? `Cannot be read: ${label} no longer lets this dashboard in.` : `Cannot be read while ${label} does not answer.`);

const OS = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };
export const osName = (p) => OS[p] || p || '';
const cache = new Map(); // computer ('~' for this one) → the last answers: { pc, info, claude, reach }
const keyOf = () => machine.current || '~';

/** "3 days 5 h" from seconds. */
export function upFor(s) {
  if (!Number.isFinite(s)) return '';
  const d = Math.floor(s / 86400);
  const hr = Math.floor((s % 86400) / 3600);
  const min = Math.floor((s % 3600) / 60);
  return d ? `${span(d * 86400_000)} ${hr} h` : hr ? `${hr} h ${min} min` : `${min} min`;
}

// The readings the figures themselves are made of (src/server/platform: ps, ss, df, lsof, netstat with their exact
// options): caught while they read, so they look busy. Left out: they are this page, not a program of his.
const OWN_READING = /^(\S*\/)?(ps -(eo|axo) pid=|ss -Htlnp$|df -P -(B1|k) |lsof -nP -iTCP|netstat -an -p tcp$|vm_stat$)/;
/** The busiest and the largest programs as one list (each once), sorted by 'cpu' or 'mem'. */
export function processList(d, sort = 'cpu') {
  const byPid = new Map();
  for (const p of [...(d.topCpu || []), ...(d.topMem || [])]) if (!OWN_READING.test(String(p.args || ''))) byPid.set(p.pid, p);
  const val = (p) => (sort === 'mem' ? p.rss : Number.isFinite(p.cpu) ? p.cpu : -1);
  return [...byPid.values()].sort((a, b) => val(b) - val(a));
}

/**
 * Can the computer's dashboard be opened from anywhere? From its settings and its public link (GET /api/public-link,
 * null for a computer too old to have it): { level, text }.
 */
export function reachOf(settings, link = null) {
  // The row's title already says "Yes, from anywhere": the text only says where.
  let broken = null; // the public link is on but does not work: said instead of the advice to turn it on
  if (link && link.on) {
    const kind = link.kind === 'custom' ? 'Custom' : 'Temporary';
    if (link.state === 'on' && link.url) return { level: 'anywhere', text: `Through its public link ${link.url} (${kind}${link.kind === 'custom' ? '' : ': the address changes whenever Hoprig or the computer restarts'}).` };
    if (link.state === 'starting' || link.state === 'installing') return { level: 'anywhere', text: `Through its public link (${kind}), once it is connected (it is starting now).` };
    broken = link.state === 'blocked'
      ? `Its public link (${kind}) is on but held back: its password must be made strong first. Its switch is one press away.`
      : `Its public link (${kind}) is on but not working now${link.state === 'retrying' ? '; it keeps trying' : ''}. Its switch says why.`;
  }
  const s = (settings && settings.server) || {};
  if (s.publicUrl) return { level: 'anywhere', text: `At ${s.publicUrl}.` };
  const n = (settings && settings.network) || {};
  // A broken link: the row opens the switch itself, where the reason is shown.
  const href = broken ? LINK_SWITCH : undefined;
  if (n.host && !['127.0.0.1', '::1', 'localhost'].includes(n.host)) return { level: 'network', text: `From other devices on the same network, on port ${n.port}. ${broken || 'Turn on the public link to open it from anywhere.'}`, ...(href ? { href } : {}) };
  return { level: 'local', text: broken || 'Turn on the public link to open it from anywhere.', ...(href ? { href } : {}) };
}

/**
 * Another computer opened through this dashboard (`main`: this dashboard's computer): it is reached wherever this one
 * is, so its own public link is not needed for it.
 */
export function reachThrough(main) {
  return { level: 'through', main, text: 'Wherever you can open this page, you can open this computer too.' };
}

/** The open computer as the list of computers knows it (state, system, versions). */
async function computerInfo() {
  const d = await api('~/api/machines');
  if (!machine.current) return { self: true, name: null, label: d.self.label, state: 'online', platform: d.self.platform, version: d.self.version, claude: d.self.claude };
  const m = d.machines.find((x) => x.name === machine.current);
  if (!m) throw new Error('This computer is no longer in the list.');
  // `main`: the computer this page is opened through (its reach tile names it).
  return { ...m, main: d.self.label || d.self.hostname || 'the main computer' };
}

/** Follow a job's output ("…?from=N" answers { running, lines, next, result }) into `out` until it ends. */
async function follow(path, out, isAlive) {
  let from = 0;
  for (;;) {
    const r = await api(`${path}?from=${from}`);
    if (r.lines.length) add(out, `${r.lines.join('\n')}\n`);
    out.scrollTop = out.scrollHeight;
    from = r.next;
    if (!r.running || !isAlive()) return r.result;
    await new Promise((res) => setTimeout(res, 1000));
  }
}

/** Update Claude Code on computer `m` (null: this one), with its output live in a sheet. */
async function updateClaude(m, label, done) {
  const out = h('pre.output', { 'aria-live': 'polite' });
  const status = h('p.hint', 'Starting the update…');
  let open = true;
  const sheet = openSheet({ title: `Update Claude Code on ${label}`, wide: true }, (close) => [
    h('p.sheet-text', 'Running sessions are not touched; they use the new version when they start again.'),
    status, out,
    h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Close')),
  ]);
  sheet.then(() => {
    open = false;
    done();
  });
  try {
    await api(at(m, '/api/claude/update'), {});
    const r = await follow(at(m, '/api/claude/update'), out, () => open);
    if (r) fill(status, r.ok ? okBox(`Done: Claude Code ${r.version || ''} is installed.`) : errorBox('The update did not finish: see the output, then try again or install it under Setup.'));
  } catch (e) {
    fill(status, errorBox(e));
  }
}

const meter = (frac) => h(`div.meter${frac > 0.9 ? '.hot' : ''}`, h('i', { style: { width: `${Math.round(Math.min(1, Math.max(0, frac || 0)) * 100)}%` } }));
// Every tile has the same parts, so the four stay the same height; a tile without a share keeps its meter's room.
const tile = (label, value, sub, frac) => h('div.tile', h('div.tile-label', label), h('div.tile-value', value), h('div.tile-sub', sub || ' '), frac === null ? h('div.meter.cp-nometer') : meter(frac));
/**
 * How busy the computer is, in plain words first: the last minute's load as a share of its CPUs ("Busy 18 %"); the
 * raw load figures are the second line and the tooltip.
 */
export function busyFigures(load, cpus) {
  const n = Math.max(1, cpus || 1);
  const pct = Math.round((load[0] / n) * 100);
  return { value: `${pct}%`, word: pct >= 90 ? 'Very busy' : pct >= 50 ? 'Busy' : 'Calm', sub: `${pct}% · load ${load[0].toFixed(2)} on ${n} CPUs`, title: `Load 1, 5 and 15 min: ${load.map((x) => x.toFixed(2)).join(', ')}`, frac: load[0] / n };
}
const busyTile = (load, cpus) => {
  const b = busyFigures(load, cpus);
  const t = tile('Load', b.word, b.sub, b.frac); // the heading names the figure, as Memory and Swap do; the word comes first
  t.title = b.title;
  return t;
};
/** The disk the system lives on is "Main disk"; others keep their mount point (it is how one recognises them). */
export const diskName = (mount) => (mount === '/' || /^[A-Za-z]:\\?$/.test(mount || '') ? 'Main disk' : mount);
const section = (title, count, ...body) => h('section.cp-section', groupHead(title, count), ...body);

// ======================= Overview =======================

function overview(ctx) {
  const root = h('div.cp-part');
  let offCard = null; // made once: a repaint must not wipe the answer to Try again
  const paint = () => {
    const c = cache.get(keyOf()) || {};
    if (c.failed && !c.pc) {
      // Made again only when the name arrives or changes.
      // Made again too when a restart's few minutes are over: the usual steps then.
      const restarting = !!restartingSince(machine.current);
      if (!offCard || offCard.dataset.label !== ctx.label() || (offCard.dataset.kind === 'restarting') !== restarting) offCard = offline(ctx, c.failed);
      if (!root.contains(offCard)) fill(root, offCard);
      return;
    }
    if (!c.pc) return fill(root, tilesLoading());
    const d = c.pc;
    const i = c.info || {};
    const used = d.mem.total - d.mem.available;
    const hasSwap = Number.isFinite(d.mem.swapTotal) && Number.isFinite(d.mem.swapFree);
    const swapUsed = hasSwap ? d.mem.swapTotal - d.mem.swapFree : 0;
    const load = Array.isArray(d.load) && d.load.every(Number.isFinite) ? d.load : null;
    // One count with one meaning (C2): the sessions the Computers list counts for this computer, its terminals and its
    // App chats; the computer's own list of terminals is the answer until the session poll knows it.
    const known = (store.all.find((m) => m.machine === machine.current) || {}).sessions;
    const others = (known || []).filter((x) => !d.sessions.some((t) => t.name === x.name));
    const count = d.sessions.length + others.length;
    fill(root,
      c.failed ? ctx.connectionBanner(c.failed) : null,
      h('p.cp-status',
        h('span.cp-dot.on', { 'aria-hidden': 'true' }),
        h('span', h('strong', 'Online'), [Number.isFinite(d.uptime) ? `up ${upFor(d.uptime)}` : null, osName(d.platform || i.platform), i.version ? `${APP_NAME} ${i.version}` : null].filter(Boolean).map((t) => ` · ${t}`).join(''))),
      h('div.tiles',
        load ? busyTile(load, d.cpus) : tile('CPUs', String(d.cpus || '—'), 'no load figure on this system', null),
        tile('Memory', bytes(used), `of ${bytes(d.mem.total)}`, used / d.mem.total),
        hasSwap ? tile('Swap', bytes(swapUsed), d.mem.swapTotal ? `of ${bytes(d.mem.swapTotal)}` : 'none', d.mem.swapTotal ? swapUsed / d.mem.swapTotal : 0) : null,
        tile('Sessions', String(count), 'on it now', null)),
      section('Disks', undefined, h('div.rows', d.disks.map((x) =>
        h('div.row.static.col',
          h('span.row-main', h('span.row-title', diskName(x.mount)), h('span.row-sub', `${bytes(x.avail)} free · ${bytes(x.used)} of ${bytes(x.size)} used${diskName(x.mount) === x.mount ? '' : ` · ${x.mount}`}`)),
          meter(x.used / x.size))))),
      section('Claude Code', undefined, h('div.rows', claudeRow(ctx, c))),
      section('Sessions', count, count
        ? h('div.rows', d.sessions.map((t) => sessionRow(t)), others.map((x) => otherRow(x)))
        : h('div.rows', h('div.row.static', h('span.row-main', h('span.row-sub', 'No sessions on it right now.'))))),
      section('Reach it from anywhere', undefined, h('div.rows', reachRow(c.reach))),
      d.errors && d.errors.length ? h('div.banner.warn', icon('alert', { size: 18 }), h('span', `Some figures could not be read: ${d.errors.join(' · ')}`)) : null);
  };
  ctx.onData(paint);
  paint();
  return root;
}

/** A session on this computer: what it is doing and its folder, from the session poll when it knows it. */
/** A session of this computer that is not one of its terminals (an App chat), as Home shows it: to its page. */
function otherRow(s) {
  return h('a.row', { href: sessionHref(s) },
    h('span.row-icon', icon(s.kind === 'chat' ? 'comment' : 'terminal')),
    h('span.row-main', h('span.row-title', s.display || (s.kind === 'chat' ? 'Chat' : s.name)), h('span.row-sub', [stateOf(s).text, s.short].filter(Boolean).join(' · '))),
    h('span.row-end', icon('chevronRight', { size: 18 })));
}

function sessionRow(t) {
  const s = ((store.all.find((m) => m.machine === machine.current) || {}).sessions || []).find((x) => x.name === t.name);
  const sub = s ? [stateOf(s).text, s.short].filter(Boolean).join(' · ') : t.attached ? 'Also open in a terminal' : 'Open it to follow or type';
  return h('a.row', { href: link(`#/s/${encodeURIComponent(t.name)}`) },
    h('span.row-icon', icon('terminal')),
    h('span.row-main', h('span.row-title', t.name), h('span.row-sub', sub)),
    h('span.row-end', icon('chevronRight', { size: 18 })));
}

function claudeRow(ctx, c) {
  const cl = c.claude;
  if (!cl) return h('div.row.static', h('span.row-icon', icon('sparkle')), h('span.row-main', h('span.row-title', 'Claude Code'), h('span.row-sub', 'Looking…')));
  if (!cl.installed) {
    // This computer: the same press as Home → Get started (getstarted.js installClaude: the official installer, for
    // this user only, its output in a sheet), so it works also when Get started was closed. Loaded on the press:
    // getstarted.js imports computers.js, which imports this file. Another computer: its Setup and the command.
    // cp-press: on a phone the sentence stays whole and the button goes under it (page-computers.css).
    if (!machine.current) {
      return h('div.row.static.cp-press', h('span.row-icon', icon('sparkle')),
        h('span.row-main.cp-wrap', h('span.row-title', 'Claude Code not installed'), h('span.row-sub', 'One press installs it with its official installer, for you only.')),
        btn('small primary', { icon: 'download', label: 'Install Claude Code', onclick: () => import('./getstarted.js').then((m) => m.runAction({ kind: 'install-claude' }, ctx.reload)) }));
    }
    return h('a.row', { href: link('#/computer/setup') }, h('span.row-icon', icon('sparkle')),
      h('span.row-main', h('span.row-title', 'Claude Code not installed'), h('span.row-sub', 'Setup shows the command that installs it, to type in a terminal on that computer.')),
      h('span.row-end', icon('chevronRight', { size: 18 })));
  }
  return h('div.row.static', h('span.row-icon', icon('sparkle')),
    h('span.row-main', h('span.row-title', `Claude Code ${cl.installed}`),
      h('span.row-sub', cl.updateAvailable ? `Version ${cl.latest} is out` : cl.latest ? 'The newest version' : 'Installed')),
    cl.updateAvailable ? btn('small primary', { icon: 'download', label: 'Update', onclick: () => updateClaude(machine.current, ctx.label(), ctx.reload) }) : null);
}

function reachRow(reach) {
  if (!reach) return h('div.row.static', h('span.row-icon', icon('lock')), h('span.row-main', h('span.row-title', 'Checking…'), h('span.row-sub', ' ')));
  const title = { anywhere: 'Yes, from anywhere', network: 'From the network', local: 'No: only on the computer itself', unknown: 'Could not tell', through: `Yes, through ${reach.main}` }[reach.level];
  // Through the main computer: nothing to turn on, so no way to its switch.
  if (reach.level === 'through') return h('div.row.static', h('span.row-icon', icon('check')), h('span.row-main.cp-wrap', h('span.row-title', title), h('span.row-sub', reach.text)));
  return h('a.row', { href: link(reach.href || '#/settings/public-link') },
    h('span.row-icon', icon(reach.level === 'anywhere' ? 'check' : 'lock')),
    h('span.row-main.cp-wrap', h('span.row-title', title), h('span.row-sub', reach.text)),
    h('span.row-end', icon('chevronRight', { size: 18 })));
}

/** The error of a computer that does not answer, under a closed Details; nothing when there is none. */
export const rawError = (text) => (text ? h('details.adv.cp-fold.cp-rawerror', h('summary', 'Details'), h('p.hint.mono', text)) : null);

/**
 * Another computer that answered but no longer lets this dashboard in (state unauthorised): what the Computers list
 * says for it, the computer's own sentence, and the one way back: add it again here. The offline steps would be untrue
 * here. Its Advanced part still has Rename and Remove from this list; the line under the tabs names it (partText).
 */
export function notAllowedCard(label, error) {
  return h('section.card.panel.cp-offline', { dataset: { label } },
    h('div.panel-head', h('span.panel-icon.cp-warn', icon('alert')),
      h('div', h('h2.panel-title', `${label}: ${MACHINE_STATE.unauthorised}`), h('p.panel-desc', error || `${label} no longer lets this dashboard in. Add it again here: Computers → Add a computer.`))),
    h('div.savebar.start', wayLink({ code: 'computer-not-allowed' })));
}

/**
 * Another computer that answers with another host key than the one kept for it (state hostkey): what the Computers
 * list says for it, the hub's sentence, and the press that shows both prints here, with the choice to keep the new one.
 * The offline steps would be untrue: it answers, only its key is new.
 */
export function hostKeyCard(ctx, name, error) {
  const msg = h('div', { role: 'status' });
  return h('section.card.panel.cp-offline', { dataset: { label: ctx.label() } },
    h('div.panel-head', h('span.panel-icon.cp-warn', icon('alert')),
      h('div', h('h2.panel-title', `${ctx.label()}: ${MACHINE_STATE.hostkey}`), h('p.panel-desc', error || `${ctx.label()} shows another host key than the one kept for it, so nothing is sent to it.`))),
    h('div.savebar.start', btn('primary', { icon: 'lock', label: 'Compare the host keys', onclick: () => compareHostKey(ctx, name, msg) })),
    msg);
}

// A restart pressed here (Advanced → Power): for a few minutes the computer is said to restart, not to be unreachable.
// Kept for this browser tab (the list and the computer's page read it); gone once it answers or after RESTART_MS.
const RESTART_KEY = 'restarting-computers';
const RESTART_MS = 10 * 60_000;
const restarts = () => {
  try {
    return JSON.parse(globalThis.sessionStorage?.getItem(RESTART_KEY) || '{}') || {};
  } catch {
    return {};
  }
};
const keepRestarts = (all) => {
  try {
    globalThis.sessionStorage?.setItem(RESTART_KEY, JSON.stringify(all));
  } catch {
    /* no storage: the usual words */
  }
};
/** A restart of computer `name` accepted at `when`. */
export function markRestart(name, when = Date.now()) {
  keepRestarts({ ...restarts(), [name]: when });
}
/** It answers again: the mark goes. */
export function restartDone(name) {
  const all = restarts();
  if (!(name in all)) return;
  delete all[name];
  keepRestarts(all);
}
/** When a restart of `name` pressed here began, while it is still recent; else null. */
export function restartingSince(name) {
  const when = Number(restarts()[name]);
  return Number.isFinite(when) && Date.now() - when < RESTART_MS ? when : null;
}
/** The Overview of a computer restarted from here: no checks to do, it comes back by itself. */
export function restartingCard(label, since) {
  return h('section.card.panel.cp-offline', { dataset: { label, kind: 'restarting' } },
    h('div.panel-head', h('span.panel-icon', icon('refresh')),
      h('div', h('h2.panel-title', `${label} is restarting`), h('p.panel-desc', `Restarting since ${clockAt(since)}: it shows again here once it is up.`))));
}

/** Another computer that does not answer: what is known, and what to do. */
function offline(ctx, err) {
  const m = store.all.find((x) => x.machine === machine.current) || {};
  if (m.status === 'unauthorised') return notAllowedCard(ctx.label(), m.error);
  if (m.status === 'hostkey') return hostKeyCard(ctx, machine.current, m.error);
  const since = restartingSince(machine.current);
  if (since) return restartingCard(ctx.label(), since);
  const msg = h('div', { role: 'status' });
  const again = btn('primary', { icon: 'refresh', label: 'Try again', onclick: async () => {
    again.disabled = true;
    fill(msg, h('div.inline-busy', h('div.spinner.small', { 'aria-hidden': 'true' }), h('span', `Asking ${ctx.label()}…`)));
    try {
      if (machine.current) {
        const r = await api(`~/api/machines/${machine.current}/test`, {});
        if (r.machine.state !== 'online') throw new Error(r.machine.error || MACHINE_STATE[r.machine.state] || r.machine.state);
      }
      fill(msg, okBox(`${ctx.label()} answers again.`));
      store.refresh();
      ctx.reload();
    } catch (e) {
      fill(msg, errorBox(`Still no answer: ${e.message}`));
    }
    again.disabled = false;
  } });
  return h('section.card.panel.cp-offline', { dataset: { label: ctx.label() } },
    h('div.panel-head', h('span.panel-icon.cp-warn', icon('alert')),
      h('div', h('h2.panel-title', `${ctx.label()} cannot be reached`), h('p.panel-desc', 'It does not answer.'))),
    // The raw error ("connect ECONNREFUSED …") is for someone who helps him: closed, under Details.
    rawError(m.error || (err && err.message)),
    h('ol.cp-next',
      h('li', 'Check that the computer is switched on and connected to the network.'),
      h('li', `Check that ${APP_NAME} runs on it (it starts by itself after a restart when it runs as a service).`),
      h('li', 'Press Try again. To rename or remove it, open Advanced.')),
    h('div.savebar.start', again, h('a.btn.ghost', { href: link('#/computer/advanced') }, 'Advanced')),
    msg);
}

// The four tiles while the first figures load (tiles, not rows: shell.js skeletonRows is for lists).
const tilesLoading = () => h('div.cp-skeleton', { 'aria-busy': 'true' },
  h('p.cp-status', h('span.cp-dot', { 'aria-hidden': 'true' }), h('span', 'Reading the computer…')),
  h('div.tiles', [1, 2, 3, 4].map(() => h('div.tile.cp-ghost', h('div.tile-label', ' '), h('div.tile-value', ' '), h('div.tile-sub', ' '), meter(0)))));

// ======================= Advanced =======================

function advanced(ctx) {
  const procs = h('div');
  const ports = h('div');
  const powerMsg = h('div', { role: 'status' });
  const manageMsg = h('div', { role: 'status' });
  let sort = prefs.get('computer.sort', 'cpu');
  const sortBar = h('div.segmented.cp-sort', { role: 'radiogroup', 'aria-label': 'Sort by' });

  const paintSort = () => fill(sortBar, [['cpu', 'Busiest first'], ['mem', 'Largest first']].map(([v, t]) =>
    h('button.seg', { type: 'button', role: 'radio', 'aria-checked': String(sort === v), onclick: () => {
      sort = v;
      prefs.set('computer.sort', v);
      paintSort();
      paint();
    } }, t)));

  const stopBtn = (p) => (p.mine
    ? btn('small ghost', { icon: 'stop', label: 'Stop', title: `Stop ${p.name}`, 'aria-label': `Stop ${p.name}`, onclick: async () => {
      if (!(await confirmSheet({ title: `Stop ${p.name} on ${ctx.label()}?`, text: `Program ${p.pid}: ${p.args}. Unsaved work in it is lost.`, ok: 'Stop it', danger: true }))) return;
      try {
        await api('/api/pc/kill', { pid: p.pid });
        toast(`Stopped ${p.name}`);
        ctx.reload();
      } catch (e) {
        toast(e, { kind: 'error', ms: 6000 });
      }
    } })
    : h('span.cp-stop-none.muted', { title: 'Started by another user: it cannot be stopped from here' }, 'not yours'));

  function paint() {
    const c = cache.get(keyOf()) || {};
    if (!c.pc) {
      const text = c.failed ? unreadWords(ctx.label(), ctx.entry()) : 'Reading…';
      fill(procs, h('div.rows', h('div.row.static', h('span.row-main', h('span.row-sub', text)))));
      fill(ports, h('div.rows', h('div.row.static', h('span.row-main', h('span.row-sub', text)))));
      return;
    }
    const d = c.pc;
    fill(procs, h('div.cp-table.cp-procs', { role: 'table', 'aria-label': 'Programs' },
      h('div.cp-tr.cp-th', { role: 'row' }, h('span', { role: 'columnheader' }, 'Program'), h('span.cp-n', { role: 'columnheader' }, 'CPU'), h('span.cp-n', { role: 'columnheader' }, 'Memory'), h('span', { role: 'columnheader', 'aria-label': 'Stop' })),
      processList(d, sort).map((p) => h('div.cp-tr', { role: 'row' },
        h('span.cp-name', { role: 'cell' }, h('strong', p.name), h('span.muted', ` · ${p.pid}`), h('span.cp-args.mono', p.args)),
        h('span.cp-n', { role: 'cell', dataset: { label: 'CPU' } }, Number.isFinite(p.cpu) ? `${p.cpu.toFixed(1)}%` : '—'),
        h('span.cp-n', { role: 'cell', dataset: { label: 'Memory' } }, bytes(p.rss)),
        h('span.cp-act', { role: 'cell' }, stopBtn(p))))));
    fill(ports, d.ports.length
      ? h('div.cp-table.cp-ports', { role: 'table', 'aria-label': 'Listening ports' },
        h('div.cp-tr.cp-th', { role: 'row' }, h('span', { role: 'columnheader' }, 'Port'), h('span', { role: 'columnheader' }, 'Address'), h('span', { role: 'columnheader' }, 'Program')),
        d.ports.map((p) => h('div.cp-tr', { role: 'row' },
          h('span.cp-name', { role: 'cell' }, h('strong', String(p.port))),
          h('span', { role: 'cell', dataset: { label: 'Address' } }, p.addr),
          h('span', { role: 'cell', dataset: { label: 'Program' } }, p.process ? `${p.process} · ${p.pid}` : '—'))))
      : h('div.rows', h('div.row.static', h('span.row-main', h('span.row-sub', 'No program listens on a port.')))));
  }

  // ---- its name, test, remove ----
  const act = (ic, label, sub, fn, danger = false) => h(`button.row${danger ? '.cp-danger' : ''}`, { type: 'button', onclick: fn },
    h('span.row-icon', icon(ic)), h('span.row-main', h('span.row-title', label), h('span.row-sub', sub)), h('span.row-end', icon('chevronRight', { size: 18 })));
  const name = machine.current;
  const rename = act('pencil', 'Rename', 'The name shown on its sessions and in the list', async () => {
    const label = await promptSheet({ title: `Rename ${ctx.label()}`, text: 'How this computer is called next to the others.', value: ctx.label(), ok: 'Rename', check: (v) => (v.trim() && v.trim().length <= 40 ? '' : '1 to 40 characters') });
    if (!label) return;
    try {
      await api(name ? `~/api/machines/${name}/rename` : '~/api/machine/label', { label: label.trim() });
      fill(manageMsg, okBox(`Renamed to ${label.trim()}.`));
      store.refresh();
    } catch (e) {
      fill(manageMsg, errorBox(e));
    }
  });
  const test = act('refresh', 'Test the connection', 'Ask it now whether it answers', async () => {
    fill(manageMsg, h('div.inline-busy', h('div.spinner.small', { 'aria-hidden': 'true' }), h('span', `Asking ${ctx.label()}…`)));
    try {
      const r = await api(`~/api/machines/${name}/test`, {});
      fill(manageMsg, r.machine.state === 'online' ? okBox(`${ctx.label()} answers.`) : errorBox(`${ctx.label()}: ${r.machine.error || MACHINE_STATE[r.machine.state]}. Check that it is on and ${APP_NAME} runs there, then test again.`));
      store.refresh();
      ctx.reload();
    } catch (e) {
      fill(manageMsg, errorBox(e));
    }
  });
  const level = act('copy', 'Make like this computer', 'Its session defaults, Auto mode, bypass switch and rules become this computer\'s', async () => {
    if (!(await confirmSheet({ title: `Make ${ctx.label()} like this computer?`, text: `${ctx.label()} gets this computer's session defaults, Auto mode and its order, the bypass switch and the working rules (its old rules are kept beside them). Nothing else there changes.`, ok: 'Make it like this one' }))) return;
    try {
      const r = await api(`~/api/machines/${name}/level`, {});
      fill(manageMsg, okBox(`${ctx.label()} is set like this computer.${r.left.length ? ` Not on ${ctx.label()}, left out: ${r.left.join(', ')}.` : ''}`));
    } catch (e) {
      fill(manageMsg, errorBox(e));
    }
  });
  const remove = act('trash', 'Remove from this list', 'Its sessions are no longer shown here; nothing on it is stopped', async () => {
    if (!(await confirmSheet({ title: `Remove ${ctx.label()}?`, text: `${ctx.label()} and its sessions are no longer shown here. Nothing on that computer is stopped or deleted; this page only gives up its right to control it.`, ok: `Remove ${ctx.label()}`, danger: true }))) return;
    try {
      const r = await api(`~/api/machines/${name}/remove`, { confirm: name });
      toast(r.revoked ? `${ctx.label()} removed` : `${ctx.label()} removed. ${r.note || ''}`, { ms: r.revoked ? 3500 : 8000 });
      store.refresh();
      location.hash = '#/computers';
    } catch (e) {
      fill(manageMsg, errorBox(e));
    }
  }, true);

  // ---- its host key (a computer added with a key file): the kept print and the one it shows now ----
  const hostMsg = h('div', { role: 'status' });
  const hostKey = act('lock', 'Its host key', 'Compare the host key it shows now with the one kept for it', () => compareHostKey(ctx, name, hostMsg));
  // How it was added (via, key) and whether Hoprig runs as root there: read once, so Its host key and the move are
  // offered only where they can work.
  let info = null;
  let root = null;

  // ---- power: a confirmation that names the computer, then the answer on the page ----
  const powerBtn = (action, label) => btn('danger', { icon: 'power', label, onclick: async () => {
    const who = ctx.label();
    const n = (cache.get(keyOf())?.pc?.sessions || []).length;
    if (!(await confirmSheet({ title: `${label} ${who}?`, text: `${n ? `The ${n} session${n === 1 ? '' : 's'} on ${who} stop${n === 1 ? 's' : ''}` : `Everything running on ${who} stops`}${action === 'poweroff' ? `, and ${who} stays off until someone switches it on there` : ''}.`, ok: `${label} ${who}`, danger: true }))) {
      fill(powerMsg, h('p.hint', 'Nothing was done.'));
      return;
    }
    try {
      await api('/api/pc/power', { action, confirm: action });
      if (action === 'reboot' && machine.current) markRestart(machine.current);
      fill(powerMsg, okBox(`${who} accepted: it ${action === 'reboot' ? 'restarts' : 'shuts down'} now.`));
    } catch (e) {
      fill(powerMsg, errorBox(`${who} refused: ${e.message}.`));
    }
  } });

  // The move and power act on the computer itself: while it no longer lets this dashboard in, neither is offered (the
  // line under the tabs says they come back once it does). Drawn again only when that state or the name changes, so a
  // move being followed is not thrown away by the next poll.
  const acts = h('div');
  let actsKey = null;
  const hostKeyRow = h('div');
  const paintActs = () => {
    fill(hostKeyRow, name && hostKeyShown(info, ctx.entry()) ? hostKey : null);
    const k = `${notAllowed(ctx.entry())}\n${ctx.label()}\n${info && info.via}\n${root}`;
    if (k === actsKey) return;
    actsKey = k;
    fill(acts, advancedActs(ctx, name, { powerBtn, powerMsg, info, root }));
  };
  if (name) {
    computerInfo().then((m) => (info = m), () => {}).then(paintActs);
    api('/api/settings').then((st) => (root = Boolean(st && st.root)), () => {}).then(paintActs);
  }

  ctx.onData(paint);
  ctx.onData(paintActs);
  paintSort();
  paint();
  paintActs();
  return h('div.cp-part',
    section('Programs running', undefined, h('div.cp-bar', h('p.hint', 'The busiest and the largest. Only programs of your own user can be stopped.'), sortBar), procs),
    section('Listening ports', undefined, ports),
    section('This computer', undefined, h('div.rows.cp-acts', rename, name ? test : null, name ? level : null, hostKeyRow, name ? remove : null), manageMsg, hostMsg),
    acts);
}

/**
 * The sections of Advanced that act on the computer itself: its move to an ordinary user (another computer only) and
 * its power. None while it no longer lets this dashboard in: nothing could reach it.
 */
export function advancedActs(ctx, name, { powerBtn, powerMsg, info = null, root = null }) {
  if (notAllowed(ctx.entry())) return [];
  const who = ctx.label();
  return [
    // Another computer added by SSH where Hoprig runs as root: its move to an ordinary user over this hub's SSH login
    // (web/moveuser.js). A computer added another way runs the move on its own page (docs/COMPUTERS.md).
    name && info && info.via === 'ssh' && root === true ? section('Move Hoprig to an ordinary user', undefined, h('p.hint', `Where Hoprig works as root on ${who} (added by SSH): it moves to an ordinary user that exists there, and this main computer then signs in as that user.`), hubMoveBox(name, who)) : null,
    section('Power', undefined, h('p.hint', 'Restart or shut down the computer. Every session on it stops; you are asked first.'), h('div.savebar.start', powerBtn('reboot', 'Restart'), powerBtn('poweroff', 'Shut down')), powerMsg),
  ];
}

/**
 * Whether Its host key is offered for computer `info` (an entry of ~/api/machines) in state `entry`: one added with
 * a key file, or one whose host key changed. A computer reached without SSH has none on this computer.
 */
export const hostKeyShown = (info, entry) => Boolean(info) && info.via === 'ssh' && (info.key === true || (entry || {}).status === 'hostkey');

/**
 * Its host key: both prints, and "Use the new host key" behind a confirmation that names the computer and both prints.
 * The server keeps the new one only when the print sent is the one it reads there now.
 */
export async function compareHostKey(ctx, name, msg) {
  fill(msg, h('div.inline-busy', h('div.spinner.small', { 'aria-hidden': 'true' }), h('span', `Reading the host key of ${ctx.label()}…`)));
  let k;
  try {
    k = await api(`~/api/machines/${name}/hostkey`);
  } catch (e) {
    return fill(msg, errorBox(e));
  }
  if (k.same) return fill(msg, okBox(`${ctx.label()} shows the host key kept for it: ${k.now}`));
  fill(msg,
    h('div.cp-print',
      h('p', h('strong', `${ctx.label()} shows another host key than the one kept for it.`)),
      h('p.hint', 'Kept:'), h('code.cp-printcode', k.kept || 'none'),
      h('p.hint', 'Now:'), h('code.cp-printcode', k.now),
      h('p.hint', 'A server that was set up again (a new system on it) gets a new host key. Compare the new print with the one the company you rent it from shows. If they differ, someone may stand between this computer and that one: keep the old key and nothing is sent to it.')),
    h('div.savebar.start', btn('primary', { icon: 'check', label: `Use the new host key for ${ctx.label()}`, onclick: async () => {
      if (!(await confirmSheet({ title: `Use the new host key for ${ctx.label()}?`, text: `The kept print ${k.kept || '(none)'} is replaced by ${k.now}. From then on only the new one is accepted.`, ok: `Use it for ${ctx.label()}` }))) return;
      try {
        const r = await api(`~/api/machines/${name}/hostkey`, { print: k.now, confirm: name });
        fill(msg, r.machine.state === 'online' ? okBox(`The new host key is kept, and ${ctx.label()} answers.`) : okBox(`The new host key is kept. ${r.machine.error || ''}`));
        store.refresh();
      } catch (e) {
        fill(msg, errorBox(e));
      }
    } })));
}

// ======================= the page =======================

function viewPc({ frame, connectionBanner, sub, query }) {
  store.viewing = null;
  const part = PARTS.find((p) => p.id === sub);
  if (!part) {
    location.replace(link('#/computer'));
    return () => {};
  }
  const entry = () => store.all.find((m) => m.machine === machine.current) || null;
  const label = () => (entry() || {}).machineLabel || machine.current || 'This computer';
  let alive = true;
  let timer = null;
  const listeners = [];
  const key = keyOf();
  const ctx = {
    label,
    entry,
    connectionBanner,
    onData: (fn) => listeners.push(fn),
    reload: () => {
      refresh();
      if (part.id === '') facts();
    },
  };
  const tabs = tabBar('Parts of this page', PARTS.map((p) => ({ id: p.id, label: p.title, href: link(p.id ? `#/computer/${p.id}` : '#/computer') })), part.id);
  const content = part.id === 'setup' ? setupSection() : part.id === 'health' ? healthSection(ctx) : part.id === 'advanced' ? advanced(ctx) : overview(ctx);
  // A link back here names the part ("Setup"), and the computer once there are several.
  const place = () => (part.id ? (store.multi ? `${part.title} · ${label()}` : part.title) : label());
  // Its desktop: the apps of this computer as windows (web/desktop/; a grid of the apps on a small screen).
  const desktop = h('a.btn.secondary.small', { href: link('#/desktop') }, icon('monitor', { size: 16 }), h('span', 'Open desktop'));
  // "?show=<part>" (e.g. #/computer/setup?show=git): the part a sentence elsewhere names is brought into view.
  const shown = partOf(query);
  const draw = () => frame({ title: label(), place: place(), page: 'computer', back: '#/computers', backLabel: 'Computers', intro: 'One computer: how it is doing, what is set up on it, and its controls.', actions: notAllowed(entry()) ? [] : [desktop], body: [tabs, h('p.cp-parttext', partText(part, entry())), content] });
  draw();
  if (shown) showPart(shown, { alive: () => alive });
  const tell = () => listeners.forEach((fn) => fn());
  // The name may arrive after the first paint (and changes after Rename), and so may the state the line under the
  // tabs depends on (a computer that no longer lets this dashboard in).
  let named = label();
  let refused = notAllowed(entry());
  const unsubscribe = store.subscribe(() => {
    if (label() !== named || notAllowed(entry()) !== refused) {
      named = label();
      refused = notAllowed(entry());
      draw();
    }
    if (alive) tell(); // the sessions' states come from the session poll
  });
  const set = (patch) => {
    cache.set(key, { ...(cache.get(key) || {}), ...patch });
    if (alive) tell();
  };

  async function refresh() {
    clearTimeout(timer);
    try {
      set({ pc: await api('/api/pc'), failed: null });
    } catch (e) {
      // Another computer that does not answer: its old figures would mislead, so they go.
      set(machine.current ? { pc: null, failed: e } : { failed: e });
    }
    if (alive) timer = setTimeout(refresh, document.visibilityState === 'visible' ? 5000 : 30000);
  }
  // The slower, rarer facts once per visit.
  async function facts() {
    computerInfo().then((info) => set({ info, ...(machine.current ? { reach: reachThrough(info.main) } : {}) })).catch(() => {});
    api(at(machine.current, '/api/claude')).then((claude) => set({ claude })).catch(() => set({ claude: { installed: null } }));
    if (!machine.current) Promise.all([api('/api/settings'), api('/api/public-link').catch(() => null)])
      .then(([s, l]) => set({ reach: reachOf(s, l) }))
      .catch(() => set({ reach: { level: 'unknown', text: 'Its settings could not be read.' } }));
  }
  if (part.id !== 'setup' && part.id !== 'health') {
    refresh();
    if (part.id === '') facts();
  }
  return () => {
    alive = false;
    clearTimeout(timer);
    unsubscribe();
  };
}

registerPage({ id: 'computer', title: 'Computer', icon: 'cpu', navAs: 'computers', render: viewPc });
