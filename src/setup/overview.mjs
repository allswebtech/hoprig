// What is there and what is missing, for the whole product, in six groups: the doctor's view (and its --json, for
// the page). The dashboard's own checks come from checks.mjs, the computer's from src/pcsetup (pcStatus), the skills
// from src/skillhub. `hoprig pc status` stays the detailed view of the computer alone.
import fs from 'node:fs';
import { allChecks, hasBuildTools, serviceInstalled, sysInfo } from './checks.mjs';
import { repair, withRepairs } from './fixes.mjs';
import { capture, forThisUser } from './system.mjs';
import { failedUnits, idleChecks, idleSessions, readRuns, unitChecks } from './userunits.mjs';
import { uses } from './uses.mjs';

export const GROUPS = ['This computer', 'Claude Code and providers', 'Dashboard', 'Coding tools', 'Projects', 'Skills'];

const OWN = {
  node: 'This computer', root: 'This computer', app: 'This computer', config: 'This computer', 'dir-config': 'This computer', 'dir-profiles': 'This computer', 'dir-state': 'This computer',
  claude: 'Claude Code and providers', login: 'Claude Code and providers', profiles: 'Claude Code and providers', ownendpoint: 'Claude Code and providers',
  terminal: 'Dashboard', pty: 'Dashboard', password: 'Dashboard', service: 'Dashboard', port: 'Dashboard', access: 'Dashboard',
};

/** pcStatus's group → ours. Its Claude Code and login lines repeat ours, so they are left out. */
export function pcGroup(c) {
  if (c.group === 'claude') return c.id === 'rules' ? 'Claude Code and providers' : null;
  if (c.group === 'system') return 'This computer';
  if (c.group === 'projects') return 'Projects';
  if (String(c.group).startsWith('kit:')) return 'Coding tools';
  return 'This computer';
}

/**
 * Hoprig's own skill (skillsStatus `own`, hub.mjs ownSkill) as a line of Hoprig's, never folded: null while it is this
 * version's (or a newer Hoprig's). A copy nobody edited, outside a git work tree, is brought up to date by itself; an
 * edited one, one the owner went back to with Undo, one whose Undo keeps a copy with his changes (it would be
 * replaced), or one in a git work tree (each computer would get uncommitted changes) asks once. Either way the old
 * copy is kept for Undo.
 */
export function ownSkillCheck(o) {
  if (!o || (o.state !== 'stale' && o.state !== 'edited')) return null;
  const edited = o.state === 'edited';
  const was = o.from ? `${o.from}'s` : 'an older one';
  const why = edited ? `, edited here (${o.edited.join(', ')})` : o.wentBack ? ', which you went back to with Undo' : '';
  const kept = o.keptOwn ? 'Undo keeps a copy with your changes now; after this it brings back this copy instead' : 'the old copy is kept for Undo';
  const git = o.inGit ? '; it is in a git repository, so Hoprig does not change it by itself: run the command there once and commit' : '';
  const ask = edited || o.wentBack || o.keptOwn || o.inGit;
  return {
    id: `skill-update:${o.name}`, label: "Hoprig's skill", status: 'warn', product: 'hoprig', group: 'Skills',
    detail: `the copy here is ${was}${why}; this Hoprig brings ${o.latest}'s (${kept})${git}`,
    // A copy with no record (put there by hand or by another tool) is not one the skills update or the Skills page
    // knows: only the doctor's own repair refreshes it, as it makes the record first (hub.mjs refreshOwnSkill).
    ...(o.recorded
      ? { fix: `hoprig skills update ${o.name}${edited ? ' --overwrite-local' : ''}` }
      : { fix: `hop doctor --fix${ask ? ' --yes skill-hoprig' : ''}`, where: null }),
    repair: repair('skill-hoprig', ask ? 'ask' : 'self', 'now'),
  };
}

/**
 * Hoprig's own skill at the end of an update of Hoprig (the updater after the switch, src/automation/updater.mjs;
 * `hoprig __own-skill` when `hoprig update` switched without a dashboard): brought up to date when the doctor would
 * do it by itself, else its line as the doctor says it, with the command. → the one line to say, or null (up to date,
 * a newer one, or no copy). `hub`: for tests.
 */
export async function ownSkillAfterUpdate(hub = null) {
  const h = hub || (await import('../skillhub/hub.mjs'));
  const c = ownSkillCheck(h.ownSkill());
  if (!c) return null;
  if (c.repair.class !== 'self') return `${c.label}: ${c.detail}. The command: ${c.fix}`;
  const r = await h.refreshOwnSkill();
  return `${c.label}: ${r.ok ? r.said : `not brought up to date (${r.said})`}`;
}

