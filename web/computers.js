// Computers (#/computers): one list of every computer whose sessions this dashboard shows, each leading to its own
// page (pc.js), where it is renamed, tested and removed. "Add a computer" (#/computers/add) asks where the other
// computer is and shows the steps for that case: by SSH, a computer that connects by itself (at home, behind a
// router), or by its address and a pairing code. Its Advanced part holds the rarer things about this computer:
// connecting it to another dashboard, a pairing code for another one, and who may control it. "Sign in another
// device" is Settings → Phones (signIn below). Everything here talks to this dashboard
// ("~/api/...") except what asks one computer (at(m, ...)). Linking a computer that cannot be reached (the line to
// paste, "Link to my main", what it is linked to) is in joinlink.js.
import { APP_NAME, COMMAND } from './brand.js';
import { icon } from './icons.js';
import {
  MACHINE_STATE, add, api, at, btn, clockAt, confirmSheet, copyText, fill, h, link, qrSvg, toast, ago, timeOf,
} from './lib.js';
import { registerPage } from './registry.js';
import { emptyState, errorBox, field, fold, groupHead, okBox, panel, radioCards, steps } from './shell.js';
import { busy, byCode, cmdLine, joinOther, mainLinkCard, waitingCode } from './joinlink.js';
import { rootLoginBox } from './rootlogin.js';
import { INSTALL_BRINGS_NODE, NO_MATCH, byKey, printCheck } from './sshkey.js';
import { osName, restartDone, restartingSince } from './pc.js';
import { partOf, showPart } from './showpart.js';
import { moveCard } from './move.js';
import { store } from './store.js';

// The Public link's switch on its settings page, opened at the switch itself (showpart.js).
export const PUBLIC_LINK_SWITCH = '#/settings/public-link?show=public-link-switch';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// What the Workspace page of a main computer may do here (src/workspace/whomay.mjs), in the words of a person.
export const MAIN_MAY = 'take a project off this computer, send its work to its git server, and change your folders of projects here';
const MAIN_ROW = ` · your main computer: its Workspace page may also ${MAIN_MAY}`;

/**
 * Follow a job's output ("…?from=N" answers { running, lines, next, result }) into `out` until it ends; `seen`, when
 * given, gets every line too.
 */
async function follow(path, out, isAlive, seen = null) {
  let from = 0;
  for (;;) {
    const r = await api(`${path}?from=${from}`);
    if (r.lines.length) add(out, `${r.lines.join('\n')}\n`);
    if (seen) seen.push(...r.lines);
    out.scrollTop = out.scrollHeight;
    from = r.next;
    if (!r.running || !isAlive()) return r.result;
    await new Promise((res) => setTimeout(res, 1000));
  }
}

/**
 * One row of the list, from what the session poll knows (`s`: label, state, sessions) and what the list of computers
 * knows (`m`: system, versions; null until it answers). The second line is always there, so nothing moves when it
 * fills in.
 */
export function computerLine(s, m, update) {
  const online = s.status === 'online';
  if (online) restartDone(s.machine);
  // A restart pressed on its page: it comes back by itself, so no steps to check (pc.js markRestart).
  const since = !online && s.status === 'offline' ? restartingSince(s.machine) : null;
  if (since) return { online, first: `Restarting since ${clockAt(since)}`, claude: 'It shows again here once it is up.' };
  const state = online ? 'Online' : MACHINE_STATE[s.status] || s.status || 'Offline';
  // Offline says what to do next: its own page lists what to check (pc.js offlineCard).
  const first = !online && state === 'Offline' ? 'Cannot be reached · open it to see what to check'
    : [state, m && osName(m.platform), online ? plural((s.sessions || []).length, 'session') : null].filter(Boolean).join(' · ');
  const claude = !m ? '…' : m.claude ? `Claude Code ${m.claude}${update ? ` · version ${update} is out` : ''}` : online ? 'Claude Code not installed' : s.error || 'Not answering';
  return { online, first, claude };
}

/**
 * The one line about a move of Hoprig, only while some computer has not followed the new main computer: on the old one
 * ("keep this computer on until they do", with Stop), on the new one (it waits for them). Nothing otherwise.
 */
