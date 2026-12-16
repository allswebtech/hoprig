// Auto-switch: when the profile a session runs on reaches its usage limit, the same session goes on under the
// next profile, by itself. This file holds the settings, the memory of which profile is at its limit until
// when, and the choice of the next profile. The launcher (launch.mjs) and the dashboard both use it.
//
// config.json, key "autoSwitch":
//   enabled            false by default: moving to an API profile costs money, so the owner turns it on
//   order              profile names, most preferred first, e.g. ["sub", "sub2", "api"]. Only profiles in this
//                      list are ever chosen automatically.
//   payPerUse          "also use pay-per-use providers" (profiles.mjs isPayPerUse), and a stored sign-in billed by use
//                      (routerstate.mjs billedLogin, a Console account's key). Off: Auto never serves or moves a
//                      session through one. Never chosen: on when the saved order already holds one (the owner put it
//                      there). Turning it on adds them at the end of the order; turning it off takes them out.
//   mode               "chooses" (Hoprig chooses the provider, design E) or "order" (My order). Never picked: a new
//                      install has "chooses", one that already has an order keeps "order" (his order is his word).
//   returnToPreferred  when a session runs on a later profile and an earlier one is available again, move it back
//                      at the end of the current reply
//   backWhen           "now" or "idle": the way back to the first provider of the order. "now": at the first moment no
//                      turn runs, background agents and workflows are ended and resumed by the continue prompt (a
//                      running shell is waited for). "idle": when the background work has ended. Never picked: "now"
//                      where returnToPreferred is on (the owner asked for the first provider), else "idle".
//   prompt             what is typed after a switch so Claude carries on with the interrupted work
//   cooldownMinutes    how long a profile counts as "at its limit" when the reset time is not known
//   carryRestart       "Carry on after a restart": a chat that was working when the dashboard stopped is sent on by
//                      Hoprig once it is up again (src/chat/restart.mjs). Never picked: on where Auto mode is on, and for
//                      a new install (no Auto mode settings yet, kept on at its first save); off keeps the one line that
//                      says the turn was cut.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, saveConfig } from './config.mjs';
import { hubRows } from './hubprov/rows.mjs';
import { stateDir } from './paths.mjs';
import { listProfiles, servesTools, validName } from './profiles.mjs';
import { authGone, billedLogin, fileTag, profileUsage, providerFacts, refusedAll, speedVerdicts, stillRefused } from './routerstate.mjs';
import { choose } from './router/choose.mjs';
import { replaceFile } from './replacefile.mjs';
import { busyText } from './providers/table.mjs';
import { KINDS, TIERS, servedTier } from './models/tiers.mjs';
import { lastChecks } from './router/facts.mjs';
import { holdsModel, limitFamily, markModels } from './server/limits.mjs';

// The rule of a limit of one model lives with the words it is read from (server/limits.mjs); here for the readers.
export { holdsModel, markModels };

export const DEFAULTS = {
  enabled: false,
  order: [],
  returnToPreferred: false,
  prompt: 'Continue from where you stopped.',
  cooldownMinutes: 300, // the longest short window Claude plans have is five hours
};

