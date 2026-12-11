// What Settings → Version and updates looks after: the gateway Hoprig sets up (when this computer uses it), Hoprig itself, the
// coding tools this version offers and the tunnel helper (cloudflared, for the public link). One item each, all with the
// same shape, so the page, the command line, Tia and the automatic rule treat them alike:
//
//   id, title
//   whenRunning        one sentence under the row: what an update does to what is running now
//   info()             → { installed, latest, method, updateAvailable, canUpdate, why?, note?, used?, notInAll? }
//                        installed null: not installed. latest null: could not be looked up (offline).
//                        canUpdate false: this install is not updated from here; `why` says so in plain words.
//                        used false: this computer does not use it (src/setup/uses.mjs): never in a plan
//   installable        a missing item may be installed from the row (the coding tools)
//   hideUnused         no row at all when it is not used here (the gateway)
//   update({ onLine, plan, restarter })
//                      → { ok, version, output, switch?, from?, to? }: update, or install when it is missing. `switch`:
//                        Hoprig is ready beside the old one and the restart of the dashboard makes the switch
//   blocked(cards)     → null, or the sentence that says why it cannot go now, even when asked (both for "Update now"
//                        and for Automatic)
//   quiet(cards, facts)→ null at its quiet moment, else { why, turns, terminals }: "Update now" waits for it (unless
//                        --now), Automatic tries again later. `autoBlocked(cards)` (optional) adds what only Automatic
//                        waits for
//   elsewhere          (optional) its quiet moment also counts what others do (the gateway: requests from anywhere):
//                        an automatic step that has waited a day asks quiet(cards, { overdue: true }), which then counts
//                        only the work of this computer and of the computers that use it through this dashboard
//                        (./updater.mjs QUIET_WAIT_MAX_MS)
//   target({ plan })   (optional) the version update() goes to in that plan, when it is not the row's `latest`
//   autoOk(info)       may Automatic update this install at all
//
// The rules: a git checkout of Hoprig is never part of "Update all" nor updated by itself, nor pulled with uncommitted
// changes; an npm install of Hoprig is installed beside the running one and switched in during the dashboard's restart
// at a quiet moment (no session or chat turn working, no built-in terminal open; on Windows no session open at all);
// the gateway goes only to the pin of the Hoprig that runs after the update, never past it by itself, when no request runs
// through it and no session that uses it is working; Claude Code is updated in a plan only when Hoprig is its updater
// (its own updater is off): never two installers at once; a coding tool updates by itself only while none of its
// sessions is working (Claude Code: a running session keeps its own copy) or open at all (Codex, OpenCode: npm replaces
// their program files); the tunnel helper never while a public link is on (a Temporary link would come back with a new
// address).
import path from 'node:path';
import { SHIPPED } from '../addons/gateways.mjs';
import { TOOLS, findTool, turnOn } from '../codetools/index.mjs';
import { readyToReplace, toolRuns } from '../codetools/servers.mjs';
import { gitRead } from '../gitread.mjs';
import { forInstalls } from '../secretenv.mjs';
import { capture, compareVersions, showCommand, stream } from '../setup/system.mjs';
import { busy, toolOf } from './cards.mjs';
import { claudeUpdatesItself } from '../setup/claudedoctor.mjs';

export { toolOf };
const plural = (n, one) => `${n} ${one} session${n === 1 ? '' : 's'}`;

// ---------- Hoprig ----------

/**
 * A git checkout's facts without changing anything in it (no fetch: `ls-remote` only reads the server).
 * → { head, upstream, remoteHead, newer: true|false|null, error }
 */
// git never asks for a password here: a server that wants one is "could not reach", not a 20-second wait.
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