export function followLine(f, stop) {
  if (!f) return null;
  const n = f.waiting.length;
  const m = f.expecting.length;
  if (n) return h('div.row.static.cp-follow', h('span.row-main', h('span.row-sub', `${plural(n, 'computer')} ${n === 1 ? 'has' : 'have'} not followed ${f.moved ? f.moved.label : 'the new main computer'} yet: keep this computer on until ${n === 1 ? 'it does' : 'they do'}.`)), btn('secondary small', { label: 'Stop', onclick: stop }));
  if (m) return h('div.row.static.cp-follow', h('span.row-main', h('span.row-sub', `Waiting for ${plural(m, 'computer')} to follow this one: ${f.expecting.map((e) => e.label).join(', ')}.`)));
  return null;
}

export function computerRow(s, m, update) {
  const l = computerLine(s, m, update);
  // The row has one target: the computer (its Health is a tab there).
  return h(`div.row.cp-row.cp-rowwrap${l.online ? '' : '.cp-off'}`,
    h('a.cp-rowlink', { href: link('#/computer', s.machine) },
      h('span.row-icon', icon('cpu')),
      // The name wraps on a phone: the label after it (This computer) is never cut away.
      h('span.row-main.cp-wrap',
        h('span.row-title', s.machineLabel, s.machine === null ? h('span.badge.soft', 'This computer') : null),
        h('span.row-sub', h(`span.cp-dot${l.online ? '.on' : ''}`, { 'aria-hidden': 'true' }), l.first),
        h('span.row-sub.cp-claude', l.claude)),
      h('span.row-end', icon('chevronRight', { size: 18 }))));
}

// ======================= the list =======================

function viewList(frame) {
  let alive = true;
  const list = h('div.rows', [1, 2].map(() => h('div.row.static.cp-row.cp-ghost', h('span.row-icon', icon('cpu')),
    h('span.row-main', h('span.row-title', ' '), h('span.row-sub', 'Looking at your computers…'), h('span.row-sub', ' ')))));
  const after = h('div');
  const move = moveCard(); // a card only while a move waits here, this computer handed Hoprig over, or an old hub asks
  const known = new Map(); // computer ('~' for this one) → its entry in /api/machines
  const updates = new Map(); // computer → the newer Claude Code version, when there is one
  const k = (name) => name || '~';
  let failed = null;
  let follow = null; // who has not followed a new main computer yet (src/machines/follow.mjs); only ever shown while it is so
  frame({
    title: 'Computers',
    page: 'computers',
    intro: 'Every computer whose sessions you see here. Open one to see how it is doing, set it up or change it.',
    primary: { label: 'Add a computer', icon: 'plus', href: '#/computers/add' },
    // Not a computer: its own group under the list, so it does not read as one more row of it.
    body: [move.el, list, after, groupHead('Keep your work'), h('div.rows', h('a.row', { href: link('#/leave') }, h('span.row-icon', icon('archive')), h('span.row-main.cp-wrap', h('span.row-title', 'Before you format this computer'), h('span.row-sub', 'What exists only on this computer, and what to do about each before it is erased.')), h('span.row-end', icon('chevronRight', { size: 18 }))))],
  });
  const paint = () => {
    if (!alive) return;
    if (failed && !store.all.length) {
      fill(list, h('div.row.static', h('span.row-main', errorBox(`The list could not be read: ${failed.message}`))));
      return fill(after, h('div.savebar.start', btn('secondary', { icon: 'refresh', label: 'Try again', onclick: () => { failed = null; load(); store.refresh(); } })));
    }
    if (!store.all.length) return;
    fill(list, store.all.map((s) => computerRow(s, known.get(k(s.machine)) || null, updates.get(k(s.machine)))));
    // Only this one: it may be the main one (add others) or not: then it is linked to the main one (which shows it,
    // not this list), or it can be linked from here. A move of Hoprig that others have not followed yet shows one line.
    fill(after, followLine(follow, async () => {
      await api('~/api/follow/stop', {});
      follow = null;
      paint();
    }), store.all.length === 1
      ? [joined && joined.length ? null : emptyState('cpu', 'Only this computer so far. Add another one to see its sessions here too, and to look after it from here.'),
        joined ? mainLinkCard(joined, loadJoins) : null]
      : null);
  };
  let joined = null; // the main computers this one is linked to (GET ~/api/joins), null until known
  let joinTimer = null;
  async function loadJoins() {
    clearTimeout(joinTimer);
    try {
      joined = (await api('~/api/joins')).joined;
    } catch {
      joined = joined || [];
    }
    paint();
    // While linked, keep its state fresh (a dropped connection comes back by itself).
    if (alive && joined.length) joinTimer = setTimeout(loadJoins, 5000);
  }
  async function load() {
    try {
      const d = await api('~/api/machines');
      known.set('~', { platform: d.self.platform, claude: d.self.claude, version: d.self.version });
      for (const m of d.machines) known.set(k(m.name), m);
      failed = null;
      follow = await api('~/api/follow/state').catch(() => null);
      // Which ones have a newer Claude Code: asked of each online computer, in parallel.
      for (const m of [{ name: null, state: 'online' }, ...d.machines]) {
        if (m.state !== 'online') continue;
        api(at(m.name, '/api/claude')).then((c) => {
          if (c.updateAvailable) {
            updates.set(k(m.name), c.latest);
            paint();
          }
        }).catch(() => {});
      }
    } catch (e) {
      failed = e;
    }
    paint();
  }
  const unsubscribe = store.subscribe(paint);
  load();
  loadJoins();
  return () => {
    alive = false;
    clearTimeout(joinTimer);
    move.stop();
    unsubscribe();
  };
}