function rawSettings() {
  const raw = loadConfig().autoSwitch;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

// Billed by use: a key the profile file says is paid per use, or the stored sign-in when its last check said it holds
// a key billed by use (a Console account's). The one rule for everything Auto mode does with "payPerUse".
const billed = (p) => p.paid === true || billedLogin(p);
const paidNames = (profiles = listProfiles()) => new Set(profiles.filter(billed).map((p) => p.name));

// The default of a choice never made: on when the owner put a key paid by its own file into the order. A sign-in that
// became billed by use after he put it there is no such choice, so it does not count here. The profile files are read
// once, and only when the order is not empty: getAutoSwitch() runs on every state poll.
function orderHasPaid(order) {
  if (!order.length) return false;
  const keys = new Set(listProfiles().filter((p) => p.paid === true).map((p) => p.name));
  return order.some((n) => keys.has(n));
}

export const MODES = ['chooses', 'order'];
export const BACK_WHEN = ['now', 'idle'];

export function getAutoSwitch() {
  const a = rawSettings();
  const cooldown = Number(a.cooldownMinutes);
  const order = Array.isArray(a.order) ? [...new Set(a.order.filter(validName))] : [];
  return {
    enabled: a.enabled === true,
    mode: MODES.includes(a.mode) ? a.mode : order.length ? 'order' : 'chooses',
    order,
    payPerUse: typeof a.payPerUse === 'boolean' ? a.payPerUse : orderHasPaid(order),
    returnToPreferred: a.returnToPreferred === true,
    backWhen: BACK_WHEN.includes(a.backWhen) ? a.backWhen : a.returnToPreferred === true ? 'now' : 'idle',
    prompt: typeof a.prompt === 'string' && a.prompt.trim() ? a.prompt.trim().slice(0, 500) : DEFAULTS.prompt,
    cooldownMinutes: Number.isFinite(cooldown) && cooldown >= 1 && cooldown <= 7 * 24 * 60 ? cooldown : DEFAULTS.cooldownMinutes,
    carryRestart: typeof a.carryRestart === 'boolean' ? a.carryRestart : a.enabled === true || !Object.keys(a).length,
  };
}

/** Change some of the settings. Unknown profile names in `order` are refused, so a typo cannot hide a profile. */
export function setAutoSwitch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('auto-switch settings must be an object');
  // A choice never made stays unmade (it keeps following the order), unless this change makes it.
  let chosen = typeof rawSettings().payPerUse === 'boolean';
  const next = { ...getAutoSwitch() };
  const before = next.order;
  if ('enabled' in patch) next.enabled = patch.enabled === true;
  if ('mode' in patch) {
    if (!MODES.includes(patch.mode)) throw new Error('"mode" must be "chooses" or "order"');
    next.mode = patch.mode;
  } else if (!MODES.includes(rawSettings().mode)) delete next.mode; // never picked: it keeps following the order
  if ('returnToPreferred' in patch) next.returnToPreferred = patch.returnToPreferred === true;
  if ('backWhen' in patch) {
    if (!BACK_WHEN.includes(patch.backWhen)) throw new Error('"backWhen" must be "now" or "idle"');
    next.backWhen = patch.backWhen;
  } else if (!BACK_WHEN.includes(rawSettings().backWhen)) delete next.backWhen; // never picked: it keeps following returnToPreferred
  if ('order' in patch) {
    if (!Array.isArray(patch.order)) throw new Error('"order" must be a list of profile names');
    const known = new Set(listProfiles().map((p) => p.name));
    for (const n of patch.order) if (!known.has(n)) throw new Error(`there is no profile "${n}"`);
    next.order = [...new Set(patch.order)];
  }
  const paid = paidNames();
  if ('payPerUse' in patch) {
    next.payPerUse = patch.payPerUse === true;
    next.order = next.payPerUse ? [...next.order, ...[...paid].filter((n) => !next.order.includes(n))] : next.order.filter((n) => !paid.has(n));
    chosen = true;
  } else if ('order' in patch && next.order.some((n) => paid.has(n) && !before.includes(n))) {
    // The owner put a pay-per-use key in the order. One that was there already is no choice: moving the rows of the
    // order (or a sign-in that became billed by use while it stood there) never turns paid use on.
    next.payPerUse = true;
    chosen = true;
  }
  if ('prompt' in patch) {
    if (typeof patch.prompt !== 'string' || !patch.prompt.trim() || /[\r\n]/.test(patch.prompt) || patch.prompt.length > 500) {
      throw new Error('"prompt" must be one line of at most 500 characters');
    }
    next.prompt = patch.prompt.trim();
  }
  if ('cooldownMinutes' in patch) {
    const c = Number(patch.cooldownMinutes);
    if (!Number.isFinite(c) || c < 1 || c > 7 * 24 * 60) throw new Error('"cooldownMinutes" must be between 1 and 10080');
    next.cooldownMinutes = c;
  }
  if ('carryRestart' in patch) next.carryRestart = patch.carryRestart === true;
  else if (Object.keys(rawSettings()).length && typeof rawSettings().carryRestart !== 'boolean') delete next.carryRestart; // never picked: it keeps its default (a new install's first save keeps it on)
  const { payPerUse, ...rest } = next;
  saveConfig({ autoSwitch: chosen ? next : rest });
  return { ...rest, payPerUse: chosen ? payPerUse : orderHasPaid(rest.order) };
}