export async function gitFacts(root, run = capture) {
  // The checkout's own state through the reader (gitread.mjs); only ls-remote talks to the server.
  const git = (...a) => gitRead(root, a, { run, timeout: 20_000 });
  const head = (await git('rev-parse', 'HEAD')).stdout.trim() || null;
  const up = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
  const upstream = up.ok ? up.stdout.trim() : '';
  if (!upstream || !upstream.includes('/')) return { head, upstream: null, remoteHead: null, newer: null };
  const [remote, ...rest] = upstream.split('/');
  const branch = rest.join('/');
  const ls = await run(['git', '-C', root, 'ls-remote', '--heads', remote, `refs/heads/${branch}`], { timeout: 20_000, env: GIT_ENV });
  const remoteHead = ls.ok ? (/^([0-9a-f]{40,64})\s/m.exec(ls.stdout) || [])[1] || null : null;
  if (!remoteHead) return { head, upstream, remoteHead: null, newer: null, error: 'could not reach the git server' };
  if (remoteHead === head) return { head, upstream, remoteHead, newer: false };
  // Known here and already in HEAD: this checkout is ahead, nothing newer. Unknown or not in HEAD: newer commits.
  const anc = await git('merge-base', '--is-ancestor', remoteHead, 'HEAD');
  return { head, upstream, remoteHead, newer: anc.code !== 0 };
}

const names = (cards) => cards.slice(0, 2).map((c) => [c.profile && c.profile.name, c.cwd ? path.basename(c.cwd) : c.name].filter(Boolean).join(', ')).filter(Boolean).join('; ');
// The forward's count of requests as gatewayQuiet reads it (gatewaypress.mjs flightState), when none is to count.
const NONE_RELAYED = () => ({ inFlight: 0, idleMs: Infinity });

/** The run records of sessions that work now (terminal sessions this dashboard does not hold count too). */
async function workingRuns() {
  const { listRuns } = await import('../runs.mjs');
  return listRuns({ usage: false }).filter((r) => r.status === 'working' || r.status === 'starting');
}

/**
 * Hoprig's quiet moment for its restart: no session or chat turn working, no built-in terminal open (they end with the
 * dashboard; tmux sessions go on), and on Windows no session open at all (every one is a built-in terminal there).
 * facts: { persistent: the backend keeps sessions through a restart, platform }. → null or { why, turns, terminals }.
 */
export async function hoprigQuiet(cards, facts = {}, runs = workingRuns) {
  const working = cards.filter(busy);
  const chats = working.filter((c) => c.kind === 'chat');
  const held = new Set(cards.map((c) => c.runId).filter(Boolean));
  const outside = (await runs()).filter((r) => !held.has(r.runId)).map((r) => ({ name: r.runId, profile: r.profile ? { name: r.profile } : null, cwd: r.cwd }));
  const sessions = [...working.filter((c) => c.kind !== 'chat'), ...outside];
  const terminals = cards.filter((c) => c.kind !== 'chat');
  const win = (facts.platform || process.platform) === 'win32';
  const builtIn = win || facts.persistent === false ? terminals.length : 0;
  const parts = [];
  if (chats.length) parts.push(`${chats.length} chat${chats.length === 1 ? ' is' : 's are'} working (${names(chats)})`);
  if (sessions.length) parts.push(`${sessions.length} session${sessions.length === 1 ? ' is' : 's are'} working (${names(sessions)})`);
  if (builtIn) parts.push(`${builtIn} ${win ? 'session' : 'built-in terminal'}${builtIn === 1 ? ' is' : 's are'} open and would end with the restart`);
  return parts.length ? { why: parts.join('; '), turns: chats.length, terminals: builtIn } : null;
}