// ======================= Add a computer =======================

// A laptop of his comes first: it is the case of most people, and it needs no word they do not know. The titles are
// quoted by set-up's closing lines and the documents, so they stay; the lines under them say it in plain words.
const WAYS = [
  { value: 'join', title: 'It is at home or behind a router and cannot be reached from here', sub: 'A laptop or another computer of yours, at home or anywhere else: it connects to this one by itself. You paste one line there.' },
  { value: 'ssh', title: 'I can reach it by SSH from this computer', sub: 'A server you rent (the company you rent it from gave you an address and a key file), or a computer this one already logs in to.' },
  { value: 'url', title: 'It has an address (the same network, or its public link)', sub: `Its own ${APP_NAME} dashboard can be opened from here. You enter its address and a pairing code.` },
];

// `query`: "?show=who-may-control" (Settings → Security → Other computers) opens that part under Advanced.
function viewAdd(frame, query) {
  let alive = true;
  const isAlive = () => alive;
  // A line shown in this tab still waits for its computer (a reload): that way is open again.
  let way = waitingCode() ? 'join' : null;
  const choice = h('div');
  const how = h('div.cp-how');
  const paintChoice = () => fill(choice, radioCards('add-way', WAYS, way, (v) => {
    way = v;
    paintChoice();
    paintHow();
  }));
  const paintHow = () => fill(how, way === 'ssh' ? bySsh(isAlive) : way === 'join' ? byCode(isAlive) : way === 'url' ? byAddress() : null);
  paintChoice();
  paintHow();
  frame({
    title: 'Add a computer',
    page: 'computers',
    back: '#/computers',
    backLabel: 'Computers',
    intro: 'Show another computer\'s sessions here and look after it from this page. It needs ' + APP_NAME + ' installed there.',
    body: [
      groupHead('What is the other computer?'),
      choice, how,
      fold('computers-add', 'Advanced',
        panel({ icon: 'swap', title: 'Show this computer on another dashboard', desc: 'The other way round: this computer connects out to a dashboard on another computer, such as a server.' }, ...joinOther({ isAlive })),
        panel({ icon: 'key', title: 'Let another computer add this one', desc: 'Shows a pairing code to type on the other computer\'s page. Adding by SSH there needs no code.' }, ...pairCode({ isAlive })),
        panel({ id: 'who-may-control', icon: 'lock', title: 'Who may control this computer', desc: 'Other computers\' dashboards that can see and drive the sessions here. They cannot change the password or this list.' }, ...tokens({ isAlive }))),
    ],
  });
  // After the page is drawn (it opens at its top), as Work settings do (web/work.js).
  const shown = partOf(query);
  if (shown) setTimeout(() => alive && showPart(shown, { alive: isAlive }), 0);
  return () => {
    alive = false;
  };
}