/**
 * The skills at the end of an update of Hoprig: Hoprig's own skill (ownSkillAfterUpdate), then the built-in skills this
 * computer never had (skillhub/builtin.mjs: once, never one you removed, not into a skills folder kept in git).
 * → the line to say, or null.
 */
export async function skillsAfterUpdate() {
  const own = await ownSkillAfterUpdate().catch(() => null);
  const { giveBuiltIns, shownWhere } = await import('../skillhub/builtin.mjs');
  const g = await giveBuiltIns({ update: true }).catch(() => null);
  const built = g && g.added.length ? `Built-in skills added for you: ${g.added.join(', ')}.` : null;
  const { catalogEntry } = await import('../skillhub/catalog.mjs');
  const moved = g && g.moved.length ? g.moved.map((id) => `${id} is now only in the projects that have ${shownWhere(catalogEntry(id))}: the unchanged copy in your skills folder was taken out (Undo on the Skills page).`).join(' ') : null;
  return [own, built, moved].filter(Boolean).join(' ') || null;
}

/** The skills state (skillsStatus) as check lines. */
export function skillChecks(st) {
  const out = [];
  const own = ownSkillCheck(st.own);
  const n = st.user.installed.length;
  out.push({ id: 'skills', label: 'Skills for you', status: n ? 'ok' : 'info', detail: n ? `${n} installed: ${st.user.installed.slice(0, 5).map((s) => s.name).join(', ')}${n > 5 ? ', …' : ''}` : 'none yet', fix: '' });
  for (const s of st.user.suggested) out.push({ id: `skill:${s.id}`, label: s.name, status: 'warn', detail: `not installed (${s.why[0]})`, fix: s.command });
  if (own) out.push(own);
  for (const u of st.updates) if (!(st.own && u.name === st.own.name)) out.push({ id: `skill-update:${u.name}`, label: `Skill ${u.name}`, status: 'warn', detail: `a newer version of this skill is available${Array.isArray(u.edited) && u.edited.length ? ' (the copy here differs from the one Hoprig put there)' : ''}`, fix: `hoprig skills update ${u.name}` });
  if (!st.checked) out.push({ id: 'skills-updates', label: 'Skill updates', status: 'info', detail: 'not checked (offline)', fix: '' });
  return out;
}

/** What this computer uses (uses.mjs), from its files: settings, providers, the Auto order, gateways, run records. */
export async function lookUses(sys = sysInfo()) {
  const safe = async (fn, fallback) => {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  };
  const cfg = await safe(async () => (await import('../config.mjs')).loadConfig(), {});
  const profiles = await safe(async () => (await import('./uses.mjs')).profilesSeen(), []);
  // The Auto order as the settings hold it (autoswitch.mjs getAutoSwitch would list the providers, which makes keys).
  const autoOrder = Array.isArray(cfg.autoSwitch?.order) ? cfg.autoSwitch.order.filter((n) => typeof n === 'string') : [];
  const gateways = await safe(async () => {
    const { gatewayAddons, portOf } = await import('../addons/gateways.mjs');
    return gatewayAddons(cfg).map((g) => ({ id: g.id, port: portOf(g, cfg) }));
  }, []);
  return uses({ cfg, profiles, autoOrder, sys, gateways, runs: readRuns() });
}

/** Claude Code's own checkup (claudedoctor.mjs) and who updates it: only where Claude Code is used, never offline. */
async function claudeExtras(sys, used, offline, parts) {
  if (!used.claude) return [];
  const cd = await import('./claudedoctor.mjs');
  const answer = offline ? null : await (parts.claudeDoctor || (() => cd.claudeDoctor({ env: sys.env, home: sys.env.HOME || sys.home })))().catch(() => null);
  const { loadConfig } = await import('../config.mjs');
  const { modeOf, readUpdateSettings } = await import('../automation/updates.mjs');
  let hoprigAuto = false;
  try {
    hoprigAuto = modeOf(readUpdateSettings(loadConfig()), 'claude') === 'auto';
  } catch {
    /* unreadable settings: said by the settings line */
  }
  const { resolveClaude } = await import('../claudecode.mjs');
  const installed = !!resolveClaude({ env: sys.env });
  return [cd.claudeDoctorCheck(answer), cd.updaterCheck({ installed, ownOff: cd.ownUpdaterOff({ env: sys.env, said: answer?.updater || null }), hoprigAuto })]
    .filter(Boolean).map((c) => ({ ...c, group: 'Claude Code and providers' }));
}

