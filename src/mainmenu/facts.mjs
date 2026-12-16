// What the main menu shows, read from files of this computer only: no program is started and no server is asked, so
// the menu opens as fast as the old one (test/mainmenu/facts.test.mjs draws it under a preload that refuses both).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAutoSwitch, limitModelNames, limitedProfiles, unavailableProfiles } from '../autoswitch.mjs';
import { isOffered } from '../codetools/offered.mjs';
import { gatewayNeedOf } from '../defaultprovider.mjs';
import { readSwitch } from '../addons/linkswitch.mjs';
import { ago, clock, enterDefault, menuProfiles } from '../menu.mjs';
import { stateDir, tilde } from '../paths.mjs';
import { listProfiles, publicProfile, servesTools } from '../profiles.mjs';
import { noProgram } from '../procid.mjs';
import { providerFacts } from '../routerstate.mjs';
import { runningDashboard } from '../server/dashboardfile.mjs';
import { serviceInstalled } from '../server/service/index.mjs';
import { compareVersions } from '../setup/system.mjs';
import { sessionsIn } from '../sessions.mjs';

/**
 * The group of one provider on the Providers page (web/providerwords.js groupOf through web/lib.js profileState),
 * from what this computer's files say: 'signin', 'limit', 'cannot' or 'work'. `p`: the page's view of it (publicProfile,
 * providerFacts, limited, gatewayNeeds).
 */
export function groupOf(p) {
  if (p.signedOut) return 'signin';
  if (p.signinRefused || (p.limited && p.limited.reason === 'auth')) return 'signin';
  if (p.signedIn === false) return 'signin';
  if (p.unusable || p.gatewayNeeds) return 'cannot';
  if (p.limited && !limitModelNames(p.limited)) return 'limit'; // a limit of one model: it works on the others
  return 'work';
}

/** True when a browser can be opened here for the person at this terminal (the rule of src/chat/cli.mjs browserAtHand). */
export function browserAtHand(env = process.env, platform = process.platform, tty = !!process.stdout.isTTY) {
  if (!tty || env.SSH_CONNECTION || env.SSH_TTY) return false;
  if (platform === 'darwin' || platform === 'win32') return true;
  return !!(env.DISPLAY || env.WAYLAND_DISPLAY);
}

/**
 * What `d` of the menu and `hoprig open` do about the dashboard: 'open' (it runs, a browser is at hand), 'phone' (it
 * runs, no browser here: a link for a phone), 'service' (it does not run, the background service is installed) or
 * 'terminal' (neither: it starts in this terminal). No program is started (macOS asks ps for a start): the pid and the
 * record's boot decide; `hoprig link` asks when it runs.
 */
export function dashboardState(env = process.env, service = serviceInstalled()) {
  const running = runningDashboard({ ident: noProgram });
  return running ? (browserAtHand(env) ? 'open' : 'phone') : service ? 'service' : 'terminal';
}

const ownVersion = () => JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')).version;

/** A newer Hoprig the dashboard's own look found and told (the automation store "updates", told.hoprig), or null. */
export function knownNewer(installed = ownVersion(), dir = stateDir()) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(dir, 'automation', 'updates.json'), 'utf8'));
    const v = d && d.told && typeof d.told.hoprig === 'string' ? d.told.hoprig : null;
    return v && /^\d+\.\d+\.\d+$/.test(v) && compareVersions(v, installed) > 0 ? v : null;
  } catch {
    return null;
  }
}

/**
 * The facts of the menu. `args`: the words of a flag-first start (`hoprig -c`), or undefined for `hoprig` alone.
 * `sessionNamed`: those words already name the session (-c, --resume…).
 */
export function facts({ args, sessionNamed = false, cwd = process.cwd(), env = process.env, now = Date.now() } = {}) {
  const profiles = menuProfiles();
  const limited = limitedProfiles(now);
  const as = getAutoSwitch();
  const def = enterDefault(profiles, unavailableProfiles(now), cwd) || profiles[0] || null;
  const providers = profiles.map((p) => {
    if (p.kind === 'auto') return { name: p.name, label: p.label.split('  (')[0], state: 'auto' };
    const view = { ...publicProfile(p), ...providerFacts(p), limited: limited[p.name] || null, gatewayNeeds: gatewayNeedOf(p.name) };
    const state = groupOf(view);
    const l = view.limited;
    // `only`: a limit of one model (Fable): the provider can work, on the other models.
    const only = state === 'work' && l && limitModelNames(l);
    return { name: p.name, label: p.label || '', state, ...((state === 'limit' || only) && l && Number.isFinite(l.until) ? { back: clock(l.until, now), about: !l.exact } : {}), ...(only ? { only } : {}) };
  });
  const sessions = sessionNamed ? [] : sessionsIn(cwd);
  const service = serviceInstalled();
  const dashboard = dashboardState(env, service);
  return {
    folder: tilde(cwd),
    ...(args ? { flags: args } : {}),
    sessionNamed,
    providers,
    enter: def ? def.name : null,
    sessions: sessions.length,
    last: sessions.length ? ago(sessions[0].mtimeMs) : null,
    dashboard,
    service,
    autoOn: as.enabled,
    publicOn: readSwitch().on,
    opencode: isOffered('opencode') && listProfiles().some((p) => servesTools(p).includes('opencode')),
    update: knownNewer(),
    all: listProfiles().map((p) => p.name),
  };
}
