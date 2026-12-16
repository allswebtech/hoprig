// One computer's Health part (#/computer/health, #/m/<computer>/computer/health). It opens with one card: a status line
// ("Everything works", "2 need your yes", "1 only you can do"), at most three problem rows with the class of their fix,
// and at most two buttons: Fix (the doctor's *by itself* fixes, then one sheet for the *asks once* ones: POST
// /api/doctor/fix, src/server/doctorroutes.mjs) and Update (that computer's update plan: POST /api/updates/run, and
// "Do not wait"). Under it three folds: All checks (every line of the doctor, each with its Fix or line to type), the
// gateways (install, start, stop, run as a service, open its page), and
// load, memory and disks. An older Hoprig there, whose answer carries no `repair`, gets the rows it always got. Read
// when the part opens or Refresh is pressed, never on a timer (a running update is followed until it ends). Another
// computer's health comes through this dashboard's own link to it (~/api/machines/<name>/health); one that does not
// answer says since when, never that it is fine.
import { APP_NAME } from './brand.js';
import { icon } from './icons.js';
import { MACHINE_STATE, add, ago, api, btn, bytes, confirmSheet, fill, h, link, machine, openSheet, promptSheet, toast, wayLink, fullTime } from './lib.js';
import { errorBox, fold, groupHead, listRow, okBox, panel } from './shell.js';
import { startSetup } from './setupjob.js';
import { busy, cmdLine } from './joinlink.js';
import { addonJob as gatewayJob, jobPart, placeBeside, updateQuestion, versionWords } from './gatewayacts.js';
import { claudeLoginButton } from './claudelogin.js';
import { newestOf, pendingOf, updateLine } from './updates.js';

const MARK = { ok: 'check', fail: 'x', warn: 'alert', info: 'info' };
// The parts of the page a check names as the place it is done (src/machines/health.mjs ASKED and DONE_ON).
const PLACES = { 'Setup → Git and GitHub': '#/computer/setup', 'Settings → Runs as root': '#/settings/root', Providers: '#/providers', Skills: '#/skills', Home: '#/' };
// Why a line with administrator rights is his to type: the page never takes the computer's password.
export const ADMIN_WHY = 'It needs administrator rights, so the computer asks for your password, which only you type.';
export const ENTER_HINT = 'Press Enter in the terminal to run it.';
const row = (ic, title, sub, end = null) => h('div.row.static', h('span.row-icon', icon(ic)), h('span.row-main', h('span.row-title', title), sub ? h('span.row-sub', sub) : null), end);
const local = () => ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(location.hostname);
/**
 * The host name of a plain link to a gateway on this computer (it listens on 127.0.0.1): never the page's own, so the
 * dashboard's sign-in cookie (kept per host name, not per port) is never sent to the gateway and it is another site.
 * The same rule as src/machines/forward.mjs otherLoopback.
 */
export const otherLoopback = (pageHost) => (['localhost', '[::1]', '::1'].includes(String(pageHost || '').toLowerCase()) ? '127.0.0.1' : 'localhost');

/**
 * The host name of a plain link to a gateway on this computer: a loopback name the page is not on and the owner is not
 * signed in under (`signedIn`), since a browser sends a name's cookie to every port of it. Null when there is none.
 */
export function plainHost(pageHost, signedIn = []) {
  const own = String(pageHost || '').toLowerCase();
  return ['localhost', '127.0.0.1'].find((n) => n !== own && !signedIn.includes(n)) || null;
}

/** The one sentence for a computer linked without SSH: why its page cannot be opened from here, and where. */
export const noForwardWords = (title, label, port) => `${title}'s page cannot be opened from here, because ${label} is linked to this dashboard without SSH and so this dashboard has no way to reach that page: open it in a browser on ${label} itself, at http://127.0.0.1:${port}/.`;

/** "Load 0.4 of 4 processors · Memory 2.1 GB of 8 GB used · / 20 GB of 100 GB used": the figures as one line each. */
export function figures(hl) {
  const out = [];
  if (hl.load && Number.isFinite(hl.load[0]) && hl.cpus) out.push(['Load', `${hl.load[0].toFixed(2)} on ${hl.cpus} processor${hl.cpus === 1 ? '' : 's'} (the last minute)`]);
  if (hl.memory && hl.memory.total) out.push(['Memory', `${bytes(hl.memory.total - hl.memory.available)} of ${bytes(hl.memory.total)} used`]);
  for (const d of hl.disks || []) out.push([d.mount === '/' ? 'Main disk' : `Disk ${d.mount}`, `${bytes(d.used)} of ${bytes(d.size)} used, ${bytes(d.avail)} free`]);
  return out;
}

/**
 * What a check's fix is to the person who types it: a command for a terminal, or a sentence to read ("Restart the
 * computer when it suits you."). The coding tool's sign-in on another computer is its one command there.
 */
export function typedFix(c) {
  if (c.action === 'claude-login') return { command: 'claude auth login' };
  const f = String(c.fix || '').trim();
  return /^[A-Z][^]*\.$/.test(f) ? { sentence: f } : { command: f };
}

/** What a Fix's confirmation says: whether it needs administrator rights there, and the commands it runs. */
export function fixText(c, computer) {
  const runs = c.commands && c.commands.length ? c.commands.join(' · ') : c.fix || 'the setup of that part';
  return `${c.admin ? `This needs administrator rights on ${computer}. ` : ''}It runs on ${computer}: ${runs}`;
}

/** What a gateway's press did, in its own lines ("Stopped Relay's service. Stopped the copy …"), else `plain`. */
export const said = (r, plain) => (r && Array.isArray(r.lines) && r.lines.length ? `${r.lines.join('. ')}.` : plain);

/** A start's first lines, shown once (a first password among them): never again after this page shows them. */
export function firstBox(lines) {
  if (!Array.isArray(lines) || !lines.length) return null;
  return h('div.cp-first', h('p.hint', 'What it printed as it started, shown this once: copy a first password now. Hoprig keeps none of it.'), h('pre.output', lines.join('\n')));
}