/** The labels of the installer's closing list "Still yours to do:" (src/setup/ui.mjs closingList), in its order. */
export function todoOf(lines) {
  const at = lines.findLastIndex((l) => /^\s*Still yours to do:\s*$/.test(l));
  if (at < 0) return [];
  return lines.slice(at + 1).map((l) => /^\s*· ([^:]+):/.exec(l)).filter(Boolean).map((m) => m[1].trim());
}

/**
 * The result of an add that worked: what was added, where to go next. `job` ({ out, lines }): the installer's output
 * when this page installed it there; its to-do list stays in sight, and the output itself under Show what it did.
 */
function added(m, hint, job = null) {
  store.refresh();
  toast(`${m.label} added`);
  // The step of the add: the new computer takes this one's session defaults, Auto mode, bypass switch and rules.
  const level = h('p', { role: 'status' });
  api(`~/api/machines/${m.name}/level`, {}).then(
    (r) => fill(level, h('span.banner.info', icon('info', { size: 18 }), h('span', `${m.label} has this computer's session defaults, Auto mode and rules.${r.left.length ? ` Left out (not there): ${r.left.join(', ')}.` : ''}`))),
    (e) => fill(level, h('span.banner.warn', icon('alert', { size: 18 }), h('span', `${m.label} did not take this computer's settings: ${e.message}. Its Advanced page has Make like this computer.`))),
  );
  const out = job && job.lines.length ? job.out : null;
  const todo = out ? todoOf(job.lines) : [];
  return [
    okBox(`${m.label} is added. Its sessions show on Home and in the list of computers.`),
    level,
    hint ? h('p.banner.info', icon('info', { size: 18 }), h('span', hint)) : null,
    todo.length ? h('div.hint', h('p', h('b', `Still yours to do on ${m.label}:`)), h('ul.cp-todo', todo.map((t) => h('li', t)))) : null,
    todo.includes('Sign in to Claude Code')
      ? h('p.banner.info', icon('info', { size: 18 }), h('span', `A session on ${m.label} needs Claude Code signed in there first: its Health shows how.`))
      : null,
    h('div.savebar.start', h('a.btn.primary', { href: link('#/computer', m.name) }, `Open ${m.label}`),
      todo.length ? h('a.btn.ghost', { href: link('#/computer/health', m.name) }, `Health of ${m.label}`) : h('a.btn.ghost', { href: '#/computers' }, 'All computers')),
    out ? h('details.fold', h('summary.fold-summary', h('span', 'Show what it did'), icon('chevronDown', { size: 18 })), h('div.fold-body', out)) : null,
  ];
}

