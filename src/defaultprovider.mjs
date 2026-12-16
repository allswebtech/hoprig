// Which provider a new session starts on when nobody chooses one.
//
// Auto mode on: "auto", unless the provider Auto would run on is slow or refusing now, as the router measured it
// (routerstate.mjs speedVerdict, each provider state's `speed`), and another provider that is free of charge, signed
// in, not at its limit and not slow or refusing itself serves Claude Code: then that one, so work he waits on starts
// on the fastest provider that costs nothing more. Off: what a person expects is the provider used last in that folder (a project worked on a
// team plan stays on it), else the first one not at its limit in the order the Providers page shows them: the Auto
// order, then the rest, subscriptions and gateways before API keys (web/accounts.js inOrder). Pay-per-use keys are
// passed over there unless the owner allows them ("Also use pay-per-use providers"), as Auto does: a default never
// spends money by itself while another provider can work. Only when nothing else can work is a limited one or a
// paid key the default.
//
// The same rule for every coding tool: only the providers that serve it are candidates, and Auto mode is Claude
// Code's alone. The folder's provider is kept per coding tool when a new conversation starts there by choice
// (Claude Code: launch.mjs, from the dashboard, a terminal or a schedule; not a resume, a move or a restore, nor a
// run the launcher made after a limit. Another tool: its launcher's new conversation and the owner's new chat), in
// <state>/folder-providers.json: { [folder]: { profile, at, tools?: { [tool]: profile } } } (`profile`: Claude
// Code's), the newest MAX folders. It is a convenience: a file that cannot be read or written changes nothing else.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './paths.mjs';
import { replaceFile } from './replacefile.mjs';
import { holdsModel } from './server/limits.mjs';

const MAX = 100;

// What the accounts list last read of the gateway Hoprig sets up (src/server/accounts.mjs gatewayNeeds): provider name →
// 'install' (its copy was removed) or 'account' (it holds no account turned on). The provider states the dashboard
// chooses from do not carry it; nothing read yet says nothing. It is kept in <state>/gateway-needs.json, because Auto
// mode chooses in other processes (the launcher, the router): what the last list read holds until the next one.
let gatewayMarks = null; // null: not noted in this process, the file says
const needsFile = () => path.join(stateDir(), 'gateway-needs.json');
/** `marks`: { [provider]: 'install' | 'account' }, every provider of the list (one not named has no mark). */
export function noteGatewayNeeds(marks = {}) {
  const now = Object.fromEntries(Object.entries(marks).filter(([, need]) => need === 'install' || need === 'account'));
  const same = JSON.stringify(now) === JSON.stringify(gatewayMarks || readMarks());
  gatewayMarks = now;
  if (same) return;
  try {
    fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    const tmp = `${needsFile()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(now) + '\n', { mode: 0o600 });
    replaceFile(tmp, needsFile());
  } catch {
    /* only what this process chooses knows it then */
  }
}
function readMarks() {
  try {
    const j = JSON.parse(fs.readFileSync(needsFile(), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch {
    return {};
  }
}
/** What the gateway Hoprig sets up cannot do for a provider now: 'install' | 'account' | null. */
export const gatewayNeedOf = (name) => {
  const need = (gatewayMarks || readMarks())[name];
  return need === 'install' || need === 'account' ? need : null;
};
/**
 * Auto mode's order (provider names) with the providers their gateway cannot answer now moved to its end: Auto passes
 * over them while another provider of the order works, and uses them only when nothing else is left.
 */
export function gatewayLast(names = []) {
  const marks = gatewayMarks || readMarks();
  const cannot = (n) => marks[n] === 'install' || marks[n] === 'account';
  return [...names.filter((n) => !cannot(n)), ...names.filter(cannot)];
}
/** The provider goes through the gateway Hoprig sets up, and that gateway cannot answer it now. */
const gatewayCannot = (p) => Boolean(p.gatewayNeeds || gatewayNeedOf(p.name));
const file = () => path.join(stateDir(), 'folder-providers.json');

/** { [folder]: { profile, at } } */
export function folderProviders() {
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch {
    return {};
  }
}

/**
 * The provider coding tool `tool` used last in `dir` (kept under the folder's real path: a launcher's working
 * folder), or null.
 */
export function lastProviderIn(dir, all = folderProviders(), tool = 'claude') {
  if (typeof dir !== 'string' || !dir) return null;
  let real = dir;
  try {
    real = fs.realpathSync(dir);
  } catch {
    /* gone: only the name as given */
  }
  const e = all[dir] || all[real];
  const name = !e ? null : tool === 'claude' ? e.profile : e.tools && typeof e.tools === 'object' ? e.tools[tool] : null;
  return typeof name === 'string' ? name : null;
}

export function rememberFolderProvider(cwd, profile, tool = 'claude') {
  if (typeof cwd !== 'string' || !cwd || typeof profile !== 'string' || !profile || typeof tool !== 'string') return;
  try {
    const all = folderProviders();
    const old = all[cwd] && typeof all[cwd] === 'object' ? all[cwd] : {};
    delete all[cwd];
    const tools = { ...(old.tools && typeof old.tools === 'object' ? old.tools : {}), ...(tool === 'claude' ? {} : { [tool]: profile }) };
    all[cwd] = {
      ...(tool === 'claude' ? { profile } : typeof old.profile === 'string' ? { profile: old.profile } : {}),
      at: Date.now(), ...(Object.keys(tools).length ? { tools } : {}),
    };
    const keep = Object.fromEntries(Object.entries(all).slice(-MAX)); // the newest last: a folder used again moved there
    fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    const tmp = `${file()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(keep) + '\n', { mode: 0o600 });
    replaceFile(tmp, file());
  } catch {
    /* only a convenience */
  }
}