export function hoprigItem(deps = {}) {
  const run = deps.run || capture;
  const sel = () => deps.selfupdate || import('../setup/selfupdate.mjs');
  const chk = () => deps.checks || import('../setup/checks.mjs');
  // The newest version and its pins, asked once for both this item and the gateway's (realItems shares it).
  const newest = deps.newest || (async () => (await sel()).newestVersion());
  return {
    id: 'hoprig',
    title: 'Hoprig',
    whenRunning:
      'The new version is installed beside the running one and switched in while the dashboard restarts, when no session or chat is working and no built-in terminal is open. Sessions kept by tmux (a program that keeps terminals running) go on through the restart. If the new version does not start within a minute, the old one is put back.',
    installable: false,
    async info() {
      const [{ installKind }, { appRoot, appVersion }] = await Promise.all([sel(), chk()]);
      const root = deps.root || appRoot();
      const kind = installKind(root);
      const installed = appVersion();
      if (kind === 'git') {
        const g = await gitFacts(root, run);
        // Never part of "Update all": it pulls into the folder the dashboard runs from (a developer's checkout).
        const git = { notInAll: 'a git checkout is updated on its own (Update now on its card)' };
        const short = (h) => (h ? h.slice(0, 7) : '');
        const base = { installed: g.head ? `${installed} (${short(g.head)})` : installed, method: 'git checkout' };
        if (!g.upstream) return { ...base, latest: null, updateAvailable: false, canUpdate: false, why: 'This checkout follows no branch on a server: update it with git yourself.' };
        if (g.newer === null) return { ...base, ...git, latest: null, updateAvailable: false, canUpdate: true, note: g.error || null };
        return { ...base, ...git, latest: g.newer ? `newer commits on ${g.upstream}` : base.installed, updateAvailable: g.newer, canUpdate: true };
      }
      if (kind === 'npm') {
        // From where the install and the update come from (paths.mjs hoprigSource): unknown is null with a note.
        const { version: latest, note, pins } = await newest();
        return { installed, method: 'npm', latest, updateAvailable: !!(latest && installed && compareVersions(latest, installed) > 0), canUpdate: true, note: note || null, ...(pins ? { pins } : {}) };
      }
      return { installed, method: 'copied folder', latest: null, updateAvailable: false, canUpdate: false, why: 'Installed from a copied folder or a tarball: install it again the way you did first.' };
    },
    async update({ onLine = () => {}, restarter = null } = {}) {
      const [su, { appRoot, appVersion }] = await Promise.all([sel(), chk()]);
      const root = deps.root || appRoot();
      const kind = su.installKind(root);
      if (kind === 'npm') {
        // The switch is a restart: a dashboard that is not a service cannot make it, so nothing is installed for it.
        const here = !restarter || restarter.kind === 'here';
        if (!here && !restarter.installed()) {
          const why = 'This dashboard is not running as a background service, so it cannot switch to a new version by itself. Stop it, then run hoprig update in a terminal.';
          onLine(why);
          return { ok: false, version: appVersion(), output: why };
        }
        const from = appVersion();
        const st = await su.stageUpdate({ root, run: deps.stream || stream, onLine, ...(deps.state ? { state: deps.state } : {}), current: from });
        if (!st.ok) {
          onLine(st.output);
          return { ok: false, version: from, output: st.output };
        }
        if (st.same) {
          onLine(`Hoprig ${from} is the newest version: nothing to switch to.`);
          return { ok: true, version: from };
        }
        if (here) {
          // A dashboard of this user that runs (one without the update routes: an older one) must not run while its
          // folder is renamed: its service is stopped for the switch, as the restart helper does.
          const sw = await su.switchHere({ root, to: st.to, onLine, ...(deps.state ? { state: deps.state } : {}), ...(deps.switchDeps || {}) });
          return { ...sw, from, to: st.to };
        }
        return { ok: true, switch: true, version: st.to, from, to: st.to };
      }
      if (kind === 'git') {
        // A pull into a checkout with work in it is the developer's to do, not a button's.
        const st = await gitRead(root, ['status', '--porcelain', '--untracked-files=no'], { run, timeout: 20_000 });
        if (!st.ok || st.stdout.trim()) {
          const why = st.ok ? 'The checkout has changes that are not committed: update it with git yourself.' : 'git could not read the checkout.';
          onLine(why);
          return { ok: false, version: appVersion(), output: why };
        }
      }
      const plan = su.updatePlan(kind, root, process.platform, null);
      if (!plan.length) {
        onLine('This install cannot update itself: install it again the way you did first.');
        return { ok: false, version: appVersion(), output: '' };
      }
      for (const step of plan) {
        onLine(`$ ${showCommand(step.argv)}`);
        const r = await (deps.stream || stream)(step.argv, { cwd: step.cwd, env: forInstalls(process.env), onLine });
        if (!r.ok && step.ifFails) onLine(step.ifFails);
        else if (!r.ok) return { ok: false, version: appVersion(), output: `exit code ${r.code}` };
      }
      onLine('Done. Restart the dashboard to use the new version (hoprig service restart starts the background one again; on Windows type it in PowerShell, not in the dashboard\'s own terminal). Until then it runs the version it started with.');
      return { ok: true, version: appVersion(), output: '', restart: true };
    },
    // An npm install is switched by the dashboard's restart: one that is not a background service cannot make it.
    async blocked(cards, facts = {}) {
      if (facts.service !== false) return null;
      const [{ installKind }, { appRoot }] = await Promise.all([sel(), chk()]);
      return installKind(deps.root || appRoot()) === 'npm' ? 'This dashboard is not running as a background service, so it cannot switch to a new version by itself. Stop it, then run hoprig update in a terminal' : null;
    },
    quiet: (cards, facts) => hoprigQuiet(cards, facts, deps.workingRuns || workingRuns),
    // An npm install updates by itself: the switch happens only with a restart at a quiet moment, and the keeper puts the
    // old folder back when the new one does not start. A git checkout is the developer's own.
    autoOk: (info) => info.method === 'npm',
  };
}