// ---- (a) by SSH ----
function bySsh(isAlive) {
  const input = h('input.field', { placeholder: 'user@host, or a name from ~/.ssh/config', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'SSH address' });
  const msg = h('div', { role: 'status' });
  const go = h('button.btn.primary', { type: 'submit' }, icon('plus', { size: 18 }), h('span', 'Add'));

  // `stayRoot` ({ sentence }): typed in the root-login box, to keep Hoprig on root there on purpose.
  // `workUser`: he confirmed that the root login makes the work user there; the add then uses that user's login.
  async function install(target, stayRoot, rootWords = null, workUser = false) {
    const out = h('pre.output', { 'aria-live': 'polite' });
    const lines = [];
    fill(msg, busy(`Installing ${APP_NAME} on ${target}… this can take a few minutes.`), out);
    try {
      await api('~/api/machines/install', { target, confirm: target, ...(stayRoot ? { stayRoot } : {}), ...(workUser ? { workUser } : {}) });
      const r = await follow('~/api/machines/install', out, isAlive, lines);
      if (r && r.ok) return addIt(r.target || target, null, { out, lines });
      // The job ended: its output and why, without the busy line.
      fill(msg, out, errorBox(r && r.error ? r.error : 'The installer did not finish: see its output above. Fix what it says, then press Add again.'));
    } catch (e) {
      // A root login there: nothing was installed; the box says why and offers the work user or the sentence.
      const words = rootWords || e.message;
      if (e.code === 'root-login' || (e.code === 'stay-root' && rootWords)) return fill(msg, rootLoginBox(words, (s) => install(target, s, words), e.code === 'stay-root' ? e.message : null, { server: target.replace(/^.*@/, ''), makeUser: (w) => install(target, null, words, w || true) }));
      fill(msg, out.firstChild ? out : null, errorBox(e));
    }
  }

  // `print`: the host key print he compared and confirmed, for a computer whose host key this one did not know yet.
  // `job` ({ out, lines }): the installer's output, when this page has just installed it there.
  async function addIt(value, print = null, job = null) {
    const target = (value ?? input.value).trim();
    if (!target) return fill(msg, errorBox('Type the SSH address of the other computer, such as me@laptop.'));
    go.disabled = true;
    fill(msg, busy(`Connecting to ${target} by SSH…`));
    try {
      const r = await api('~/api/machines/ssh', { target, ...(print ? { print } : {}) });
      input.value = '';
      fill(msg, added(r.machine, r.hint, job));
    } catch (e) {
      if (e.code === 'not-installed' || (e.data && e.data.installCommand)) {
        const cmd = e.data.installCommand;
        fill(msg,
          errorBox(e),
          h('p.hint', `${e.data.canInstall ? 'Let this page install it there, or type this line there yourself' : 'Type this line there'}, then press Add again. ${INSTALL_BRINGS_NODE}`),
          cmdLine(cmd),
          // Installing asks first, naming the computer, as the key-file way does (docs/COMPUTERS.md).
          e.data.canInstall ? h('div.savebar.start', btn('primary', { icon: 'download', label: 'Install it there for me', onclick: async () => {
            if (await confirmSheet({ title: `Install ${APP_NAME} on ${target}?`, text: `The installer runs on ${target} as the user this computer logs in with there. Its lines show here as they come.`, ok: `Install on ${target}` })) install(target);
          } })) : null);
      } else if (e.code === 'ssh-hostkey' && e.data && e.data.print) {
        // A host key this computer does not know yet (the first time, the normal case): compared here, as the key-file
        // way does, instead of in a terminal.
        fill(msg, printCheck({ of: target, shown: target, print: e.data.print, onMatch: () => addIt(target, e.data.print), onNo: () => fill(msg, errorBox(NO_MATCH)) }));
      } else {
        // The way round a password belongs only under a refused login; any other refusal says itself what to fix.
        fill(msg, errorBox(e), e.code === 'ssh-auth' ? h('p.hint', `Next: if it asks for a password, choose "I have a key file for it" above and give the key the company you rent it from gave you; or check that "ssh ${target}" works from this computer without a password, then press Add again.`) : null);
      }
    }
    go.disabled = false;
  }

  // Two ways to log in: a name ssh on this computer already knows (its ~/.ssh), or a key file given here.
  const KEY_WAYS = [
    { value: 'known', title: 'This computer already logs in there', sub: 'With "ssh user@host" or a name from ~/.ssh/config, without a password.' },
    { value: 'key', title: 'I have a key file for it', sub: 'Such as the one the company you rent a server from gives you. Paste it or pick the file; it is kept only here.' },
  ];
  let keyWay = 'known';
  const wayBox = h('div');
  const body = h('div');
  const paintWay = () => {
    fill(wayBox, radioCards('ssh-way', KEY_WAYS, keyWay, (v) => {
      keyWay = v;
      paintWay();
    }));
    fill(body, keyWay === 'key' ? byKey(isAlive, added) : known);
  };
  const known = h('div', steps(
      [h('strong', 'Make sure this computer can log in there with an SSH key.'), h('span.hint', 'If it asks for a password, choose "I have a key file for it" above instead, or ask the company you rent it from for a key.')],
      [h('strong', 'Type its SSH address and press Add.'),
        h('form.inlineform', { onsubmit: (e) => { e.preventDefault(); addIt(); } }, input, go)]),
    msg);
  paintWay();
  // What happens first, in one line; then how this computer logs in there, and the numbered steps of that way.
  return h('section.card.panel', h('p', h('strong', `${APP_NAME} installs itself there over SSH.`)), wayBox, body);
}