/**
 * The words for a computer that does not answer: its time is when its health was last read here (hub.mjs health), not
 * when it last answered (its sessions may have answered since), so the sentence says which time it is.
 */
export const notReached = (label, seenAt) => `${label} does not answer now. ${seenAt ? `Its health was last read here on ${fullTime(seenAt)} (${ago(seenAt)}).` : 'Its health was never read here.'}`;

/**
 * The red box and the line under the reason when another computer's health could not be read ({ state, seenAt } of
 * ~/api/machines/<name>/health). A computer that answers but no longer lets this dashboard in is named by its state, as
 * the Computers list names it: it was reached, so "never reached" and "until it answers" would be untrue.
 */
export function unreachedWords(r, label) {
  if (r.state === 'unauthorised') {
    return { head: `${label}: ${MACHINE_STATE.unauthorised}.`, hint: 'Nothing here is shown as fine while it does not let this dashboard in. Do what the line above says, then press Refresh.', way: wayLink({ code: 'computer-not-allowed' }) };
  }
  return {
    // A computer that answered (a new host key, a Hoprig too old) is named by its state, as the Computers list names it.
    head: r.state && r.state !== 'offline' && MACHINE_STATE[r.state] ? `${label}: ${MACHINE_STATE[r.state]}.` : notReached(label, r.seenAt),
    hint: r.state === 'hostkey'
      ? 'Nothing is sent to it until you choose: Advanced → Its host key shows both prints and lets you keep the new one.'
      : !r.state || r.state === 'offline'
        ? 'Nothing here is shown as fine until it answers. Check that it is on and online, then press Refresh.'
        : 'Nothing here is shown as fine until it answers. Do what the line above says, then press Refresh.',
  };
}

/**
 * The restart sheet's text: what happens to the sessions of computer `where`, from its automation status `st`
 * (restoreDefault: built-in terminals, which end with the dashboard; restoreOn: "Reopen sessions after a restart").
 */
export function restartWords(st, where) {
  const sessions = !st
    ? 'Sessions kept by tmux go on through the restart; sessions in the built-in terminals end with it, and come back only if "Reopen sessions after a restart" is on.'
    : st.restoreDefault
      ? `Its sessions run in the built-in terminals, which end with the restart; "Reopen sessions after a restart" is ${st.restoreOn ? 'on, so they come back' : 'off, so they do not come back'} (their conversations can be continued).`
      : 'Its sessions are kept by tmux: they go on through the restart.';
  return `${sessions} A reply an App session is writing at that moment is cut off. This page loses ${where} for a few seconds.`;
}

// ---------- the first screen: one card (src/machines/health.mjs `plan`, the doctor's classes) ----------

/** The word on a problem row: the doctor's class of its fix (src/setup/fixes.mjs). */
export const CLASS_WORD = { self: 'By itself', ask: 'Needs your yes', owner: 'Only you' };
export const TOP_ROWS = 3;

/** The card's status line from the number of fixes of each class. */
export function statusLine({ self = 0, ask = 0, owner = 0 }) {
  const parts = [ask ? `${ask} need${ask === 1 ? 's' : ''} your yes` : null, owner ? `${owner} only you can do` : null].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  return self ? `${self} to fix` : 'Everything works';
}

/**
 * What the card shows, from that computer's answer: { status, rows: [{ c, cls }] (at most TOP_ROWS), more, self, ask,
 * owner, fix }. Null when the answer has no plan: an older Hoprig there, whose rows are shown as before.
 */
export function healthTop(hl) {
  const p = hl && hl.plan;
  if (!p || !Array.isArray(p.self) || !Array.isArray(p.ask) || !Array.isArray(p.owner)) return null;
  const byId = new Map((hl.checks || []).map((c) => [c.id, c]));
  const pick = (ids) => ids.map((id) => byId.get(id)).filter(Boolean);
  const [self, ask, owner] = [pick(p.self), pick(p.ask), pick(p.owner)];
  const all = [...ask.map((c) => ({ c, cls: 'ask' })), ...owner.map((c) => ({ c, cls: 'owner' })), ...self.map((c) => ({ c, cls: 'self' }))];
  return {
    status: statusLine({ self: self.length, ask: ask.length, owner: owner.length }),
    rows: all.slice(0, TOP_ROWS),
    more: Math.max(0, all.length - TOP_ROWS),
    self, ask, owner,
    fix: !!(self.length + ask.length),
  };
}

/** One line of what a Fix did (POST /api/doctor/fix results). */
export function fixResultLine(r) {
  const said = String(r.said || '').replace(/\.$/, '');
  if (r.ok) return `Fixed: ${r.label}${said ? `: ${said}` : ''}.`;
  if (r.waits) return `Not done yet: ${r.label}: it ${said}. Press Fix again when that work ends.`;
  if (r.skipped && said === 'nothing asks for it now') return `Fine now: ${r.label}.`;
  return `Not fixed: ${r.label}${said ? `: ${said}` : ''}.`;
}