// ---------- the gateway ----------

/**
 * The gateway in Hoprig's own folder (its entry in src/addons/gateways.mjs gives its id and title), only on a computer
 * that uses it (src/setup/uses.mjs: 'here'). Its target is the pin of the Hoprig that runs after the update: the newest
 * Hoprig's `hoprig.pins.<its id>` when Hoprig
 * itself is in the same plan, else this Hoprig's pin. Never past the pin: a newer copy is left as it is. The update
 * itself, its quiet moment, its proof and its way back are the gateway's (src/addons/gatewayupdate.mjs).
 */
export function gatewayItem(deps = {}) {
  const def = deps.def || SHIPPED.find((g) => g.own);
  const { id, title } = def;
  const upd = async () => {
    if (deps.gatewayupdate) return deps.gatewayupdate;
    try {
      return await import('../addons/gatewayupdate.mjs');
    } catch {
      return null; // a Hoprig without the staged gateway update: its add-on page updates it
    }
  };
  const pinNow = async () => deps.pin || (await import('../addons/gateways.mjs')).GATEWAY_PIN;
  const addon = async () => (deps.addon !== undefined ? deps.addon : (await import('../addons/index.mjs')).allAddons().find((a) => a.id === id) || null);
  const uses = deps.uses || usesHere;
  // The pin of the Hoprig after the update: only an npm install of Hoprig with a newer version is updated in a plan.
  async function pinAfter(withHoprig) {
    if (withHoprig && deps.newest) {
      const n = await deps.newest();
      if (n && n.pins && n.pins[id] && (!deps.hoprigNewer || (await deps.hoprigNewer(n)))) return n.pins[id];
    }
    return pinNow();
  }
  // The version a plan takes it to: the newest Hoprig's pin when Hoprig is updated in it, else this one's.
  const targetIn = (plan) => pinAfter(!!(plan && plan.ids && plan.ids.includes('hoprig')));
  // Who works through it here: a session under its provider, or under Auto mode whose order names that provider.
  async function usersWorking(cards) {
    const a = await addon();
    const prof = a && typeof a.profile === 'function' ? a.profile().name : a && a.profile;
    if (!prof) return [];
    const order = deps.autoOrder ? await deps.autoOrder() : (await import('../autoswitch.mjs')).getAutoSwitch().order || [];
    return cards.filter((c) => busy(c) && c.profile && (c.profile.name === prof || (c.profile.name === 'auto' && order.includes(prof))));
  }
  return {
    id,
    title,
    hideUnused: true,
    whenRunning: 'Installed beside the running one and switched in during a stop of a few seconds, when no session here that uses it is working (from its version 1.2.0 also when no request runs through it); requests that come in the stop wait for it. An automatic update that has waited a day for that goes when no session here is working through it and no other computer uses it through this dashboard. It goes to the version the Hoprig after the update is tested with, never past it.',
    installable: false,
    elsewhere: true,
    target: ({ plan = null } = {}) => targetIn(plan),
    async info() {
      if ((await uses())[id] !== 'here') return { installed: null, latest: null, updateAvailable: false, canUpdate: false, used: false };
      const a = await addon();
      const st = a ? await a.status() : null;
      const installed = st && st.installed ? st.version || null : null;
      const latest = await pinAfter(true);
      const newer = !!(installed && latest && compareVersions(latest, installed) > 0);
      const method = "Hoprig's tools folder";
      const note = installed && latest && compareVersions(installed, latest) > 0 ? `${installed} is newer than the version this Hoprig is tested with (${latest}): it is left as it is.` : null;
      if (!(await upd())?.updateGateway) return { installed, latest, method, updateAvailable: newer, canUpdate: false, why: 'Update it on its add-on page (Settings → Add-ons).', used: true, note };
      return { installed, latest, method, updateAvailable: newer, canUpdate: true, used: true, note };
    },
    async update({ onLine = () => {}, plan = null, quiet = null } = {}) {
      const target = await targetIn(plan);
      const a = await addon();
      const st = a ? await a.status() : null;
      const from = st && st.version ? st.version : null;
      if (from && compareVersions(from, target) >= 0) {
        // The row named the pin of the next Hoprig, which is not in this plan: the gateway comes with it.
        const later = plan && !plan.ids.includes('hoprig') ? ' It goes to the next pin together with Hoprig.' : '';
        onLine(`${title} ${from} is already at the pin (${target}) or past it: left as it is.${later}`);
        return { ok: true, version: from, from, to: target, unchanged: true };
      }
      const g = await upd();
      if (!g || !g.updateGateway) {
        const why = `This Hoprig updates ${title} on its add-on page (Settings → Add-ons).`;
        onLine(why);
        return { ok: false, version: from, output: why };
      }
      // quiet: the plan's second look, asked after the install (it can take minutes), before the database copy and the stop.
      const r = await g.updateGateway(id, { target, onLine, ...(quiet ? { quiet } : {}) });
      return { ok: !!r.ok, version: r.version || null, from: r.from || from, to: target, ...(r.rolledBack ? { rolledBack: true } : {}), ...(r.waited ? { waited: r.waited } : {}), output: r.error || '' };
    },
    blocked: () => null,
    // facts.overdue (an automatic step that has waited a day): the gateway's own count of requests is left out, since
    // anyone who reaches it (a page left open, another computer, the internet at a public address) can keep it up for
    // ever; only this computer's sessions that work through it, and the requests of other computers that this
    // dashboard passes on to it (gatewayQuiet counts those in every case), hold the step then. facts.last (the look
    // right before its stop, src/addons/gatewaystage.mjs): only the sessions here, by gatewayQuiet's rule as at every
    // look (a provider whose PRERUN starts it or whose address is its port, Auto with such a provider in its order),
    // with no count of requests: the update's mark holds the new requests of other computers then, and the ones it
    // let end a moment ago are no turn of this computer.
    async quiet(cards, facts = {}) {
      const users = await usersWorking(cards);
      const g = await upd();
      const how = facts.last ? { counts: false, relayed: NONE_RELAYED } : facts.overdue ? { counts: false } : {};
      const q = g && g.gatewayQuiet ? await g.gatewayQuiet(id, how) : { quiet: true };
      const parts = [users.length ? `${users.length} session${users.length === 1 ? ' that uses it is' : 's that use it are'} working (${names(users)})` : null, q && !q.quiet ? q.why || 'a request runs through it' : null].filter(Boolean);
      return parts.length ? { why: parts.join('; '), turns: users.filter((c) => c.kind === 'chat').length, terminals: 0 } : null;
    },
    autoOk: (info) => !!info.installed,
  };
}

