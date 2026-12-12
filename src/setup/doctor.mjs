// `hoprig doctor`: Hoprig, the shipped gateway (only where it is used) and Claude Code on this computer, one line for each, and
// what is wrong with them. In a terminal it also fixes: first what it can by itself, then one question for what needs
// a yes, then the lines only the person can run; then it looks again. Exit code 0 only when nothing needed is broken.
//
// It changes NOTHING without a terminal (a script, a chat's shell) or with --json or --check: then it only looks.
//   --check     only look, also in a terminal
//   --fix       fix without a terminal: the *by itself* class only
//   --yes [ids] also the *asks once* class: all of them; or only the repair ids named, of both classes (a named mend
//               mends only what was named)
//   --all       every check, the folded groups (coding kits, projects, skills) too
//   --json      only look; today's shape plus `product` and `repair` on each check, and `uses`, `updates`, `products`
//   --offline   no lookup on the network (also no `claude doctor`)
import fs from 'node:fs';
import { loadConfig } from '../config.mjs';
import { exitCodeFor, sysInfo } from './checks.mjs';
import { GATEWAY_PRODUCT as GW, PRODUCTS, computerLine, fixPlan, folded, realOps, runFixes, withRepairs } from './fixes.mjs';
import { grouped, lookUses, overview } from './overview.mjs';
import { bold, dim, mark } from './ui.mjs';

export const DOCTOR_USAGE = 'usage: hoprig doctor [--check | --fix [--yes [ids]]] [--all] [--json] [--offline]';
const ID_RE = /^[a-z][a-z0-9-]{0,40}(:[A-Za-z0-9@._:-]{1,200})?$/;

export function formatResults(results) {
  const w = Math.max(...results.map((r) => r.label.length));
  const lines = [];
  for (const r of results) {
    lines.push(`  ${mark(r.status)} ${r.label.padEnd(w)}  ${r.detail}`);
    if (r.fix && r.status !== 'ok') lines.push(`    ${' '.repeat(w)}  ${dim('fix:')} ${r.fix}`);
    // The dashboard signs in to Claude itself: named too, so a person who never typed in a terminal has a way.
    if (r.action === 'claude-login' && r.status !== 'ok') lines.push(`    ${' '.repeat(w)}  ${dim('or:')} on the dashboard, Home → Get started → Sign in to Claude`);
  }
  return lines.join('\n');
}

/**
 * doctor's router line from routerNow() (src/router.mjs) and the version installed now: { status, detail }. A router of
 * another state folder (r.other) is named and left: no repair (only the Hoprig of that folder replaces it), unless that
 * folder is gone.
 */