/**
 * The default provider's name for a session or chat of coding tool `tool` (or null when there is none). `profiles`:
 * the server's provider states ({ name, kind, paid, limited, virtual, tools? }); `auto`: { enabled, order, payPerUse
 * }; `last`: the provider `tool` used last in the folder. Only a provider that serves `tool` is a candidate (`tools`;
 * a state without it is an older one of Claude Code's). `model`: the model the start names, where it names one: a
 * provider at the limit of another model only takes it (server/limits.mjs holdsModel); none: every limit counts.
 */
export const chooseDefault = (o) => chooseDefaultWhy(o).name;

/**
 * Why a provider that is not chosen would have been: { limit, signin, hub, account, install }, or null when it works.
 * `account`, `install`: its gateway needs an account there, or is not installed (gateway-needs.json).
 */
const whyNot = (p) => (p.limited ? 'limit' : p.signedIn === false ? 'signin' : p.hubOffline ? 'hub' : gatewayCannot(p) ? (p.gatewayNeeds || gatewayNeedOf(p.name)) === 'install' ? 'install' : 'account' : null);

/**
 * chooseDefault with the reason (LBL-54): { name, passedOver: [{ name, why }] }. `passedOver` names the provider the
 * person would have expected (the folder's own, else the first of the order) when it is not the one chosen because it
 * cannot work now (whyNot); empty otherwise, and always while Auto mode chooses.
 */
export function chooseDefaultWhy({ profiles = [], auto = {}, autoName = 'auto', last = null, tool = 'claude', model = '' }) {
  if (auto.enabled && tool === 'claude') return { name: fasterThanAuto(profiles, auto, model)?.name || autoName, passedOver: [] };
  const serves = (p) => (Array.isArray(p.tools) ? p.tools.includes(tool) : tool === 'claude');
  // `unusable`: no coding tool of this version can use it (profiles.mjs publicProfile); never a default.
  const real = profiles.filter((p) => p && !p.virtual && !p.unusable && serves(p));
  const free = (p) => !p.limited || !holdsModel(p.limited, model);
  // The folder's own provider goes first, under the same two tests as every other: not at its limit, and not a
  // pay-per-use key while that is not allowed and another provider can work.
  const order = (auto.order || []).filter((n) => real.some((p) => p.name === n));
  // The hub's providers (hub: true, src/hubprov) come after this computer's own: with none of its own, the hub's default is used.
  const rank = (p) => (p.name === last ? -1 : (p.hub ? 1000 : 0) + (order.includes(p.name) ? order.indexOf(p.name) : order.length + (p.kind === 'api' ? 1 : 0)));
  const shown = real.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([p]) => p);
  // A provider whose sign-in is gone (signedIn false; null is not known) is passed over while another one works: the
  // first message must not end in "Sign in again".
  // A hub provider while its hub cannot be reached does not work either (src/hubprov: hubOffline), nor one whose gateway
  // cannot answer it (its row on Providers says it needs an account in that gateway).
  const works = (p) => free(p) && p.signedIn !== false && !p.hubOffline && !gatewayCannot(p);
  // A provider billed by use is never chosen by itself while pay-per-use is off: one free of charge comes first even at
  // its limit (the chat then says the limit, nothing is spent); a billed one only when no other provider exists at all.
  const allowed = (p) => auto.payPerUse || !p.paid;
  const pick = shown.find((p) => works(p) && allowed(p)) || shown.find((p) => free(p) && allowed(p)) || shown.find(allowed) || shown[0];
  const expected = shown[0];
  const why = expected && pick && expected.name !== pick.name ? whyNot(expected) : null;
  return { name: pick ? pick.name : null, passedOver: why ? [{ name: expected.name, why }] : [] };
}

const isSub = (p) => p.kind === 'login' || p.kind === 'subscription';
const stuck = (p) => p.speed && (p.speed.verdict === 'slow' || p.speed.verdict === 'refusing');

/**
 * The provider an Auto session runs on (router.mjs autoIdentity, over the order Auto may use), when it is slow or
 * refusing now: the first other provider of Claude Code that is free of charge, signed in, not at its limit and not
 * slow or refusing; else null. It may be outside Auto's order (the owner's case: an order of one gateway, his own
 * sign-in beside it), and the Providers page says so. A sign-in counts only when checked as signed in (providerFacts:
 * null is not known). Never one billed by use, "Also use pay-per-use providers" on or not: that switch lets
 * Auto spend money at a limit, and no money limit is read here, so speed alone never starts spending.
 */
export function fasterThanAuto(profiles = [], auto = {}, model = '') {
  const free = (p) => !p.limited || !holdsModel(p.limited, model); // `model`: as chooseDefaultWhy
  const serves = (p) => p && !p.virtual && !p.unusable && (Array.isArray(p.tools) ? p.tools.includes('claude') : true);
  const ok = (p) => serves(p) && (auto.payPerUse || !p.paid);
  const inOrder = (auto.order || []).map((n) => profiles.find((p) => p && p.name === n)).filter(ok);
  const subs = inOrder.filter(isSub);
  const runsOn = subs.find(free) || subs[0] || inOrder[0];
  if (!runsOn || !stuck(runsOn)) return null;
  const can = profiles.filter((p) => serves(p) && !p.paid && p.name !== runsOn.name && (!isSub(p) || p.signedIn === true) && free(p) && !stuck(p) && !gatewayCannot(p));
  // Measured fast first, the fastest of them first; then the rest as listed.
  const secs = (p) => (p.speed && p.speed.verdict === 'fast' ? p.speed.seconds : Infinity);
  return can.map((p, i) => [p, i]).sort((x, y) => secs(x[0]) - secs(y[0]) || x[1] - y[1])[0]?.[0] || null;
}