// ---- (c) by its address and a pairing code ----
function byAddress() {
  const urlInput = h('input.field', { type: 'url', placeholder: 'https://laptop.example.com or http://192.168.1.20:7433', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const codeInput = h('input.field.mono', { placeholder: 'K7QM-4XP2', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: 12 });
  const msg = h('div', { role: 'status' });
  const go = h('button.btn.primary', { type: 'submit' }, 'Pair');
  async function pair() {
    if (!urlInput.value.trim() || !codeInput.value.trim()) return fill(msg, errorBox('Type both: its address and the pairing code shown there.'));
    go.disabled = true;
    fill(msg, busy('Pairing…'));
    try {
      const r = await api('~/api/machines/url', { url: urlInput.value.trim(), code: codeInput.value.trim() });
      urlInput.value = codeInput.value = '';
      fill(msg, added(r.machine, r.hint));
    } catch (e) {
      fill(msg, errorBox(e), h('p.hint', 'Next: check that the address opens in a browser on this computer, and that the code is fresh (it works once, for 10 minutes). Then press Pair again.'));
    }
    go.disabled = false;
  }
  return h('section.card.panel',
    h('form.stack', { onsubmit: (e) => { e.preventDefault(); pair(); } },
      steps(
        [h('strong', 'On the other computer, show a pairing code.'), h('span.hint', `Open its dashboard there: Computers → Add a computer → Advanced → Let another computer add this one. (In a terminal there: ${COMMAND} pair.)`)],
        [field('Its dashboard address', urlInput), field('Pairing code', codeInput, 'A code works once, for 10 minutes.')],
        [h('strong', 'Press Pair.'), h('div.savebar.start', go)]),
      msg));
}

/** Add a computer → Advanced → "Let another computer add this one": a one-time pairing code. */
function pairCode({ isAlive }) {
  const box = h('div');
  let timer = null;
  async function show() {
    clearTimeout(timer);
    let c;
    try {
      c = await api('~/api/pair/code', {});
    } catch (e) {
      return fill(box, h('p.form-error', e.message));
    }
    fill(box,
      h('div.bigcode', { 'aria-label': `Pairing code ${c.code.split('').join(' ')}` }, c.code),
      h('p.hint', `On the other computer: Computers → Add a computer → "It has an address". Enter this computer's address and the code. It works once, until ${timeOf(c.expires)}.`));
    const poll = async () => {
      if (!isAlive()) return;
      try {
        const s = await api(`~/api/pair/code?id=${c.id}`);
        if (s.status === 'claimed') {
          fill(box, h('p.banner.info', icon('check', { size: 18 }), h('span', `Paired: "${s.by}" may now control this computer.`)));
          return;
        }
        if (s.status === 'expired') return fill(box, h('p.hint', 'The code expired.'));
      } catch {
        /* try again */
      }
      timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
  }
  return [box, h('div.savebar', btn('secondary', { icon: 'key', label: 'Show a pairing code', onclick: show }))];
}

/** Add a computer → Advanced → "Who may control this computer": the tokens other dashboards hold. */
function tokens({ isAlive }) {
  const list = h('div.rows');
  async function paint() {
    let d;
    try {
      d = await api('~/api/tokens');
    } catch (e) {
      return fill(list, h('div.row.static', h('span.form-error', e.message)));
    }
    if (!isAlive()) return;
    fill(list, d.tokens.length
      ? d.tokens.map((t) => h('div.row.static.col.mrow',
        h('div.mrow-top',
          h('span.row-icon', icon('cpu')),
          h('span.row-main', h('span.row-title', t.name), h('span.row-sub.pj-wrap', `Added ${ago(t.created)}${t.lastUsed ? ` · last used ${ago(t.lastUsed)}` : ' · not used yet'}${t.hub ? MAIN_ROW : ''}`))),
        // Two buttons: under the name, so that at phone width the name is never cut. A hub that added this computer
        // before tokens had the mark holds a plain one: the owner marks it here.
        h('div.mrow-actions', btn('small ghost', { icon: 'cpu', label: t.hub ? 'Not my main computer' : 'Mark as my main computer', onclick: async () => {
          if (!t.hub && !(await confirmSheet({ title: `Is ${t.name} your main computer?`, text: `The Workspace page of ${t.name} may then ${MAIN_MAY}, each with the same questions as on this page. Mark it only for a dashboard of yours, never for a script.`, ok: 'Mark as my main computer' }))) return;
          try {
            await api(`~/api/tokens/${t.id}/hub`, { hub: !t.hub });
            toast(t.hub ? `${t.name} is no longer marked as your main computer` : `${t.name} is marked as your main computer`);
            paint();
          } catch (e) {
            toast(e, { kind: 'error' });
          }
        } }),
        btn('small ghost', { icon: 'trash', label: 'Revoke', onclick: async () => {
          if (!(await confirmSheet({ title: `Revoke ${t.name}?`, text: `The dashboard on ${t.name} can no longer see or control this computer. It can be allowed again by adding this computer there again.`, ok: 'Revoke', danger: true }))) return;
          try {
            await api(`~/api/tokens/${t.id}/revoke`, {});
            toast(`${t.name} can no longer control this computer`);
            paint();
          } catch (e) {
            toast(e, { kind: 'error' });
          }
        } }))))
      : h('div.row.static', h('span.row-main', h('span.row-sub', 'Nobody else. Another computer gets in only when you add this one there.'))));
  }
  paint();
  return [list];
}

/** Where a phone will connect, in words: the address, and how far it reaches (a home address, or from anywhere). */
export function phoneWhere(address) {
  let u;
  try {
    u = new URL(address);
  } catch {
    return '';
  }
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(u.hostname);
  const [a, b] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  const home = u.protocol === 'http:' && (/\.local$/.test(u.hostname) || (m && (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127))));
  return `Your phone will use ${u.origin} (${home ? 'this Wi-Fi only' : 'from anywhere'})`;
}

/** The three ways to let a phone reach this computer, when it is open only to itself. `now`: Phones, where the public
 * link's switch is the next step on the same page. */
function phoneWays(now = false) {
  return h('div.hint',
    h('p', `Your phone cannot reach this computer yet. Pick a way, then press ${now ? 'New code' : 'Connect a phone again'}.`),
    h('ul',
      h('li', h('b', 'On this Wi-Fi'), `: on this computer, run ${COMMAND} setup --access network, then open Hoprig again.`),
      h('li', h('b', 'From anywhere'), ': turn on the public link. ', now ? 'Its switch is step 2 below.' : h('a', { href: link(PUBLIC_LINK_SWITCH) }, 'Open the switch')),
      h('li', h('b', 'Your own domain'), ': set it in Settings → Public link. ', h('a', { href: link('#/settings/public-link') }, 'Open Public link'))));
}

/**
 * Settings → Phones → "Connect a phone": the QR code of a one-time sign-in link, and where the phone will connect.
 * `onUsed()` is called when the phone has signed in (the list of phones is drawn again). `now`: the code is shown at
 * once and the button makes a new one. `renew(fn)` is given the function that makes a new code (the public link
 * turned on: the phone's address changed).
 */
// Phones shows its code as it opens (`now`), and only ONE code made by that page works at a time: an open while the
// last one still works shows that one again, and a new one (New code, the public link turned on, an open after a
// reload) ends the one before on the server (`replaces`). The id is kept for the tab, so a reload can end it too.
let pageCode = null; // the last code Phones made in this tab: { id, url, qr, expires, local }
const CODE_KEY = 'phones.code';
const keptId = () => {
  try {
    return sessionStorage.getItem(CODE_KEY);
  } catch {
    return null;
  }
};
const keepId = (id) => {
  try {
    if (id) sessionStorage.setItem(CODE_KEY, id);
    else sessionStorage.removeItem(CODE_KEY);
  } catch {
    /* no storage: the tab's own memory still holds it */
  }
};
/** Where the code is, for a phone that may not make one (signed in with its own key). */
export const CODE_ON_COMPUTER = 'The code is on the computer: open Hoprig there and go to Settings → Phones.';

/** `mayMake`: a promise of whether this browser may make a code (false on a phone signed in with its own key). */
export function signIn({ isAlive, onUsed = null, now = false, renew = null, mayMake = null }) {
  const box = h('div.signin');
  let timer = null;
  // The id of the last code made here while it still works: pressed again, the new code replaces it there, so only
  // the one on the screen signs in.
  let shown = null;
  const forget = () => {
    shown = null;
    if (now) {
      pageCode = null;
      keepId(null);
    }
  };
  /** `fresh`: a new code even when the one this page made still works (New code, the public link turned on). */
  async function show(fresh = true) {
    clearTimeout(timer);
    if (mayMake && !(await mayMake)) return fill(box, h('p.hint', CODE_ON_COMPUTER));
    let l = null;
    if (now && !fresh && pageCode && pageCode.expires - Date.now() > 60_000) {
      const st = await api(`~/api/login/links/${pageCode.id}`).catch(() => null);
      if (st && st.status !== 'used' && st.status !== 'expired') l = pageCode;
    }
    if (!l) {
      const replaces = shown || (now ? (pageCode && pageCode.id) || keptId() : null);
      try {
        l = await api('~/api/login/links', { for: 'phone', ...(replaces ? { replaces } : {}) });
      } catch (e) {
        // A phone signed in with its own key may not make codes (server.mjs DEVICE_FORBIDDEN_POST): where to get one.
        if (now && e.status === 403) return fill(box, h('p.hint', CODE_ON_COMPUTER));
        return fill(box, e.code === 'phone-address' ? phoneWays(now) : h('p.form-error', e.message));
      }
      if (now) {
        pageCode = l;
        keepId(l.id);
      }
    }
    shown = l.id;
    if (l.local) return fill(box, phoneWays(now));
    fill(box,
      l.qr ? h('div.qrbox', qrSvg(l.qr)) : null,
      h('p.hint', now ? 'It works once, for 15 minutes.' : 'Scan this code with your phone\'s camera. It works once, for 15 minutes.'),
      h('p.hint', phoneWhere(l.url)),
      h('div.cmdline', h('code', l.url), btn('icon ghost', { icon: 'copy', title: 'Copy the link', onclick: async () => toast((await copyText(l.url)) ? 'Copied: it works once' : 'Select and copy it by hand') })));
    const poll = async () => {
      if (!isAlive()) return;
      try {
        const s = await api(`~/api/login/links/${l.id}`);
        if (s.status === 'used' || s.status === 'expired') forget();
        if (s.status === 'used') {
          fill(box, h('p.banner.info', icon('check', { size: 18 }), h('span', 'Phone signed in. The code no longer works.')));
          return onUsed?.();
        }
        if (s.status === 'expired') return fill(box, h('p.hint', `The code expired. Press ${now ? 'New code' : 'Connect a phone'} for a new one.`));
      } catch {
        /* try again */
      }
      timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
  }
  renew?.(() => isAlive() && show());
  if (now) {
    show(false);
    const again = h('div.savebar', btn('secondary', { icon: 'refresh', label: 'New code', onclick: () => show() }));
    if (mayMake) mayMake.then((ok) => ok || again.remove());
    return [box, again];
  }
  return [box, h('div.savebar', btn('primary', { icon: 'plus', label: 'Connect a phone', onclick: () => show() }))];
}

// ---- the page ----
function viewComputers({ frame, sub, query }) {
  store.viewing = null;
  if (sub === 'add') return viewAdd(frame, query);
  if (sub) location.replace('#/computers');
  return viewList(frame);
}

registerPage({ id: 'computers', title: 'Computers', icon: 'cpu', group: 'main', order: 30, render: viewComputers });