export function healthSection(ctx) {
  const name = machine.current;
  const top = h('div', { role: 'status' }, busy('Asking for its health…'));
  const gwBox = h('div');
  // The answer to the last press stays while the list under it is drawn again.
  const msg = h('div', { role: 'status' });
  // Restart the dashboard's answer, under its button: the gateways part (where msg is) is not always drawn.
  const restartMsg = h('div', { role: 'status' });
  const refresh = btn('secondary small', { icon: 'refresh', label: 'Refresh', onclick: () => load() });
  // Shown once that computer said it runs as a background service: only then can it restart itself.
  const restart = btn('secondary small hidden', { icon: 'power', label: 'Restart the dashboard', onclick: () => restartDashboard() });
  let computerName = null; // the name that computer gives itself (its health answer): a Fix's confirmation sends it
  // The first screen (an answer with a plan): one card with Fix and Update, then three folds. The bar with Refresh and
  // Restart is for an older Hoprig's rows only; the card's own Refresh and Restart are in "All checks".
  let folded = false;
  const bar = h('div.savebar.start', refresh, restart);
  const gwSlot = h('div'); // the gateways of an older Hoprig's rows; with the card they are in their fold
  const refresh2 = btn('secondary small', { icon: 'refresh', label: 'Refresh', onclick: () => load() });
  const restart2 = btn('secondary small', { icon: 'power', label: 'Restart the dashboard', onclick: () => restartDashboard() });
  let shown = null; // the card's facts as drawn last (healthTop)
  const fixBtn = btn('primary hidden', { icon: 'check', label: 'Fix', onclick: () => shown && fixAll(shown) });
  const updBtn = btn('secondary hidden', { icon: 'download', label: 'Update', onclick: () => updateAll() });
  const waitBtn = btn('secondary small hidden', { label: 'Do not wait', onclick: () => doNotWait() });
  const updLine = h('p.hint.hidden', { role: 'status' });
  const cardMsg = h('div', { role: 'status' });
  const upd = { view: null, gen: 0 };
  let signedIn = []; // the loopback names the owner is signed in under here (GET /api/gatewayhost)
  let gwFold = null; // the Gateways fold under the card: shown only when that computer uses a gateway of its own

  // Health's "Open a terminal with this line": only the check's id goes; that computer types its own line, no Enter.
  async function lineTerminal(c) {
    try {
      const r = await api('/api/health/line', { id: c.id, confirm: computerName });
      location.hash = link(`#/s/${encodeURIComponent(r.session)}`);
      toast(ENTER_HINT, { ms: 8000 });
    } catch (e) {
      fill(msg, errorBox(e));
    }
  }

  // "Restart the dashboard": the sheet says what happens to the sessions there first (POST /api/health/restart).
  async function restartDashboard() {
    let st = null;
    try {
      st = await api('/api/automation');
    } catch {
      /* said in general words below */
    }
    const where = ctx.label();
    if (!(await confirmSheet({ title: `Restart the dashboard of ${where}?`, text: restartWords(st, where), ok: 'Restart the dashboard' }))) return;
    try {
      const r = await api('/api/health/restart', { confirm: computerName });
      if (!(r && r.restarting)) return fill(restartMsg, errorBox((r && r.why) || 'The dashboard could not restart itself.'));
      fill(restartMsg, okBox(`The dashboard of ${where} is restarting. This page reads it again once it answers.`));
      if (await answersAgain()) {
        await load();
        fill(restartMsg, okBox(`${where} is back.`));
      }
    } catch (e) {
      fill(restartMsg, errorBox(e.status === 404 ? `The ${APP_NAME} on ${where} is too old to restart from here. Update it there.` : e));
    }
  }

  // After a restart: asked quietly every few seconds, for up to 5 minutes, until that computer answers again. Its
  // dashboard stops a moment after its answer, so the first question waits for that.
  async function answersAgain() {
    for (let i = 0; i < 100; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      try {
        const r = name ? await api(`~/api/machines/${name}/health`) : { reached: !!(await api('~/api/health')) };
        if (r && r.reached) return true;
      } catch {
        /* not up yet */
      }
    }
    return false;
  }

  // What a check that is not fine offers: a press where the page does it, else its line (and for a line that needs
  // administrator rights, why, and a terminal with the line typed in it where that computer can open one).
  function fixOf(c, line) {
    if (c.where) return h('a.btn.small.secondary', { href: link(PLACES[c.where] || '#/computer/setup') }, `Set it under ${c.where}`);
    if (c.fixId) return btn('small primary', { label: 'Fix', onclick: () => fix(c) });
    const signIn = c.action === 'claude-login' ? claudeLoginButton(() => load()) : null;
    if (signIn) return signIn;
    if (!c.fix) return null;
    const t = typedFix(c);
    if (t.sentence) return h('div.cp-fixline', h('span.hint', t.sentence));
    if (!c.admin) return h('div.cp-fixline', h('span.hint', `Type this in a terminal on ${ctx.label()}:`), cmdLine(t.command));
    return h('div.cp-fixline',
      h('span.hint', `${ADMIN_WHY} ${line ? 'Open a terminal with this line, then press Enter there:' : `Open a terminal on ${ctx.label()} and type this line:`}`),
      cmdLine(c.fix),
      line ? h('div', btn('small secondary', { icon: 'terminal', label: 'Open a terminal with this line', onclick: () => lineTerminal(c) })) : null);
  }

  async function fix(c) {
    // Always asked first, with what it runs there (its kit's plan, as that computer read it).
    if (!(await confirmSheet({ title: `Fix "${c.label}" on ${ctx.label()}?`, text: fixText(c, ctx.label()), ok: `Run it on ${ctx.label()}` }))) return;
    if ((await setupFix(c, msg)) !== null) load();
  }

  // Setup's Fix for one line, once it was said yes to: its job, then its last line in `out`. → whether it ended well,
  // null when it did not start (a password not given, a terminal not wanted).
  async function setupFix(c, out) {
    if (!(await startSetup('/api/pcsetup/fix', { id: c.fixId, confirm: computerName }))) return null;
    fill(out, busy(`The fix runs on ${ctx.label()}…`));
    // When the job ends: its last line here, and Health read again, so the line shows what is true now.
    let j = null;
    for (let i = 0; i < 900; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      j = await api('/api/pcsetup/job').catch(() => null);
      if (!j || !j.running) break;
    }
    const last = j && j.lines && j.lines.length ? j.lines[j.lines.length - 1] : null;
    const ok = !!(j && j.result && j.result.ok);
    fill(out, ok ? okBox(`The fix ended on ${ctx.label()}.${last ? ` ${last}` : ''}`) : errorBox(`The fix did not end well on ${ctx.label()}.${last ? ` ${last}` : ''} Its lines are under Setup.`));
    return ok;
  }

  function checks(all, line = false) {
    // The service is shown once, at the top ("Runs as a service"), not again as a check.
    const list = all.filter((c) => c.id !== 'service');
    const bad = list.filter((c) => c.status === 'fail' || c.status === 'warn');
    const fine = list.length - bad.length;
    return [
      groupHead('Checks', list.length),
      bad.length ? null : okBox(`All ${list.length} checks are fine.`),
      // A check's reason wraps: cut to one line it hid what to do (the root line at desktop width).
      h('div.rows.check-rows', bad.map((c) => row(MARK[c.status], c.label, c.detail, fixOf(c, line)))),
      bad.length && fine ? h('p.hint', `${fine} other check${fine === 1 ? ' is' : 's are'} fine.`) : null,
    ];
  }

  async function load() {
    refresh.disabled = true;
    fill(top, busy('Asking for its health…'));
    let r;
    try {
      r = name ? await api(`~/api/machines/${name}/health`) : { reached: true, seenAt: Date.now(), health: await api('~/api/health') };
    } catch (e) {
      r = { reached: false, error: e.message, seenAt: null };
    }
    refresh.disabled = false;
    if (!r.reached) {
      // The hub's label for it, also while it is off; then the hub's reason, which says what to do for a computer that is
      // too old, no longer allows this one or has another host key. "On and online" is the advice only when it is off.
      const w = unreachedWords(r, r.label || ctx.label());
      // Its Refresh is wanted now ("press Refresh"): the bar comes back if the card had hidden it.
      if (folded) {
        bar.classList.toggle('hidden', false);
        folded = false;
      }
      fill(top, errorBox(w.head), r.error ? h('p.hint', r.error) : null, h('p.hint', w.hint), w.way ? h('div.savebar.start', w.way) : null);
      fill(gwBox);
      return null;
    }
    const hl = r.health;
    computerName = hl.computer || null;
    const t = healthTop(hl);
    folded = !!t;
    // An older Hoprig there (no `repair` in its answer): its rows as they always were.
    if (!t) {
      bar.classList.toggle('hidden', false);
      add(gwSlot, gwBox);
      restart.classList.toggle('hidden', !(hl.service && hl.service.status === 'ok'));
      const v = hl.versions;
      fill(top,
        h('p.hint', `As it said ${ago(r.seenAt)}.`),
        h('div.rows',
          row('cpu', 'Versions', [`${APP_NAME} ${v.hoprig || '?'}`, v.claude ? `Claude Code ${v.claude}` : 'Claude Code not installed', v.opencode ? `OpenCode ${v.opencode}` : null].filter(Boolean).join(' · ')),
          row(hl.service && hl.service.status === 'ok' ? 'check' : 'alert', 'Runs as a service', hl.service ? hl.service.detail : 'unknown'),
          hl.listens ? row('lock', 'Listens on', `${hl.listens.host}:${hl.listens.port}${hl.listens.host === '127.0.0.1' ? ' (this computer only)' : ''}`) : null,
          ...figures(hl).map(([k, val]) => row('monitor', k, val))),
        ...checks(hl.checks, hl.line === true));
      gateways();
      return hl;
    }
    bar.classList.toggle('hidden', true);
    fill(top, card(hl, t, r.seenAt), ...folds(hl, t));
    gateways();
    updatesPart();
    return hl;
  }

  // ---------- the card: status, at most three problem rows, Fix and Update ----------

  function card(hl, t, seenAt) {
    const v = hl.versions || {};
    const versions = [`${APP_NAME} ${v.hoprig || '?'}`, v.claude ? `Claude Code ${v.claude}` : null, v.opencode ? `OpenCode ${v.opencode}` : null].filter(Boolean).join(' · ');
    shown = t;
    fixBtn.classList.toggle('hidden', !t.fix);
    return panel({ icon: t.rows.length ? 'alert' : 'check', title: t.status, desc: `${versions} · as it said ${ago(seenAt)}` },
      // A row is its name and the class of its fix; what it says in full is in its sheet (a path can take 4 lines at 390 px).
      t.rows.length ? h('div.rows', t.rows.map(({ c, cls }) => listRow({ onclick: () => rowSheet(c, cls, hl.line === true), icon: MARK[c.status] || 'info', title: c.label, sub: CLASS_WORD[cls] }))) : null,
      t.more ? h('p.hint', `${t.more} more under All checks.`) : null,
      updLine,
      h('div.savebar.start', fixBtn, updBtn, waitBtn),
      cardMsg);
  }

  /** The three folds under the card: every check, the gateways, and the computer's figures. */
  function folds(hl, t) {
    const list = hl.checks || [];
    const bad = list.filter((c) => c.status === 'fail' || c.status === 'warn');
    const fine = list.filter((c) => !(c.status === 'fail' || c.status === 'warn'));
    const svcOk = hl.service && hl.service.status === 'ok';
    const all = fold('health-all', `All checks (${list.length})`,
      h('div.rows.check-rows', [...bad.map((c) => row(MARK[c.status], c.label, c.detail, fixOf(c, hl.line === true))), ...fine.map((c) => row(MARK[c.status], c.label, c.detail))]),
      h('div.savebar.start', refresh2, svcOk ? restart2 : null),
      restartMsg);
    // As the owner left it. A gateway's problem is a row of the card already; opened by itself, its fold put the
    // gateway's seven buttons on the first screen (seen at 1280 px).
    const gw = fold('health-gateways', 'Gateways', gwBox);
    gw.classList.add('hidden'); // until its list says a gateway is used there (gateways())
    gwFold = gw;
    const figs = fold('health-load', 'Load, memory and disks', h('div.rows',
      hl.listens ? row('lock', 'Listens on', `${hl.listens.host}:${hl.listens.port}${hl.listens.host === '127.0.0.1' ? ' (this computer only)' : ''}`) : null,
      ...figures(hl).map(([k, val]) => row('monitor', k, val))));
    return [all, gw, figs];
  }

  // A problem row opens its sheet: what it is, its class, and for what only he can do, his step.
  function rowSheet(c, cls, line) {
    const where = ctx.label();
    const step = cls === 'owner' ? fixOf(c, line) : null;
    openSheet({ title: `${c.label} on ${where}` }, (close) => [
      h('p.sheet-text', c.detail),
      h('p.hint', cls === 'self' ? 'Fix does this by itself.' : cls === 'ask' ? 'Fix asks you once for this, together with the others.' : 'Only you can do this.'),
      // A line Setup installs: the other tab with the same line and the same word.
      c.fixId ? h('a.btn.small.secondary', { href: link('#/computer/setup'), onclick: () => close() }, 'See it under Setup') : null,
      step,
      h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close() }, 'Close')),
    ]);
  }

  const fixIds = (list) => [...new Set(list.map((c) => c.repair && c.repair.id).filter(Boolean))];

  // Fix: the *by itself* fixes after one question that names the computer, then one sheet for the *asks once* ones.
  async function fixAll(t) {
    const where = ctx.label();
    fill(cardMsg);
    if (t.self.length) {
      const n = fixIds(t.self).length;
      if (!(await confirmSheet({ title: `Fix on ${where}?`, text: `Hoprig fixes ${n === 1 ? 'this' : `these ${n}`} by itself on ${where}: ${t.self.map((c) => c.label).join(', ')}. A fix that restarts something running waits until no work uses it; one for something that is stopped or broken already is done at once.`, ok: `Fix on ${where}` }))) return;
      const r = await sendFix(fixIds(t.self));
      if (!r) return;
      t = await afterFix(r);
      if (!t) return;
    }
    if (!t.ask.length) return;
    const ids = fixIds(t.ask);
    const yes = await openSheet({ title: `Fix on ${where}?`, subtitle: 'These need your yes. Nothing else is changed.' }, (close) => [
      // Whole: which file it names. A line Setup's Fix installs says what it runs there, as its own Fix does.
      h('div.rows.check-rows', t.ask.map((c) => row(MARK[c.status] || 'alert', c.label, c.fixId ? `${c.detail}. ${fixText(c, where)}` : c.detail))),
      h('div.sheet-actions',
        h('button.btn.secondary', { type: 'button', autofocus: true, onclick: () => close(false) }, 'Not now'),
        h('button.btn.primary', { type: 'button', onclick: () => close(true) }, ids.length === 1 ? 'Fix it' : `Fix these ${ids.length}`)),
    ]);
    if (yes !== true) return;
    const own = t.ask.filter((c) => !c.fixId);
    if (own.length) {
      const r = await sendFix(fixIds(own));
      if (!r || !(await afterFix(r))) return;
    }
    // What Setup's Fix installs (machines/health.mjs SETUP_FIX): one job after the other, each as Setup runs it.
    const kits = t.ask.filter((c) => c.fixId);
    let done = false;
    for (const c of kits) {
      const ok = await setupFix(c, cardMsg);
      if (ok === null) break;
      done = true;
      if (!ok) break;
    }
    if (done) await load(); // the card shows what is true now; its line under it stays
  }

  async function sendFix(ids) {
    const where = ctx.label();
    fill(cardMsg, busy(`Fixing on ${where}…`));
    try {
      return await api('/api/doctor/fix', { ids, confirm: computerName });
    } catch (e) {
      // It did not answer: a fix restarted its dashboard before the answer came. Read again once it answers.
      if (e.status === 0) {
        fill(cardMsg, busy(`The dashboard of ${where} restarts. This page reads it again once it answers.`));
        if (await answersAgain()) {
          await load();
          fill(cardMsg, okBox(`${where} is back. The card shows what is true now.`));
        }
        return null;
      }
      fill(cardMsg, errorBox(e.status === 404 ? `The ${APP_NAME} on ${where} is too old to fix from here. Update it there.` : e));
      return null;
    }
  }

  /** What the fixes did, then Health read again (after the restart one of them asked for). → the new card's facts */
  async function afterFix(r) {
    const where = ctx.label();
    const lines = (r.results || []).map(fixResultLine).join(' ');
    const bad = (r.results || []).some((x) => !x.ok && !x.skipped);
    const said = () => (bad ? errorBox(lines) : okBox(lines));
    if (r.restarting) {
      fill(cardMsg, said(), busy(`The dashboard of ${where} restarts to finish. This page reads it again once it answers.`));
      if (!(await answersAgain())) return null;
    }
    const hl = await load();
    fill(cardMsg, said());
    return hl ? healthTop(hl) : null;
  }

  // ---------- Update: that computer's own update plan (Settings → Version and updates) ----------

  async function updatesPart() {
    let v;
    try {
      v = await api('/api/updates');
    } catch {
      return; // its updates cannot be read now: no Update is offered, nothing is said that is not known
    }
    upd.view = v;
    if (v.running) return follow();
    const line = updateLine(v);
    fill(updLine, line || '');
    updLine.classList.toggle('hidden', !line);
    updBtn.classList.toggle('hidden', !line);
  }

  async function updateAll() {
    const where = ctx.label();
    const list = pendingOf(upd.view);
    if (!list.length) return;
    const restarts = list.some((i) => i.id === 'hoprig');
    const text = `${list.map((i) => `${i.title} ${i.installed} → ${newestOf(i)}`).join(' · ')}. Each one waits for a quiet moment${restarts ? `, and the dashboard of ${where} restarts once` : ''}.`;
    if (!(await confirmSheet({ title: `Update ${where}?`, text, ok: `Update ${where}` }))) return;
    try {
      const r = await api('/api/updates/run', { id: 'all' });
      if (!r.started) return fill(cardMsg, errorBox(r.skipped && r.skipped.length ? `Nothing could start now: ${r.skipped.map((x) => x.why).join('; ')}.` : 'Nothing to update now.'));
      follow();
    } catch (e) {
      fill(cardMsg, errorBox(e));
    }
  }

  // "Do not wait": what it would cut first, in one question that names the computer, then it goes.
  async function doNotWait() {
    const where = ctx.label();
    let p;
    try {
      p = await api('/api/doctor/update-now', { confirm: computerName });
    } catch (e) {
      return fill(cardMsg, errorBox(e));
    }
    const text = [p.waiting ? `Now: ${p.waiting}.` : null, p.cuts || 'Nothing that works now is cut.'].filter(Boolean).join(' ');
    if (!(await confirmSheet({ title: `Update ${where} without waiting?`, text, ok: 'Update now' }))) return;
    upd.gen++; // the follow that waits ends; the update starts again and is followed from its start
    try {
      await api('/api/doctor/update-now', { confirm: computerName, go: true });
    } catch (e) {
      fill(cardMsg, errorBox(e));
    }
    follow();
  }

  /** Follow the update that runs there, one look every 2 s, until it ends; then the card is read again. */
  async function follow() {
    const where = ctx.label();
    const gen = ++upd.gen;
    updBtn.classList.toggle('hidden', true);
    updLine.classList.toggle('hidden', false);
    let j = null;
    for (;;) {
      try {
        j = await api('/api/updates/log?from=0');
      } catch {
        // Hoprig's own step restarts its dashboard: read again once it answers.
        fill(updLine, `The dashboard of ${where} restarts to switch to the new version…`);
        waitBtn.classList.toggle('hidden', true);
        if (await answersAgain()) load();
        return;
      }
      if (gen !== upd.gen) return;
      if (!j.running) break;
      const last = [...(j.lines || [])].reverse().find((l) => l && !/^---/.test(l)) || 'Updating…';
      fill(updLine, j.waiting ? `Waiting for a quiet moment: ${j.waiting}.` : last.slice(0, 200));
      waitBtn.classList.toggle('hidden', !j.waiting);
      await new Promise((res) => setTimeout(res, 2000));
      if (gen !== upd.gen) return;
    }
    waitBtn.classList.toggle('hidden', true);
    const res = Object.entries((j && j.results) || {}).filter(([, x]) => x && !x.skipped);
    const title = (id) => (upd.view && upd.view.items || []).find((i) => i.id === id)?.title || id;
    const bad = res.filter(([, x]) => !x.ok);
    if (res.length) fill(cardMsg, bad.length ? errorBox(bad.map(([id, x]) => `${title(id)} did not update: ${x.error || 'see Settings → Version and updates'}.${x.rolledBack ? ' The version before is back.' : ''}`).join(' ')) : okBox(`Updated: ${res.map(([id, x]) => `${title(id)} ${x.version || ''}`.trim()).join(', ')}.`));
    load();
  }

  async function gateways() {
    const head = (n) => (folded ? null : groupHead('Gateways', n));
    const showFold = (on) => folded && gwFold && gwFold.classList.toggle('hidden', !on);
    fill(gwBox, head(), busy('Looking at its gateways…'));
    let d;
    try {
      d = await api('/api/gatewayhost');
      signedIn = Array.isArray(d.signedIn) ? d.signedIn : [];
    } catch (e) {
      showFold(true);
      return fill(gwBox, head(), errorBox(e.status === 404 ? `The ${APP_NAME} on ${ctx.label()} is too old to show its gateways here. Update it there.` : e.message));
    }
    // Only the gateways that computer uses (its `used`, src/setup/uses.mjs): one it does not use has no row, no
    // Install and no fold. An older Hoprig there names none: all of its gateways, as before.
    d = { ...d, gateways: (Array.isArray(d.gateways) ? d.gateways : []).filter((g) => g.used !== false) };
    showFold(d.gateways.length > 0);
    if (!d.gateways.length) return fill(gwBox);
    // `ask: false`: it goes at once (Start, as on the gateway's own page: web/gatewayacts.js startIt); the computer's
    // name is still sent as confirm.
    // `el`: the pressed button; it is busy until the answer, and the answer shows right under its gateway's row.
    const press = async (title, text, path, body, done, { ask = true, el = null } = {}) => {
      if (ask && !(await confirmSheet({ title, text, ok: title.replace(/\?$/, '') }))) return;
      const out = placeBeside(el, msg);
      if (el) el.disabled = true;
      fill(out, busy('Working on it…'));
      try {
        const r = await api(path, { ...body, confirm: d.computer });
        fill(out, done(r), firstBox(r.first));
      } catch (e) {
        if (el) el.disabled = false;
        return fill(out, errorBox(e), firstBox(e.data && e.data.first));
      }
      // The answer stays under its gateway's row when the list is drawn again.
      const id = out === msg ? null : el.closest('.cp-gwrow')?.dataset.gw;
      await gateways();
      const row = id ? [...gwBox.querySelectorAll('.cp-gwrow')].find((x) => x.dataset.gw === id) : null;
      if (row) row.after(out);
    };
    const lingerBox = d.linger === 'off' ? h('p.banner.warn', icon('alert', { size: 18 }), h('span', `Services of ${d.computer} start only after you log in there, not after a restart.`),
      btn('small secondary', { label: 'Let them start after a restart', onclick: async () => {
        if (!(await confirmSheet({ title: `Let services of ${d.computer} start after a restart?`, text: `This needs administrator rights there. It runs: ${d.lingerCommand}`, ok: `Run it on ${d.computer}` }))) return;
        try {
          const r = await api('/api/gatewayhost/linger', { confirm: d.computer });
          if (r.ok) fill(msg, okBox(`Services of ${d.computer} now start after a restart.`));
          else fill(msg, errorBox(`sudo on ${d.computer} asks for a password, which this page never takes. Type this once in a terminal on ${d.computer}:`), cmdLine(r.command));
        } catch (e) {
          return fill(msg, errorBox(e));
        }
        gateways();
      } })) : null;
    // An Install, Update or Remove of a gateway that runs (pressed before a reload) or ended a moment ago, under its row.
    const jobs = await Promise.all(d.gateways.map((g) => (g.manage ? api(`/api/addons/${g.id}/job?from=0`).catch(() => null) : null)));
    fill(gwBox, head(d.gateways.length), lingerBox,
      h('div.rows', d.gateways.map((g, i) => [gatewayRow(g, d, press, msg), jobPart(g, jobs[i], gateways)])),
      msg);
  }

  function gatewayRow(g, d, press, msg) {
    const svc = g.service;
    const state = [g.running ? 'Running' : g.installed ? 'Not running' : 'Not installed', g.port ? `port ${g.port}` : null, svc.made ? `runs as a service${svc.active === false ? ' (stopped)' : ''}` : null].filter(Boolean).join(' · ');
    const acts = h(g.manage ? 'div.cp-gwacts.many' : 'div.cp-gwacts');
    // Which copy runs, and what is wrong with it, in plain words (the add-on's own status: copy, note, problem).
    // Start goes at once, so what happens to what it prints is said on the card before it is pressed.
    const logLine = g.installed && !g.running ? (g.marksFirst ? 'What it prints first is shown here once, and its first password is kept out of its log.' : `What it prints goes to its log on ${d.computer} as it prints it, in a file only your user there can read.`) : null;
    const copyLine = g.copy === 'own' ? `Its copy is in ${APP_NAME}'s own folder.` : g.copy === 'global' ? `It runs from the copy installed with npm on ${d.computer}. It stays in use until you press Install or Update here, which put a copy in ${APP_NAME}'s own folder and use that one instead; the copy installed with npm is left as it was.` : null;
    // Install, Update and Remove are the add-on's own jobs (/api/addons/<id>/<action>, web/gatewayacts.js): the pressed
    // button is busy, the steps show right under this row, and the end is one sentence.
    const addonJob = (action, title, text, ok, el) => gatewayJob({ g, computer: d.computer, out: msg, reload: gateways }, action, title, text, ok, el);
    if (!g.installed && !g.defined) {
      add(acts, btn('small primary', { icon: 'download', label: 'Install', onclick: (e) => addonJob('install', `Install ${g.title} on ${d.computer}?`, `${g.title} is installed with npm there. Its steps show here, under its row.`, `Install on ${d.computer}`, e.currentTarget) }));
    }
    if (g.installed) {
      add(acts, g.running
        ? btn('small secondary', { icon: 'stop', label: 'Stop', onclick: (e) => press(`Stop ${g.title} on ${d.computer}?`, svc.made ? 'It is stopped now; its service starts it again after a restart.' : 'Sessions that use it stop working until it runs again.', `/api/gatewayhost/${g.id}/stop`, {}, (r) => okBox(said(r, `${g.title} stopped.`)), { el: e.currentTarget }) })
        : btn('small primary', { icon: 'play', label: 'Start', onclick: (e) => press(`Start ${g.title} on ${d.computer}`, null, `/api/gatewayhost/${g.id}/start`, {}, (r) => okBox(said(r, `${g.title} runs.`)), { ask: false, el: e.currentTarget }) }));
      if (svc.kind === 'systemd' || svc.kind === 'launchd') add(acts, btn('small secondary', { icon: 'restore', label: svc.made ? 'Remove the service' : 'Run as a service', onclick: () => service(g, d, msg) }));
      if (g.running) add(acts, btn('small ghost', { icon: 'external', label: 'Open its page', onclick: () => openPage(g, msg) }));
      if (g.firstWaiting) add(acts, btn('small secondary', { icon: 'key', label: 'Show what it printed first', onclick: () => press(`Show what ${g.title} printed first on ${d.computer}?`, 'It is shown this once, then Hoprig forgets it.', `/api/gatewayhost/${g.id}/first`, {}, () => null) }));
      if (g.manage && g.copy === 'global') add(acts, btn('small secondary', { icon: 'download', label: 'Install here', onclick: (e) => addonJob('install', `Install ${g.title} in ${APP_NAME}'s own folder on ${d.computer}?`, `${g.title} is installed with npm in ${APP_NAME}'s own folder there. The copy that is installed on ${d.computer} now keeps running until you restart ${g.title}. Its steps show here, under its row.`, `Install on ${d.computer}`, e.currentTarget) }));
      if (g.manage) manageActs(g, d, msg, acts, press, addonJob);
    }
    // Which version runs and which this Hoprig sets up (web/gatewayacts.js versionWords), in its own line of the row.
    const words = g.installed ? versionWords(g) : null;
    const version = words ? h('span.row-sub.gw-version-line', words.text) : null;
    return h('div.row.static.cp-gwrow', { dataset: { gw: g.id } }, h('span.row-icon', icon('swap')), h('span.row-main', h('span.row-title', g.title), h('span.row-sub', state), version, g.installed && copyLine ? h('span.row-sub', copyLine) : null, g.note ? h('span.row-sub', g.note) : null, g.restart ? h('span.row-sub', g.restart) : null, g.problem ? h('span.row-sub', g.problem) : null, svc.sentence && g.installed ? h('span.row-sub', svc.sentence) : null, g.listens && g.installed ? h('span.row-sub', g.listens) : null, logLine ? h('span.row-sub', logLine) : null), acts);
  }

  /** Restart, Log, Update, Remove and the first password of the gateway Hoprig manages itself (gatewayhost.mjs). */
  function manageActs(g, d, msg, acts, press, addonJob) {
    add(acts, btn('small secondary', { icon: 'refresh', label: 'Restart', onclick: (e) => press(`Restart ${g.title} on ${d.computer}?`, 'It is stopped and started again, for a setting you changed in its own page. Sessions that use it wait a moment.', `/api/gatewayhost/${g.id}/restart`, {}, (r) => okBox(said(r, `${g.title} restarted.`)), { el: e.currentTarget }) }));
    add(acts, btn('small secondary', { icon: 'text', label: 'Log', onclick: () => showLog(g, msg) }));
    // Update stops a gateway that runs: its question says which sessions lose their step, as Restart's does. The providers
    // that go through it are read here for this computer only; for another one the page cannot see its sessions, and says so.
    const viaOf = async () => (name ? null : ((await api('~/api/accounts').catch(() => null))?.accounts || null)?.filter((a) => a.viaGateway && a.viaGateway.id === g.id).map((a) => a.name) ?? null);
    add(acts, btn('small secondary', { icon: 'download', label: 'Update', onclick: async (e) => {
      const el = e.currentTarget;
      addonJob('update', `Update ${g.title} on ${d.computer}?`, await updateQuestion({ g, computer: d.computer, via: await viaOf() }), `Update on ${d.computer}`, el);
    } }));
    add(acts, btn('small secondary', { icon: 'key', label: 'Password', onclick: () => passwordSheet(g, d, msg) }));
    // Remove is the add-on's own job (/api/addons/<id>/remove), like Install and Update: its lines, with what was kept, show as they come.
    add(acts, btn('small ghost', { icon: 'trash', label: 'Remove', onclick: (e) => addonJob('remove', `Remove ${g.title} from ${d.computer}?`, `It is stopped and its copy in ${APP_NAME}'s own folder is taken away. Its data (your providers and keys) and the provider ${g.title} made are kept, so a later Set up finds them.`, `Remove from ${d.computer}`, e.currentTarget) }));
  }

  async function showLog(g, msg) {
    fill(msg, busy('Reading the log…'));
    try {
      const r = await api(`/api/gatewayhost/${g.id}/log`);
      fill(msg,
        r.lines.length ? h('pre.output', r.lines.join('\n')) : h('p.hint', 'The log is empty: nothing has been written yet.'),
        r.left ? h('p.hint', `${r.left} ${r.left === 1 ? 'line was' : 'lines were'} left out because they may hold a password or a key.`) : null);
    } catch (e) {
      fill(msg, errorBox(e));
    }
  }

  async function passwordSheet(g, d, msg) {
    let where;
    try {
      where = await api(`/api/gatewayhost/${g.id}/password`);
    } catch (e) {
      return fill(msg, errorBox(e));
    }
    const say = where.exists
      ? `${g.title}'s first password is in the file ${where.file} on ${d.computer}. Open that file there to read it. Until its next release its own page still asks for it.`
      : `${g.title}'s first password file (${where.file}) is not there any more: you have set your own, or it was removed.`;
    const pw = await promptSheet({ title: `Set a new password for ${g.title}?`, text: `${say} Type a new password (at least 12 characters) to replace it; every browser signed in to ${g.title} is signed out. Hoprig does not keep it.`, ok: 'Set a new password', type: 'password', check: (v) => (v.length >= 12 && v.length <= 200 ? '' : 'At least 12 characters') });
    if (!pw) return;
    try {
      const r = await api(`/api/gatewayhost/${g.id}/password`, { password: pw, confirm: d.computer });
      fill(msg, okBox(r.line));
    } catch (e) {
      fill(msg, errorBox(e));
    }
  }

  async function service(g, d, msg) {
    const on = !g.service.made;
    let plan;
    try {
      plan = await api(`/api/gatewayhost/${g.id}/service`);
    } catch (e) {
      return fill(msg, errorBox(e));
    }
    const yes = await openSheet({ title: on ? `Run ${g.title} as a service on ${d.computer}?` : `Remove ${g.title}'s service on ${d.computer}?`, wide: true }, (close) => [
      h('p.sheet-text', on ? `${g.running ? `${g.title} is stopped now and started again as a service. ` : ''}It then starts by itself after a restart of ${d.computer}. This file is written there:` : 'It is stopped and this file is removed:'),
      h('code.cp-unitpath', plan.file),
      on ? h('pre.output.cp-unit', plan.text) : null,
      h('p.sheet-text', on ? 'Then these run there:' : 'Then:'),
      h('pre.output.cp-unit', (on ? plan.commands : [`stop and disable it, remove ${plan.file}`]).join('\n')),
      h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(false) }, 'Cancel'), h('button.btn.primary', { type: 'button', onclick: () => close(true) }, on ? `Make it on ${d.computer}` : `Remove it on ${d.computer}`)),
    ]);
    if (yes !== true) return;
    fill(msg, busy('Working on it…'));
    try {
      const r = await api(`/api/gatewayhost/${g.id}/service`, { on, confirm: d.computer });
      fill(msg, okBox(on ? `${g.title} runs as a service on ${d.computer}.` : `${g.title}'s service is removed.`), h('pre.output', r.lines.join('\n')));
    } catch (e) {
      fill(msg, errorBox(e));
    }
    gateways();
  }

  async function openPage(g, msg) {
    // Its page is never shown under this dashboard's address: a plain link of its own origin, or a forward.
    if (!name) {
      const host = plainHost(location.hostname, signedIn);
      if (local() && !host) return fill(msg, h('p.banner.info', icon('info', { size: 18 }), h('span', `You are signed in to this dashboard under both localhost and 127.0.0.1, so a link to ${g.title} would hand it your sign-in. Sign out under one of them (`, h('a', { href: link('#/settings/security?show=this-device') }, 'This device'), '), then press Open its page again.')));
      const href = `http://${host}:${g.port}/`;
      if (local()) return fill(msg, h('p.banner.info', icon('external', { size: 18 }), h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, `Open ${g.title}'s page (${href})`)));
      return fill(msg, h('p.banner.info', icon('info', { size: 18 }), h('span', `${g.title}'s page is on this computer's own address only. Open it in a browser on this computer: http://127.0.0.1:${g.port}/`)));
    }
    let st;
    try {
      st = await api(`~/api/machines/${name}/forward`);
    } catch (e) {
      return fill(msg, errorBox(e));
    }
    if (st.via === 'other') return fill(msg, h('p.banner.info', icon('info', { size: 18 }), h('span', noForwardWords(g.title, ctx.label(), g.port))));
    if (!st.here) return fill(msg, h('p.banner.info', icon('info', { size: 18 }), h('span', `${g.title}'s page can be opened only from a browser on the computer this dashboard runs on, or on ${ctx.label()} itself. From this device, open this dashboard on that computer and press Open its page there.`)));
    if (!(await confirmSheet({ title: `Open ${g.title}'s page from ${ctx.label()}?`, text: `A forward on this computer's own address leads to ${g.title} on ${ctx.label()}. It closes when you press Stop, or by itself after 15 minutes with nothing moving.`, ok: 'Open the forward' }))) return;
    try {
      const r = await api(`~/api/machines/${name}/forward`, { gateway: g.id, confirm: name });
      fill(msg, h('p.banner.info', icon('external', { size: 18 }),
        h('a', { href: r.forward.url, target: '_blank', rel: 'noopener noreferrer' }, `Open ${g.title}'s page (${r.forward.url})`),
        btn('small ghost', { icon: 'stop', label: 'Stop', onclick: async () => {
          await api(`~/api/machines/${name}/forward/stop`, {}).catch(() => {});
          fill(msg, okBox('The forward is closed.'));
        } })));
    } catch (e) {
      fill(msg, errorBox(e));
    }
  }

  add(gwSlot, gwBox);
  load();
  return h('div.cp-health', bar, restartMsg, top, gwSlot);
}