// ---------- what this computer uses ----------

let usesSeen = null; // { at, p }

/**
 * What this computer uses (src/setup/uses.mjs through the doctor's look, setup/overview.mjs lookUses: settings,
 * providers, the Auto order, the gateway add-ons and their ports, run records; files only), kept 60 seconds.
 */
export function usesHere({ now = Date.now } = {}) {
  if (usesSeen && now() - usesSeen.at < 60_000) return usesSeen.p;
  const p = import('../setup/overview.mjs').then((m) => m.lookUses()).catch((e) => {
    usesSeen = null; // a look that failed is asked again next time
    throw e;
  });
  usesSeen = { at: now(), p };
  return p;
}
export const forgetUses = () => (usesSeen = null);

// ---------- Claude Code's own updater ----------

// The one rule (the doctor's too): src/setup/claudedoctor.mjs claudeUpdatesItself.
export { claudeUpdatesItself };

// ---------- the coding tools ----------

export function toolItem(id, deps = {}) {
  const tool = deps.tool || findTool(id);
  const keepsCopy = tool.updateItem.whenRunning === 'keeps-copy';
  const mine = (cards) => cards.filter((c) => toolOf(c) === id);
  return {
    id,
    title: tool.name,
    whenRunning: keepsCopy
      ? `Running sessions keep the version they started with and use the new one when they start again. Automatic updates wait until no ${tool.name} session is working.`
      : `Close its sessions first: the update replaces the program's files. Automatic updates wait until no ${tool.name} session is open.`,
    installable: true,
    async info({ fresh = false } = {}) {
      const i = await tool.info({ fresh });
      const method = { hoprig: "Hoprig's tools folder", native: 'official installer', npm: 'npm', unknown: 'something other than the official installer or npm' }[i.method] || i.method || 'unknown';
      const note = !tool.managed ? null
        : !i.installed ? `Not installed. Install gives ${tool.pin}, the version this Hoprig is tested with.`
          : i.latest && compareVersions(i.latest, tool.pin) > 0 ? `This Hoprig is tested with ${tool.pin}: a newer version may behave differently.` : null;
      const u = await (deps.uses || usesHere)();
      const used = id === 'claude' ? u.claude !== false : (u.tools || []).includes(id);
      // Two installers would race: while Claude Code updates itself, Hoprig leaves it to its own updater.
      const own = id === 'claude' && (deps.updatesItself || claudeUpdatesItself)();
      return { installed: i.installed, latest: i.latest, method, updateAvailable: !!i.updateAvailable, canUpdate: true, note, used, ...(own ? { notInAll: 'Claude Code updates itself (its own updater is on)', selfUpdating: true } : {}) };
    },
    async update({ onLine = () => {} } = {}) {
      // Missing: install it (a managed tool at its tested version) and turn it on. Present: update it, once nothing
      // of it runs (its server is stopped here when nobody uses it).
      if (tool.installedVersion()) {
        const why = keepsCopy ? null : await (deps.readyToReplace || readyToReplace)(id);
        if (why) {
          onLine(`${why}. Nothing changed.`);
          return { ok: false, version: tool.installedVersion(), output: why };
        }
        return tool.update({ onLine });
      }
      const r = await tool.install({ onLine });
      if (r.ok) (deps.turnOn || turnOn)(id);
      return { ...r, installed: true };
    },
    blocked(cards) {
      if (keepsCopy) return null;
      // The dashboard's cards, and the sessions started in a terminal it does not hold (`hoprig codex …`): each has
      // a run record. Its server is looked at when the update starts (readyToReplace).
      const n = Math.max(mine(cards).length, (deps.runs || toolRuns)(id).length);
      return n ? `${plural(n, tool.name)} open: close ${n === 1 ? 'it' : 'them'} first` : null;
    },
    autoBlocked(cards) {
      if (!keepsCopy) return null;
      const n = mine(cards).filter(busy).length;
      return n ? `${plural(n, `working ${tool.name}`)}` : null;
    },
    autoOk: (info) => !!info.installed && !info.selfUpdating,
  };
}