// ---- which profile is at its limit, and until when ----

const limitsFile = () => path.join(stateDir(), 'limits.json');

function readLimits() {
  try {
    const data = JSON.parse(fs.readFileSync(limitsFile(), 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function writeLimits(data) {
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const tmp = `${limitsFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data) + '\n', { mode: 0o600 });
  replaceFile(tmp, limitsFile());
}

/** The models of a limit of one model in words ("Fable", "Fable and Opus"), '' for a limit of the whole provider. */
export const limitModelNames = (l) => markModels(l).map((f) => f.charAt(0).toUpperCase() + f.slice(1)).join(' and ');

/**
 * Profiles that are at their limit right now: { name: { at, until, reason, text, model? } }. Expired entries are dropped.
 * `model`: only the marks that hold work on that model (holdsModel); without it every mark, as for work of a model not
 * known. A mark of one model carries `model` (its families, comma-separated), also one an older version wrote.
 */
export function limitedProfiles(now = Date.now(), model = '') {
  const out = {};
  for (const [name, l] of Object.entries(readLimits())) {
    // A refused sign-in's pause ends as its token is renewed: it was about the token it names (routerstate.mjs authGone).
    // A mark an older version wrote for a busy gateway's refusal is no limit (providers/table.mjs busyText): dropped.
    if (!(l && Number.isFinite(l.until) && l.until > now && !(l.reason === 'auth' && authGone(name, l)) && !busyText(l.text))) continue;
    if (!holdsModel(l, model)) continue;
    const fams = markModels(l);
    const { model: _, ...rest } = l;
    out[name] = fams.length ? { ...rest, model: fams.join(',') } : rest;
  }
  return out;
}

/**
 * Profiles that cannot take work now: the ones at their limit and, as the same kind of unusable, those Claude refused
 * the sign-in of, until the token is renewed. Every chooser reads this list so that none moves onto them; a refused
 * sign-in is not a limit, so what shows or counts limits reads limitedProfiles ("needs a sign-in" is the provider page's).
 * `model`: the model of the work, as for limitedProfiles (a refused sign-in holds every model).
 */
export function unavailableProfiles(now = Date.now(), model = '') {
  const out = limitedProfiles(now, model);
  // A provider Claude refused the sign-in of is as unusable as one at its limit, until its token is renewed: every
  // chooser reads this one list, so none moves onto it ("needs a sign-in" is shown by the provider's own page).
  for (const name of Object.keys(refusedAll())) {
    const r = !(name in out) && stillRefused(name, now);
    if (r) out[name] = { until: r.at + 12 * 3600_000, at: r.at, reason: 'auth', text: r.text || '' };
  }
  return out;
}

/**
 * Remember that `name` reached its limit. `until` (epoch ms) is when it is usable again; when it is not known the
 * cooldown from the settings applies. `text` is the line Claude Code showed, for display. A limit of one model (its
 * words name the family, limits.mjs limitFamily) is kept as that, with `model`; one of another family while the first
 * still holds is added to it, until the later of the two ends (one mark per provider).
 */
export function markLimited(name, { until = null, reason = 'limit', text = '', tag = null } = {}, now = Date.now()) {
  if (!validName(name)) return null;
  const about = reason === 'auth' ? tag || fileTag(name) : ''; // a refused sign-in names the token it refused (by its tag)
  const good = Number.isFinite(until) && until > now && until < now + 8 * 24 * 3600 * 1000;
  const all = limitedProfiles(now);
  const family = reason === 'auth' ? null : limitFamily(String(text || ''));
  const before = family && all[name] ? markModels(all[name]) : [];
  const also = before.length && !before.includes(family) ? all[name] : null;
  const end = good ? until : now + getAutoSwitch().cooldownMinutes * 60_000;
  const entry = {
    at: now,
    until: also ? Math.max(end, also.until) : end,
    reason: String(reason).slice(0, 40),
    text: String(text || '').slice(0, 300),
    exact: also ? good && also.exact !== false : good, // false: the end is our estimate, not what Claude Code said
    ...(family ? { model: (also ? [...before, family] : [family]).join(',') } : {}),
    ...(about ? { tag: about } : {}),
  };
  writeLimits({ ...all, [name]: entry });
  return entry;
}

export function clearLimited(name) {
  const all = limitedProfiles();
  if (!(name in all)) return false;
  delete all[name];
  writeLimits(all);
  return true;
}

// ---- choosing ----

/**
 * The order Auto mode really uses: providers that exist, without one billed by use (a pay-per-use key, a sign-in on a
 * Console account's key) unless the owner allows them. The router serves from it and every move at a limit picks from it.
 */
export function usableOrder() {
  return splitOrder().usable;
}

/**
 * The providers of the order that exist and serve Claude Code but are left out of usableOrder only because they are
 * billed by use while "Also use pay-per-use providers" is off. Empty while it is on. `names` asks the same of other
 * names than the order's: the router asks it of the provider a running Auto session runs as (its "/as/<name>"),
 * which turning the switch off takes out of the order.
 */
export function billedOutOfOrder(names) {
  return splitOrder(names).billed;
}

/**
 * Why each provider of the order is left out of usableOrder, read only: [{ name, why }], in the order's order, with
 * why 'missing' (no provider of that name any more), 'tools' (it does not serve Claude Code) or 'billed' (billed by
 * use while "Also use pay-per-use providers" is off). Empty for an empty order and when every provider takes part.
 * `accounts` ({ profiles, autoSwitch } as the dashboard lists them, perhaps another computer's) asks the same of that
 * list: its `tools` and its `paid` mark (a stored sign-in billed by use carries it there) stand in for the files.
 */
export function leftOutOfOrder(accounts) {
  if (accounts && typeof accounts === 'object') {
    const listed = Array.isArray(accounts.profiles) ? accounts.profiles : [];
    const as = accounts.autoSwitch || {};
    return [...new Set(Array.isArray(as.order) ? as.order : [])].map((name) => {
      const p = listed.find((x) => x && x.name === name && !x.virtual);
      const why = !p ? 'missing' : Array.isArray(p.tools) && !p.tools.includes('claude') ? 'tools' : as.payPerUse === false && p.paid === true ? 'billed' : null;
      return why ? { name, why, ...(p && p.label ? { label: p.label } : {}) } : null;
    }).filter(Boolean);
  }
  const profiles = listProfiles();
  const paid = paidNames(profiles);
  const as = getAutoSwitch();
  return as.order.map((name) => {
    const p = profiles.find((x) => x.name === name);
    const why = !p ? 'missing' : !servesTools(p).includes('claude') ? 'tools' : !as.payPerUse && paid.has(name) ? 'billed' : null;
    return why ? { name, why, ...(p && p.label ? { label: p.label } : {}) } : null;
  }).filter(Boolean);
}

// The one rule of both: a provider of the order takes part when it exists and serves Claude Code (Auto mode moves
// Claude Code sessions), unless it is billed by use while the switch is off.
function splitOrder(names) {
  const profiles = listProfiles();
  const known = new Set(profiles.filter((p) => servesTools(p).includes('claude')).map((p) => p.name));
  const paid = paidNames(profiles);
  const as = getAutoSwitch();
  // This computer's own order, then the rows of the main computer's Auto order (src/hubprov/rows.mjs): one rule.
  const base = Array.isArray(names) ? names : [...as.order, ...hubRows.autoNames().filter((n) => !as.order.includes(n))];
  const inOrder = base.filter((n) => known.has(n));
  const left = (n) => !as.payPerUse && paid.has(n);
  return { usable: inOrder.filter((n) => !left(n)), billed: inOrder.filter(left) };
}

/**
 * The profile to continue on when `current` is at its limit: the next one in the order after `current` (going
 * round), skipping profiles that are themselves at their limit. null when there is none. `model`: the model of the
 * work (a provider at the limit of another model takes it, unavailableProfiles).
 */
export function nextProfile(current, now = Date.now(), model = '') {
  const order = usableOrder();
  if (!order.length) return null;
  const limited = unavailableProfiles(now, model);
  const i = order.indexOf(current);
  const ring = i < 0 ? order : [...order.slice(i + 1), ...order.slice(0, i)];
  return ring.find((n) => n !== current && !(n in limited)) || null;
}

/** A profile that comes before `current` in the order and is not at its limit (for work on `model`), or null. */
export function preferredAvailable(current, now = Date.now(), model = '') {
  const order = usableOrder();
  const i = order.indexOf(current);
  if (i <= 0) return null;
  const limited = unavailableProfiles(now, model);
  return order.slice(0, i).find((n) => !(n in limited)) || null;
}

// ---- why the provider in use was chosen (design E: what a person sees) ----

const localTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const localDay = (ms) => new Date(ms).toLocaleDateString('en-US', { weekday: 'short' });
const MODE_WORDS = { chooses: 'Hoprig chooses', order: 'My order' };

// The facts choose() wants, from the files this computer keeps: the order, the usage figures, the limit marks, the
// speed the router saw, and the tier each provider really serves for the work a chat or a session usually is (writing
// code: whyModels below, src/models/tiers.mjs servedTier).
function whyFacts(now, as) {
  const profiles = listProfiles();
  const usage = profileUsage(now);
  const limited = unavailableProfiles(now, whyModel()); // a refused sign-in is marked as refused below, not as a limit
  const speed = speedVerdicts(now);
  const providers = [];
  for (const name of as.order) {
    const p = profiles.find((x) => x.name === name);
    if (!p) continue;
    const f = providerFacts(p);
    const l = limited[name];
    const u = usage[name] || {};
    const left = (w) => (w && Number.isFinite(w.pct) ? { left: Math.max(0, 100 - w.pct), ...(Number.isFinite(w.resetsAt) ? { resetsAt: w.resetsAt } : {}) } : undefined);
    const windows = {};
    if (left(u.fiveHour)) windows.fiveHour = left(u.fiveHour);
    if (left(u.week)) windows.week = left(u.week);
    const s = speed[name];
    providers.push({
      id: name,
      name: p.label || name,
      billing: billed(p) ? 'use' : 'plan',
      subscription: p.kind === 'login' || p.kind === 'subscription',
      servesClaudeCode: servesTools(p).includes('claude'),
      signedIn: f.signedIn !== false,
      signInRefused: Boolean(l && l.reason === 'auth'),
      atLimit: Boolean(l && l.reason !== 'auth'),
      ...(l && l.reason !== 'auth' ? { limitUntil: l.until } : {}),
      refusals5m: s && s.verdict === 'refusing' ? 3 : 0,
      models: whyModels(p),
      windows,
      ...(s && s.verdict !== 'refusing' ? { speed: { medianFirstByteMs: s.seconds * 1000, samples: 3 } } : {}),
    });
  }
  return providers;
}

/**
 * Why the provider a new piece of work would get was chosen, in the person's words:
 * { mode, chosen (a name or null), sentence ('' with no order), left_out: [{ name, reason }] }. The same words in
 * the Providers page and `hoprig auto status`. Hoprig chooses: choose() by room, speed and the order; My order: the
 * first provider of the order that may take work. `now`, `fmtTime`, `fmtDay` are for tests.
 */
export function autoWhy({ now = Date.now(), fmtTime = localTime, fmtDay = localDay } = {}) {
  const as = getAutoSwitch();
  const providers = whyFacts(now, as);
  const out = { mode: as.mode, chosen: null, sentence: '', left_out: [] };
  if (!providers.length) return out;
  const r = choose({ now, providers, fmtTime, fmtDay }, { tier: whyKind().tier, paidOn: as.payPerUse === true });
  const limited = unavailableProfiles(now, whyModel());
  const names = usableOrder().filter((n) => providers.some((p) => p.id === n));
  // Hoprig chooses, and its rule names nobody only because the first provider that is free serves a weaker model than
  // the work asks for: the router and a start then go by the order alone (router.mjs autoIdentityChosen, router/sticky.mjs
  // decide), so the sentence is the one of the order. It never says nobody can take work that is taken.
  const free = names.find((n) => !(n in limited));
  const byOrder = !r.chosen && !r.fallback && free !== undefined && (r.filtered.find((f) => f.id === free) || {}).code === 'tier';
  if (as.mode !== 'order' && byOrder) {
    // A start asks with no model (router.mjs autoIdentityChosen): the same rule without the tier names the provider it
    // takes, by room where the limits are known. The sentence names that one, and says its weaker model.
    const r2 = choose({ now, providers, fmtTime, fmtDay }, { paidOn: as.payPerUse === true });
    const p2 = r2.chosen ? providers.find((p) => p.id === r2.chosen.id) : null;
    if (p2 && (r2.how === 'score' || p2.id !== free)) {
      out.left_out = r2.filtered.map((f) => ({ name: f.name, reason: f.reason }));
      out.chosen = p2.name;
      out.sentence = `${r2.sentence}${belowWork(p2) ? ` ${weakerLine(KINDS.names[whyKind().tier])}` : ''}`;
      return out;
    }
  }
  if (as.mode !== 'order' && !byOrder) {
    out.left_out = r.filtered.map((f) => ({ name: f.name, reason: f.reason }));
    out.chosen = r.chosen ? r.chosen.name : r.fallback ? r.fallback.name : null;
    out.sentence = r.sentence;
    return out;
  }
  // My order: the rule of autoIdentity and of the router's pick, nothing else: the first provider of the order that is
  // not at its limit (or refused its sign-in). Room, speed and refusals are not read.
  const said = (n) => {
    const p = providers.find((x) => x.id === n);
    const f = r.filtered.find((x) => x.id === n);
    const refused = limited[n].reason === 'auth';
    return { name: p.name, refused, reason: f ? f.reason : refused ? `${p.name}'s sign-in was refused.` : `${p.name} is at its limit${limited[n].until ? ` until ${fmtTime(limited[n].until)}` : ''}.`, until: limited[n].until };
  };
  const held = names.filter((n) => n in limited).map(said);
  out.left_out = held.map((x) => ({ name: x.name, reason: x.reason }));
  const first = names.find((n) => !(n in limited));
  const pick = first ? providers.find((p) => p.id === first) : null;
  out.chosen = pick ? pick.name : null;
  if (!pick) {
    out.sentence = `No provider can take this work now.${held.length ? ` ${held.map((x) => x.reason).join(' ')}` : ''}`;
    return out;
  }
  const before = names.slice(0, names.indexOf(first)).map(said);
  const limits = before.filter((x) => !x.refused && x.until);
  const list = limits.map((x) => x.name);
  const text = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list.join('');
  const untils = limits.map((x) => fmtTime(x.until)).join(' and ');
  const skipped = before.filter((x) => x.refused).map((x) => x.name);
  const skip = skipped.length ? ` ${skipped.join(' and ')} ${skipped.length > 1 ? 'were' : 'was'} skipped: the sign-in was refused.` : '';
  out.sentence = limits.length ? `${pick.name}: next in your order; ${text} ${limits.length > 1 ? 'are' : 'is'} at ${limits.length > 1 ? 'their limits' : 'its limit'} until ${untils}.${skip}` : skipped.length ? `${pick.name}: next in your order.${skip}` : `${pick.name}: first in your order.`;
  // A provider under the work's tier takes the work: said, with what to do where the order is his own (never a weaker
  // model silently).
  if (belowWork(pick)) out.sentence += ` ${as.mode === 'order' ? orderWordLine(KINDS.names[whyKind().tier]) : weakerLine(KINDS.names[whyKind().tier])}`;
  return out;
}

/** The lines of `hoprig auto status` about the choice: the mode, the sentence, and each provider left out with its reason. */
export function autoStatusLines(o = {}) {
  const as = getAutoSwitch();
  if (!as.enabled) return ['Auto mode: off'];
  const why = autoWhy(o);
  const lines = [`Auto mode: on, ${MODE_WORDS[as.mode]}`];
  if (why.sentence) lines.push(`Now:       ${why.sentence}`);
  for (const l of why.left_out) lines.push(`Left out:  ${l.reason}`);
  return lines;
}

// ---- reading "resets 5pm (Europe/Berlin)" ----

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// The wall-clock parts of the instant `ms` in time zone `tz`.
function partsIn(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month) - 1, d: Number(p.day), h: Number(p.hour), mi: Number(p.minute) };
}

// The instant at which the clock in `tz` shows the given wall-clock time.
function instantOf({ y, mo, d, h, mi }, tz) {
  let guess = Date.UTC(y, mo, d, h, mi);
  for (let i = 0; i < 3; i++) {
    const p = partsIn(guess, tz);
    const shown = Date.UTC(p.y, p.mo, p.d, p.h, p.mi);
    const diff = Date.UTC(y, mo, d, h, mi) - shown;
    if (!diff) break;
    guess += diff;
  }
  return guess;
}

/**
 * When a limit message says it resets, as epoch ms; null when the text does not say or cannot be read. Handles the
 * forms Claude Code prints: "resets 5pm", "resets 5:30pm (Europe/Berlin)", "resets at 9am", "resets Nov 18, 9am (UTC)".
 */
export function parseResets(text, now = Date.now()) {
  if (typeof text !== 'string') return null;
  const m = /resets\s+(?:at\s+)?(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s*\(([^)]{1,60})\))?/i.exec(text);
  if (!m) return null;
  let tz = m[6] ? m[6].trim() : Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  let h = Number(m[3]) % 12;
  if (m[5].toLowerCase() === 'pm') h += 12;
  const mi = m[4] ? Number(m[4]) : 0;
  if (Number(m[3]) < 1 || Number(m[3]) > 12 || mi > 59) return null;
  const today = partsIn(now, tz);
  if (m[1]) {
    const mo = MONTHS.indexOf(m[1].toLowerCase());
    const d = Number(m[2]);
    if (mo < 0 || d < 1 || d > 31) return null;
    let t = instantOf({ y: today.y, mo, d, h, mi }, tz);
    if (t < now - 24 * 3600 * 1000) t = instantOf({ y: today.y + 1, mo, d, h, mi }, tz); // "Jan 2" read in December
    return t > now ? t : null;
  }
  let t = instantOf({ y: today.y, mo: today.mo, d: today.d, h, mi }, tz);
  if (t <= now) t = instantOf({ y: today.y, mo: today.mo, d: today.d + 1, h, mi }, tz);
  return t;
}