/**
 * Every check with its `group`, `product` and `repair` (fixes.mjs). `parts` replaces the computer and skills sources (tests). A hub codes nothing, so
 * it has no Coding tools, Projects or Skills groups. Missing coding tools are suggestions here (`!`), never a reason
 * for the doctor's exit code: the dashboard and Claude Code work without them.
 */
export async function overview({ sys, offline = false, hub = false, parts = {}, used = null, readOnly = false, fresh = false } = {}) {
  // Every fix line is phrased for this user (system.mjs: forThisUser): no sudo for root, "as root:" where there is
  // no sudo, whichever part of the product wrote it.
  const who = sys || sysInfo();
  const u = used || (parts.uses ? await parts.uses() : await lookUses(who));
  const facts = { serviceInstalled: await serviceInstalled(who).catch(() => false), ptyBuildable: who.platform !== 'linux' || hasBuildTools(who) };
  const phrased = (list) => withRepairs(list.map((c) => (c.fix ? { ...c, fix: forThisUser(c.fix, who) } : c)), facts);
  const own = (await allChecks({ sys, offline, used: u, readOnly, fresh })).map((c) => ({ ...c, group: OWN[c.id] || (c.id.startsWith('gateway-') ? 'Claude Code and providers' : 'This computer') }));
  const claude = await claudeExtras(who, u, offline, parts).catch(() => []);
  // Failed background jobs and long-idle sessions: lines only while there are any (userunits.mjs).
  const quiet = await quietChecks(who, parts).catch(() => []);
  if (hub) return phrased([...own, ...claude, ...quiet]);
  const pc = parts.pc || (async () => (await import('../pcsetup/index.mjs')).pcStatus({ offline, remember: !readOnly }));
  // A look that changes nothing checks skill updates only where the skill hub's folder is there already (the check
  // makes it otherwise).
  const skills = parts.skills || (async () => {
    const hubDirNow = readOnly && fs.existsSync((await import('../skillhub/store.mjs')).hubDir());
    return (await import('../skillhub/hub.mjs')).skillsStatus({ check: !offline && (!readOnly || hubDirNow) });
  });
  // The workspace first in Projects: the tree, the brain's git server, the map (src/workspace/doctor.mjs; no fetch).
  const ws = parts.workspace || (async () => (await import('../workspace/doctor.mjs')).workspaceChecks());
  const [pcList, sk, wsLine] = await Promise.all([
    pc().catch((e) => [{ id: 'pc', label: 'This computer for coding', status: 'warn', detail: `could not be checked: ${e.message}`, fix: 'hoprig pc status', group: 'system' }]),
    skills().catch((e) => ({ error: e.message })),
    ws().catch((e) => [{ id: 'workspace', label: 'Workspace', status: 'warn', detail: `could not be checked: ${e.message}`, fix: 'hoprig workspace status' }]),
  ]);
  const fromPc = pcList
    .map((c) => ({ ...c, group: pcGroup(c) }))
    .filter((c) => c.group)
    .map((c) => (c.group === 'Coding tools' && c.status === 'fail' ? { ...c, status: 'warn' } : c));
  const fromSkills = sk.error
    ? [{ id: 'skills', label: 'Skills', status: 'warn', detail: `could not be checked: ${sk.error}`, fix: 'hoprig skills list', group: 'Skills' }]
    : skillChecks(sk).map((c) => ({ ...c, group: 'Skills' }));
  return phrased([...own, ...claude, ...quiet, ...[].concat(wsLine).map((c) => ({ ...c, group: 'Projects' })), ...fromPc, ...fromSkills]);
}

/** The checks in display order, grouped: [{ title, checks }]. */
export function grouped(list) {
  return GROUPS.map((title) => ({ title, checks: list.filter((c) => c.group === title) })).filter((g) => g.checks.length);
}

/** `parts.units()` / `parts.runs()` in tests: a stand-in for systemctl and the run records. */
async function quietChecks(sys, parts = {}) {
  const units = await (parts.units || (() => failedUnits({ platform: sys.platform, env: sys.env, run: (argv) => capture(argv, { env: sys.env, timeout: 5000 }) })))().catch(() => []);
  const runs = await (parts.runs || (async () => readRuns()))().catch(() => []); // read only: the look changes nothing
  return [...unitChecks(units), ...idleChecks(idleSessions(runs))].map((c) => ({ ...c, group: 'This computer' }));
}