// ---------- the tunnel helper ----------

export function tunnelItem(deps = {}) {
  const cf = () => deps.cloudflared || import('../addons/cloudflared.mjs');
  const pl = () => deps.publiclink || import('../addons/publiclink.mjs');
  const run = deps.run || capture;
  async function facts() {
    const [c, p] = await Promise.all([cf(), pl()]);
    const bin = c.findBin();
    let installed = null;
    if (bin) installed = (/(\d{4}\.\d+\.\d+)/.exec((await run([bin, '--version'], { timeout: 10_000 })).stdout || '') || [])[1] || null;
    const own = !!bin && bin.startsWith(c.binDir());
    return { c, p, bin, installed, own, pin: p.CLOUDFLARED_VERSION };
  }
  return {
    id: 'cloudflared',
    title: 'The helper for the public link (cloudflared)',
    whenRunning: 'Turn the public link off first: a Temporary link comes back with a new address. Automatic updates wait until the public link is off.',
    installable: false,
    async info() {
      const f = await facts();
      const used = (await (deps.uses || usesHere)()).link !== false;
      const base = { installed: f.installed, latest: f.pin, method: f.own ? "Hoprig's add-ons folder" : f.bin ? 'the system' : null, used };
      if (!f.bin) return { ...base, updateAvailable: false, canUpdate: false, why: 'Installs itself the first time the public link is turned on.' };
      const newer = !!(f.installed && compareVersions(f.pin, f.installed) > 0);
      if (!f.own) return { ...base, updateAvailable: newer, canUpdate: false, why: 'Installed by the system: update it with its package manager (on a Mac: brew upgrade cloudflared).' };
      return { ...base, updateAvailable: newer, canUpdate: true, note: 'Hoprig ships the version it is tested with; it comes with a Hoprig update.' };
    },
    async update({ onLine = () => {} } = {}) {
      const { p } = await facts();
      const r = await p.update({ onLine });
      const after = await facts();
      return { ok: !!r.ok, version: after.installed, output: r.error || '' };
    },
    blocked() {
      // Read at the moment of asking: the Public link switch (src/addons/linkswitch.mjs).
      const c = deps.linkState ? deps.linkState() : null;
      return c && c.on ? `The public link is on (${c.kind}): turn it off first` : null;
    },
    autoOk: (info) => info.method === "Hoprig's add-ons folder",
    // The link state needs the switch's module; loaded once before blocked() is asked.
    async prepare() {
      if (deps.linkState) return;
      const ls = deps.linkswitch || (await import('../addons/linkswitch.mjs'));
      deps.linkState = () => publicLinkState(ls);
    },
  };
}