// ---- the tier of the work the sentence is about (design E, E7) ----

// A chat or a session is writing code most of the time: the sentence of the Providers page and of `hoprig auto status` is
// about that kind's tier (Opus), by the model each provider really sends for it (its map and its last check).
// Read when asked, not when the module loads (the modules of the models and of the router load each other).
const whyKind = () => KINDS.kinds.find((k) => k.id === 'coder');
// The model of that work ("Opus"): a provider at the limit of another model (Fable) still takes it.
const whyModel = () => KINDS.names[whyKind().tier];
function whyModels(p) {
  const s = servedTier(KINDS.names[whyKind().tier].toLowerCase(), p, { check: lastChecks()[p.name] });
  return s ? { [s.tier]: s.model } : {};
}
const belowWork = (p) => !Object.keys(p.models || {}).some((t) => TIERS.indexOf(t) >= TIERS.indexOf(whyKind().tier));

/** The provider that takes the work serves a weaker model than the work asks for: what that means, in plain words. */
const weakerLine = (tierName) => `It has no model as strong as ${tierName}, so work runs on a weaker model there.`;
/** My order with such a provider first: the same line, and what to do about it (the order is his own). */
export const orderWordLine = (tierName) => `${weakerLine(tierName)} To change that, move another provider to the top.`;