export function routerLine(r, installed) {
  if (r.running === false) return { status: 'info', detail: 'not running (it starts with the next session on Auto or a chat)' };
  if (r.other) {
    const who = `${r.version || 'a version it does not name'}${r.pid ? `, pid ${r.pid}` : ''}`;
    if (r.other.gone) return { status: 'warn', detail: `${who}: it serves another Hoprig state folder, which is gone (${r.other.state}); it is replaced at the next session when idle` };
    return { status: 'warn', detail: `${who}: it serves another Hoprig state folder (${r.other.state}), not this one's; it is left alone: only that Hoprig replaces it`, repair: null };
  }
  if (!r.version) return { status: 'warn', detail: `an older Hoprig router${r.pid ? `, pid ${r.pid}` : ''}: it names no version; it is replaced at the next session when idle` };
  const since = r.since ? `, since ${new Date(r.since).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '';
  const line = `${r.version}, pid ${r.pid}${since}`;
  if (installed && r.version !== installed) return { status: 'warn', detail: `${line} (this Hoprig is ${installed}; an older router is replaced at the next session when idle)` };
  return { status: 'ok', detail: line };
}

const isHub = (sys) => {
  try {
    return loadConfig().hubOnly === true || sys.env.HOPRIG_HUB === '1';
  } catch {
    return false;
  }
};

/** The flags → { json, offline, check, fix, yes, all }, or null for a word it does not know. */
export function parseDoctorArgs(args) {
  const o = { json: false, offline: false, check: false, fix: false, yes: false, all: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') o.json = true;
    else if (a === '--offline') o.offline = true;
    else if (a === '--check') o.check = true;
    else if (a === '--fix') o.fix = true;
    else if (a === '--all') o.all = true;
    else if (a === '--yes') {
      const ids = [];
      while (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        const id = args[++i];
        if (!ID_RE.test(id)) return null;
        ids.push(id);
      }
      o.yes = ids.length ? ids : true;
    } else return null;
  }
  if (o.check && (o.fix || o.yes)) return null;
  return o;
}

/**
 * The products this computer uses, each with its version and the worst mark of its lines (the computer's own lines
 * mark none: fixes.mjs computerLine): [{ id, name, version, status, where }].
 */
export function productLine(results, used) {
  const want = ['hoprig', ...(used[GW] ? [GW] : []), ...(used.claude ? ['claude'] : [])];
  const rank = { ok: 0, info: 0, warn: 1, fail: 2 };
  return want.map((id) => {
    const mine = results.filter((c) => c.product === id && !folded(c) && !computerLine(c));
    const worst = mine.reduce((w, c) => (rank[c.status] > rank[w] ? c.status : w), 'ok');
    let version = null;
    if (id === 'hoprig') version = results.find((c) => c.id === 'app')?.version || null;
    if (id === 'claude') version = results.find((c) => c.id === 'claude')?.version || null;
    if (id === GW) version = /(\d+\.\d+\.\d+[\w.-]*)/.exec(results.find((c) => c.id === `gateway-${GW}-copy`)?.detail || '')?.[1] || null;
    const where = id === GW && used[GW] === 'remote' ? [...new Set(used.remoteGateways.filter((g) => g.gateway === GW).map((g) => g.machine))].join(', ') || null : null;
    // ✓ only for what was looked at: a gateway on another computer that was not asked (offline, an older Hoprig there)
    // is "not checked", never ✓ (remoteready.mjs).
    const status = worst === 'info' || worst === 'ok' ? (mine.some((c) => c.unchecked) ? 'unchecked' : 'ok') : worst;
    return { id, name: PRODUCTS[id], version, status, ...(where ? { where } : {}) };
  });
}

const productText = (list) => list.map((p) => `${p.name}${p.version ? ` ${p.version}` : ''}${p.where ? ` (on ${p.where})` : ''} ${mark(p.status)}${p.status === 'unchecked' ? ' not checked' : ''}`).join('   ');

/**
 * What waits for an update: the update plan's pendingUpdates() (automation/updater.mjs), the same rows as Settings →
 * Version and updates; nothing is saved. Offline, or when the plan cannot be read, what the checks say.
 */
async function updatesOf(results, offline, parts) {
  if (!offline) {
    try {
      const [{ createUpdater, NOTES_NAME }, { realItems }, { loadConfig }, { toolRuns }, { readRuns }, { stateDir }, path] = await Promise.all([
        import('../automation/updater.mjs'), import('../automation/updateitems.mjs'), import('../config.mjs'),
        import('../codetools/servers.mjs'), import('./userunits.mjs'), import('../paths.mjs'), import('node:path'),
      ]);
      // The run records as they are (userunits.mjs readRuns): runs.mjs listRuns tidies ended ones away, a write.
      const items = parts?.updateItems ? parts.updateItems() : realItems({ runs: (id) => toolRuns(id, readRuns()) }); // tests: their own items
      // The updater's notes are read, never written here: a version undone here is "manual", not "auto".
      const u = createUpdater({ items, cards: async () => [], config: () => loadConfig() || {}, saveConfig: () => {}, notesFile: path.join(stateDir(), 'automation', NOTES_NAME) });
      return await u.pendingUpdates();
    } catch {
      /* no plan to read: the checks say it */
    }
  }
  return results.filter((c) => c.repair?.class === 'update').map((c) => ({ id: c.product, from: c.version || null, to: /(\d+\.\d+\.\d+[\w.-]*) is available/.exec(c.detail)?.[1] || null, when: 'quiet' }));
}

/** The shipped gateway's lines where it is used from elsewhere; `used` gains the places found by their answer. */
async function remoteLines(used, offline, parts, fresh) {
  const { remoteReady, readyRows } = await import('./remoteready.mjs');
  const known = used.remoteGateways.filter((g) => g.gateway === GW).map((g) => g.machine);
  const ask = parts?.remoteReady || (async (o) => remoteReady({ ...o, profiles: await (await import('./uses.mjs')).profilesSeen() }));
  // Not readable (the providers): the places counted already say "not checked", never ✓. `fresh` (the look after the
  // fixes): asked again, not the answer kept from the first look.
  const list = await ask({ offline, known, fresh }).catch(() => known.map((where) => ({ where, kind: 'hoprig', state: 'unchecked' })));
  for (const x of list) {
    if (!used.remoteGateways.some((g) => g.gateway === GW && g.machine === x.where)) used.remoteGateways.push({ machine: x.where, gateway: GW });
    if (!used[GW]) used[GW] = 'remote';
  }
  return readyRows(list, PRODUCTS[GW]);
}

/** One look: every check with its product and repair, and what this computer uses. Health reads the same (machines/health.mjs). */
export async function look({ sys, offline, parts, box, readOnly = false, fresh = false, freshReady = false }) {
  const found = parts?.uses ? await parts.uses() : await lookUses(sys);
  const used = { ...found, remoteGateways: [...(found.remoteGateways || [])] }; // remoteLines adds to it
  // The gateway used from another computer or an address: its ready state (remoteready.mjs; no GET offline). A
  // provider at an address whose origin answers as the gateway counts as that use here too. Asked beside the other
  // checks, not before them (5 s at most per place): they read only used.claude and used.gateways, which it leaves
  // as they are. `freshReady` (Health, read when the owner opens it or presses Refresh): those places are asked again.
  const [remote, results] = await Promise.all([
    remoteLines(used, offline, parts, fresh || freshReady).catch(() => []),
    overview({ sys, offline, hub: isHub(sys), parts, used, readOnly, fresh }),
  ]);
  results.push(...remote);
  if (box) results.push({ ...(await box()), group: 'This computer' });
  // What the upkeep's two looks kept (off unless the owner turned them on): a suggestion, never a failure.
  try {
    const { readLooks, onlyHereLine, serversLine } = await import('../workspace/onlyherelook.mjs');
    const kept = readLooks();
    const only = onlyHereLine(kept.onlyHere);
    if (only) results.push({ id: 'only-here', group: 'This computer', label: 'Only on this computer', status: 'warn', detail: `${only}, as looked ${String(kept.onlyHere.at).slice(0, 10)}`, fix: 'hoprig pc leave --check' });
    const servers = serversLine(kept.servers);
    if (servers) results.push({ id: 'git-servers', group: 'This computer', label: 'Git servers', status: 'warn', detail: `${servers}, as looked ${String(kept.servers.at).slice(0, 10)}` });
  } catch {
    /* nothing kept, or not readable: nothing to say */
  }
  // The background service's own files against what this version would write (the keeper writes them again when the
  // dashboard is down; src/keeper/keep.mjs). Only when the service is installed.
  try {
    const { serviceFiles, serviceInstalled } = await import('../server/service/index.mjs');
    if (serviceInstalled(sys.platform, { env: sys.env })) {
      const old = serviceFiles(sys.platform, { env: sys.env }).filter((f) => {
        try {
          return fs.readFileSync(f.file, 'utf8') !== f.text;
        } catch {
          return true;
        }
      });
      // One line for the service: when it is not running either, writing its files again also starts it.
      const svc = results.find((c) => c.id === 'service' && c.status !== 'ok');
      if (old.length && svc) Object.assign(svc, { detail: `${svc.detail}, and its files differ from this version`, fix: 'hoprig service install', repair: { id: 'service-files', class: 'self', when: 'now' } });
      else if (old.length) results.push({ id: 'service-files', group: 'Dashboard', label: 'Background service', status: 'warn', detail: 'its files differ from this version', fix: 'hoprig service install' });
    }
  } catch {
    /* not installed, or not readable: nothing to say */
  }
  // The router that runs now: which version, which process, since when (after an update an older one keeps serving
  // until it is replaced). No line when none was ever started here.
  try {
    const { diskVersion, routerNow } = await import('../router.mjs');
    const r = await (parts?.routerNow || routerNow)();
    if (r) results.push({ id: 'router', group: 'Claude Code and providers', label: 'Router', ...routerLine(r, diskVersion()) });
  } catch {
    /* not readable: nothing to say */
  }
  return { results: withRepairs(results), used };
}

/** The problems by class, as lines: { self, ask, owner } of the checks shown (folded ones only when they fail). */
function problemText(plan, readOnly) {
  const out = [];
  const block = (title, list) => {
    if (list.length) out.push(`\n${bold(title)}\n${formatResults(list)}`);
  };
  block(readOnly ? 'Hoprig can fix these by itself (hop doctor --fix):' : 'Not fixed by itself:', plan.self);
  block(readOnly ? `Need your yes (hop doctor --fix --yes ${plan.ask.map((c) => c.repair.id).join(' ')}):` : 'Need your yes:', plan.ask);
  block('Only you:', plan.owner);
  return out.join('\n');
}

/** The answer when it only looks (no terminal, --check, --json). */
function writeLook(write, { results, used, updates, json, all }) {
  const code = exitCodeFor(results);
  const groups = grouped(results);
  if (json) {
    write(JSON.stringify({ ok: code === 0, groups: groups.map((g) => ({ title: g.title, checks: g.checks.map(({ group, ...c }) => c) })), uses: used, updates, products: productLine(results, used) }, null, 2) + '\n');
    return code;
  }
  write(`\n${bold('hoprig doctor')}\n${productText(productLine(results, used))}\n`);
  const p = problemText(fixPlan(results), true);
  if (p) write(`${p}\n`);
  writeTail(write, { results, updates, all });
  return code;
}

function writeTail(write, { results, updates, all }) {
  if (updates.length) write(`\nUpdates: ${updates.map((u) => `${PRODUCTS[u.id] || u.id}${u.to ? ` ${u.to}` : ''}`).join(' · ')}. Now: hop update\n`);
  if (all) for (const g of grouped(results)) write(`\n${bold(g.title)}\n${formatResults(g.checks)}\n`);
  else write(`\n${dim(`All checks (${results.length}): hop doctor --all`)}\n`);
  const fails = results.filter((r) => r.status === 'fail').length;
  write('\n');
  if (fails) write(`${fails} problem${fails > 1 ? 's' : ''} to fix (✗).\n`);
  else write('Everything needed works.\n');
}

/** One yes/no question in the terminal; Enter is yes. null: no answer (end of input). */
async function askOnce(question) {
  const { ask } = await import('../menu.mjs');
  for (;;) {
    const a = await ask(`${question} [Y/n] `);
    if (a === null) return false;
    if (a === '' || /^y(es)?$/i.test(a)) return true;
    if (/^n(o)?$/i.test(a)) return false;
  }
}

/**
 * `box`: the box's line (src/box/doctorline.mjs), given only by `hoprig doctor` as a person runs it (cli.mjs).
 * `tty`: whether a person is at a terminal (both ends); `askYes(question)`, `ops` (fixes.mjs realOps): tests hand in
 * their own.
 */
export async function doctor(args = [], { write = (s) => process.stdout.write(s), sys = sysInfo(), parts, box, tty = !!process.stdin.isTTY && !!process.stdout.isTTY, askYes = askOnce, ops } = {}) {
  const o = parseDoctorArgs(args);
  if (!o) {
    write(`${DOCTOR_USAGE}\n`);
    return 2;
  }
  const startedAt = Date.now();
  const readOnly = o.json || o.check || (!tty && !o.fix);
  const first = await look({ sys, offline: o.offline, parts, box, readOnly });
  if (readOnly) return writeLook(write, { ...first, updates: await updatesOf(first.results, o.offline, parts), json: o.json, all: o.all });

  // Fixing: by itself first, then one question, then what only the person can do; then a look again.
  const fixOps = ops || realOps({ sys: { ...sys, tmux: first.results.some((c) => c.id === 'terminal' && !String(c.detail).startsWith('built-in')) }, tty });
  write(`\n${bold('hoprig doctor')}\n${productText(productLine(first.results, first.used))}\n`);
  const plan = fixPlan(first.results);
  const label = (id) => first.results.find((c) => c.repair?.id === id)?.label || id;
  const onLine = (l) => {
    if (l.waiting || l.line) write(`  ${dim(l.said || l.line)}\n`);
  };
  const tell = (list, asked = false) => {
    for (const r of list) {
      if (r.ok) write(`${asked ? 'Fixed' : 'Fixed by itself'}: ${label(r.id)}: ${r.said}.\n`);
      else if (!r.skipped) write(`${r.waits || r.handed ? 'Left for later' : 'Not fixed'}: ${label(r.id)}: ${r.said}.\n`);
    }
  };
  // Ids named after --yes: only those run, of both classes; the rest stays for the look again to show.
  const named = Array.isArray(o.yes) ? o.yes : null;
  const own = (c) => !named || named.includes(c.repair.id);
  tell(await runFixes(plan.self.filter(own).map((c) => c.repair.id), { results: first.results, ops: fixOps, sys, wait: tty, onLine }));
  if (plan.ask.length) {
    const ids = plan.ask.map((c) => c.repair.id);
    let yes = o.yes === true ? ids : Array.isArray(o.yes) ? ids.filter((id) => o.yes.includes(id)) : [];
    if (!o.yes && tty) {
      const what = plan.ask.map((c) => `${c.label}: ${c.detail}`).join('; ');
      yes = (await askYes(`Needs your yes: ${what}. Fix ${ids.length === 1 ? 'it' : `these ${ids.length}`}?`)) ? ids : [];
    } else if (!o.yes) write(`Needs your yes: ${plan.ask.map((c) => c.label).join(', ')}. Run: hop doctor --fix --yes ${ids.join(' ')}\n`);
    if (yes.length) tell(await runFixes(yes, { yes, results: first.results, ops: fixOps, sys, wait: tty, onLine }), true);
  }
  for (const c of plan.owner) write(`Only you: ${c.label}: ${c.detail}.${c.fix ? `\n    ${c.fix}` : ''}\n`);

  // The look again decides the exit code.
  const again = await look({ sys, offline: o.offline, parts, box, fresh: true });
  const left = fixPlan(again.results);
  write(`\n${bold('Now')}\n${productText(productLine(again.results, again.used))}\n`);
  const p = problemText({ self: left.self, ask: left.ask, owner: [] }, false);
  if (p) write(`${p}\n`);
  writeTail(write, { results: again.results, updates: await updatesOf(again.results, o.offline, parts), all: o.all });
  (await import('../field/wire.mjs')).reportDoctor(again.results, startedAt); // a field report, only when a check failed (src/field)
  return exitCodeFor(again.results);
}