/**
 * Is a public link on, for the tunnel helper's rule: { on, kind: 'Temporary'|'Custom' }. The owner's switch
 * (config.json publicLink, either kind) counts while it is on, also while it starts or tries again; after it was
 * turned off, a cloudflared of ours that the switch's record still names counts until it has ended.
 * `ls`: the switch's module (readSwitch, readRecord, ours); `cfg`: for tests.
 */
export function publicLinkState(ls, cfg) {
  const name = (k) => (k === 'custom' ? 'Custom' : 'Temporary');
  const s = ls.readSwitch(cfg);
  if (s.on) return { on: true, kind: name(s.kind) };
  const rec = ls.readRecord() || {};
  return rec.pid && ls.ours(rec.pid) ? { on: true, kind: name(rec.kind) } : { on: false };
}

/**
 * The items, in the order of a plan: the gateway (only where it is used), Hoprig, each offered coding tool
 * (src/codetools/index.mjs), the tunnel helper. The newest Hoprig is asked once for both Hoprig and the gateway's target.
 */
export function realItems(deps = {}) {
  let seen = null;
  const newest = deps.newest || (async () => {
    if (seen && Date.now() - seen.at < 60_000) return seen.p;
    const p = deps.lookup ? deps.lookup() : import('../setup/selfupdate.mjs').then((m) => m.newestVersion());
    seen = { at: Date.now(), p: p.catch(() => ({ version: null })) };
    return seen.p;
  });
  // The Hoprig after the update is the newest one only for an npm install with a newer version (a checkout stays).
  const hoprigNewer = async (n) => {
    const [{ installKind }, { appRoot, appVersion }] = await Promise.all([import('../setup/selfupdate.mjs'), import('../setup/checks.mjs')]);
    return installKind(deps.root || appRoot()) === 'npm' && !!n.version && compareVersions(n.version, appVersion()) > 0;
  };
  const d = { ...deps, newest };
  return [gatewayItem({ hoprigNewer, ...d }), hoprigItem(d), ...TOOLS.map((t) => toolItem(t.id, { ...(deps.uses ? { uses: deps.uses } : {}), ...(deps.runs ? { runs: deps.runs } : {}) })), tunnelItem(d)];
}
