// "Say how to work, in the chat": what the owner said (the fields of the tool set_up, src/chat/setupmcp.mjs) checked
// again from the dashboard's own facts and turned into a plan: what changes at once, what waits for the reply's end
// (a new start of the chat's process), what asks the owner on a card first (money, or more may run), or the one
// sentence that refuses it. Pure: the facts are handed in (src/chat/setupdoor.mjs gathers them), nothing is read here.
//
// facts: { chat: { profile, model, effort, ultracode, permissionMode, lead }, profiles: [{ name, label, tools, billed }],
//   ids(name) → [model id] (its list as known), problem(name, id) → null | why (catalog.mjs modelProblem),
//   tiers(name) → { fast, strong, strongest, top } (tiers.mjs pickTiers), auto: { enabled, order, payPerUse },
//   defaults (Settings → New sessions), caps: { model, effort, mode } (what the engine changes in a running process),
//   helperTiers(name) (the same for the helpers: the list without bare family names), helpersRefused(label) (the sentence of a provider that cannot take helpers: src/router/via.mjs) }; a profile with
//   signin: true is a Claude sign-in, which never takes helpers (one Claude Code process has one sign-in).

export const FIELDS = ['scope', 'lead_provider', 'lead_model', 'lead_effort', 'lead_on', 'helpers_provider', 'helpers_models', 'ultracode', 'permission_mode', 'auto_on', 'auto_order', 'go_on'];
export const WORDS = ['fast', 'strong', 'strongest', 'top'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const TOOL_MODES = ['plan', 'manual', 'acceptEdits'];
const KINDS = ['coder', 'runner', 'thinker']; // the helpers' kinds, in the order the line names them
const KIND_WORDS = { coder: 'code', runner: 'running', thinker: 'hard thinking' };
// How much a mode lets run without asking: a closed table (a mode not in it counts as Manual).
const RANK = { plan: 0, manual: 1, dontAsk: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4, allowEverything: 5 };
const rank = (m) => (m in RANK ? RANK[m] : 1);
// The mode chip's words (web/chat/words.js MODE).
export const CHIP = { manual: 'Manual', acceptEdits: 'Accept edits', plan: 'Plan', auto: 'Auto', dontAsk: 'Don\'t ask', bypassPermissions: 'Bypass permissions', allowEverything: 'Allow everything' };
const chip = (m) => CHIP[m] || CHIP.manual;
const AUTO = 'auto';

export const SAY = Object.freeze({
  SCOPE: 'Say scope: "chat" for this chat, or "default" for every new chat.',
  MODE: 'Bypass permissions, Allow everything and every other mode are chosen on the page only: the mode button under the message box.',
  MORE_NEW: 'The permission mode of new sessions lets more run only from Settings → New sessions.',
  ULTRA_NEW: 'Ultracode is turned on in a chat, not for new chats.',
  OWNER: 'Only the owner\'s own message can change the set-up.',
  PAID: 'set_up does not turn pay-per-use providers on: config does (act auto-mode, value { pay_per_use: true }, on his card).',
  SAME: 'Nothing to change: this is the set-up already.',
  HELPERS_NEED_LEAD: 'Helpers are Lead model\'s: turn Lead model on first.',
  HELPERS_KINDS: 'helpers_models names runner, coder and thinker only.',
  HELPERS_WHOSE: 'Say helpers_provider with helpers_models: the provider whose models they are.',
  HELPERS_AUTO: 'Auto mode cannot run helpers: name one API key or gateway provider.',
  AUTO_ORDER: 'Auto mode is not a provider of its own order.',
  EFFORT: 'The effort is one of low, medium, high, xhigh, max, or default.',
  ORDER: 'auto_order is a list of 1 to 10 provider names.',
});
const first8 = (ids) => ids.slice(0, 8).join(', ');

class Refused extends Error {}
const no = (text) => {
  throw new Refused(text);
};

/**
 * The plan of one said change. → { read: true } (no field: the call reads), or { refused: sentence }, or { refused:
 * null, now: [key], later: [key], card: [reason] | null, before: { chat?, default?, auto? }, chat, defaults, auto, parts:
 * [{ scope, text }], words } (keys: 'chat.profile' … 'chat.mode', 'default.model' …, 'auto.enabled', 'auto.order').
 */
export function planSetup(wanted, facts) {
  try {
    return plan(wanted && typeof wanted === 'object' && !Array.isArray(wanted) ? wanted : {}, facts);
  } catch (e) {
    if (e instanceof Refused) return { refused: e.message };
    throw e;
  }
}

function plan(w, f) {
  if ('pay_per_use' in w) no(SAY.PAID);
  for (const k of Object.keys(w)) if (!FIELDS.includes(k)) no(`"${String(k).slice(0, 40)}" is not a field of set_up. Its fields: ${FIELDS.join(', ')}.`);
  const has = (k) => w[k] !== undefined;
  const scoped = ['lead_provider', 'lead_model', 'lead_effort', 'lead_on', 'helpers_provider', 'helpers_models', 'ultracode', 'permission_mode'].filter(has);
  if (!scoped.length && !has('auto_on') && !has('auto_order')) return { read: true };
  if (scoped.length && w.scope !== 'chat' && w.scope !== 'default') no(SAY.SCOPE);
  if (has('scope') && w.scope !== 'chat' && w.scope !== 'default') no(SAY.SCOPE);
  for (const k of ['lead_on', 'ultracode', 'auto_on', 'go_on']) if (has(k) && typeof w[k] !== 'boolean') no(`${k} is true or false.`);

  const served = f.profiles.filter((p) => Array.isArray(p.tools) && p.tools.includes('claude'));
  const provider = (x) => {
    const s = String(x).trim().toLowerCase();
    const p = f.profiles.find((q) => q.name.toLowerCase() === s) || f.profiles.find((q) => String(q.label || '').toLowerCase() === s);
    if (!p) no(`There is no provider "${String(x).slice(0, 40)}". Yours: ${served.map((q) => q.label || q.name).join(', ')}.`);
    if (!served.includes(p)) no(`${p.label || p.name} does not serve Claude Code.`);
    return p;
  };
  const byName = (n) => f.profiles.find((p) => p.name === n) || { name: n, label: n, billed: false };
  const label = (n) => byName(n).label || n;
  // A model on provider `name`: a word is that provider's own model of the tier, 'default' none (its own default).
  // A helper's word comes from that provider's list without the bare family names (f.helperTiers: as lead.mjs picks
  // the helpers' models; the router knows only the ids the list gives).
  const modelOn = (name, x, tiers = f.tiers) => {
    if (x === 'default') return null;
    if (typeof x !== 'string' || !x) no('lead_model is a model id or one of fast, strong, strongest, top, default.');
    if (WORDS.includes(x)) {
      const t = tiers(name) || {};
      if (!t[x]) no(`${label(name)} names no ${x} model. It lists: ${first8(f.ids(name))}.`);
      return t[x];
    }
    if (f.problem(name, x)) no(`${label(name)} does not list the model "${x.slice(0, 120)}". It lists: ${first8(f.ids(name))}.`);
    return x;
  };
  const effort = () => {
    if (w.lead_effort === 'default') return null;
    if (!EFFORTS.includes(w.lead_effort)) no(SAY.EFFORT);
    return w.lead_effort;
  };
  if (has('permission_mode') && !TOOL_MODES.includes(w.permission_mode)) no(SAY.MODE);
  // "Helpers run on" (src/models/helpers.mjs): null is the lead's own provider. `lead` is the lead's provider after the
  // change, `cur` the helpers now. → the new value (undefined: not said).
  const helpersOn = (lead, cur) => {
    if (!has('helpers_provider') && !has('helpers_models')) return undefined;
    if (has('lead_on') && w.lead_on === false) no(SAY.HELPERS_NEED_LEAD);
    let name = cur ? cur.provider : null;
    if (has('helpers_provider')) name = w.helpers_provider === 'same' ? null : provider(w.helpers_provider).name;
    else if (!name) no(SAY.HELPERS_WHOSE);
    // The lead's own provider: its helpers run in the chat's own process, so only models said for them change anything
    // (helpers.mjs cleanHelpers), and a sign-in takes them as it takes the lead.
    const own = !name || name === lead;
    if (own && !has('helpers_models')) return null;
    if (own) name = lead;
    if (name === AUTO) no(SAY.HELPERS_AUTO);
    if (!own && byName(name).signin === true) no(f.helpersRefused(label(name)));
    const models = cur && cur.provider === name && cur.models ? { ...cur.models } : {};
    if (has('helpers_models')) {
      const m = w.helpers_models;
      if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).some((k) => !KINDS.includes(k))) no(SAY.HELPERS_KINDS);
      for (const k of KINDS) {
        if (m[k] === undefined) continue;
        const id = modelOn(name, m[k], own ? f.tiers : f.helperTiers || f.tiers);
        if (id) models[k] = id;
        else delete models[k];
      }
    }
    if (own && !Object.keys(models).length) return null;
    return { provider: name, ...(Object.keys(models).length ? { models: Object.fromEntries(KINDS.filter((k) => models[k]).map((k) => [k, models[k]])) } : {}) };
  };
  const helpersText = (v, lead) => (v ? `helpers on ${label(v.provider)}${v.models ? ` (${KINDS.filter((k) => v.models[k]).map((k) => `${KIND_WORDS[k]}: ${v.models[k]}`).join(', ')})` : ''}` : `helpers on ${label(lead)}`);
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  const out = { refused: null, now: [], later: [], card: [], before: {}, chat: {}, defaults: {}, auto: {}, parts: [] };
  const part = (scope, text) => out.parts.push({ scope, text });
  const auto = { enabled: f.auto.enabled === true, order: [...(f.auto.order || [])], payPerUse: f.auto.payPerUse === true };
  const next = { ...auto, order: [...auto.order] };
  let firstWords = null;

  if (w.scope === 'chat' && scoped.length) {
    const c = f.chat;
    const before = {};
    const set = (k, v, from) => {
      if (v === from) return false;
      out.chat[k] = v;
      before[k] = from === undefined ? null : from;
      return true;
    };
    const prov = has('lead_provider') ? provider(w.lead_provider).name : c.profile;
    const moved = set('profile', prov, c.profile);
    if (has('lead_model')) set('model', modelOn(prov, w.lead_model), c.model ?? null);
    else if (moved && c.model && f.problem(prov, c.model)) no(`${label(prov)} does not list the model "${c.model}". It lists: ${first8(f.ids(prov))}.`);
    if (has('lead_effort')) set('effort', effort(), c.effort ?? null);
    if (has('lead_on')) set('lead', w.lead_on, c.lead === true);
    if (has('ultracode')) set('ultracode', w.ultracode, c.ultracode === true);
    if (has('permission_mode')) set('mode', w.permission_mode, c.permissionMode || 'manual');
    const helpers = helpersOn(prov, c.helpers || null);
    if (helpers !== undefined && !same(helpers, c.helpers)) {
      out.chat.helpers = helpers;
      before.helpers = c.helpers || null;
      if (helpers && c.lead !== true && out.chat.lead !== true) set('lead', true, false); // helpers are Lead's: it goes on with them
    }
    const billed = byName(prov).billed === true;
    const hp = out.chat.helpers ? out.chat.helpers.provider : null;
    const helpersBilled = !!hp && byName(hp).billed === true;
    if (helpersBilled && hp !== prov && !(c.helpers && c.helpers.provider === hp)) out.card.push(`${label(hp)} is billed by use: every request there is paid per token.`);
    if (moved && billed) out.card.push(`${label(prov)} is billed by use: every request there is paid per token.`);
    if (out.chat.lead === true && (billed || (helpersBilled && c.helpers && c.helpers.provider === hp))) out.card.push(`Lead model costs 3 to 6 times the tokens, and ${label(billed ? prov : hp)} is billed by use.`);
    if (out.chat.ultracode === true && billed) out.card.push(`Ultracode starts many agents, and ${label(prov)} is billed by use.`);
    if (out.chat.mode && rank(out.chat.mode) > rank(c.permissionMode || 'manual')) out.card.push(`${chip(out.chat.mode)} lets more run without asking than ${chip(c.permissionMode || 'manual')}.`);
    const live = { model: f.caps.model, effort: f.caps.effort, mode: f.caps.mode, ultracode: out.chat.ultracode === false };
    for (const k of ['profile', 'model', 'effort', 'lead', 'helpers', 'ultracode', 'mode']) {
      if (!(k in out.chat)) continue;
      (!moved && live[k] ? out.now : out.later).push(`chat.${k}`);
    }
    const texts = {
      profile: (v) => `provider ${label(v)}`, model: (v) => `model ${v || 'default'}`, effort: (v) => `effort ${v || 'default'}`,
      lead: (v) => (v ? 'Lead model on' : 'Lead model off'), helpers: (v) => helpersText(v, prov), ultracode: (v) => (v ? 'Ultracode on' : 'Ultracode off'), mode: (v) => `permission mode ${chip(v)}`,
    };
    for (const k of Object.keys(texts)) if (k in out.chat) part('chat', texts[k](out.chat[k]));
    if (Object.keys(before).length) out.before.chat = before;
  }

  if (w.scope === 'default' && scoped.length) {
    const d = f.defaults || {};
    if (has('ultracode')) no(SAY.ULTRA_NEW);
    if (has('permission_mode') && rank(w.permission_mode) > rank(d.permissionMode || 'manual')) no(SAY.MORE_NEW);
    if (has('auto_on')) next.enabled = w.auto_on;
    let prov = null;
    if (has('lead_provider')) {
      const p = provider(w.lead_provider);
      if (p.name === AUTO) next.enabled = true;
      else {
        if (p.billed === true && !next.payPerUse && !auto.order.includes(p.name)) no(SAY.PAID);
        if (p.billed === true && auto.order[0] !== p.name) out.card.push(`${label(p.name)} is billed by use: every request there is paid per token.`);
        next.order = [p.name, ...next.order.filter((n) => n !== p.name)];
        prov = p.name;
      }
    }
    // The provider a new chat starts on, after this change: the one said, Auto mode while it is on, else the order's first.
    const home = prov || (next.enabled ? AUTO : next.order[0]) || f.chat.profile;
    const before = {};
    const set = (k, v) => {
      const from = d[k] ?? (k === 'lead' ? false : null);
      if (same(v, from)) return;
      out.defaults[k] = v;
      before[k] = d[k] ?? null;
    };
    if (has('lead_model')) set('model', modelOn(home, w.lead_model));
    if (has('lead_effort')) set('effort', effort());
    if (has('lead_on')) set('lead', w.lead_on);
    if (has('permission_mode')) set('permissionMode', w.permission_mode);
    const helpers = helpersOn(home, d.helpers || null);
    if (helpers !== undefined) {
      set('helpers', helpers);
      if (helpers && d.lead !== true) set('lead', true);
      const hp = helpers ? helpers.provider : null;
      if (hp && hp !== home && byName(hp).billed === true && !(d.helpers && d.helpers.provider === hp)) out.card.push(`${label(hp)} is billed by use: every request there is paid per token.`);
    }
    if (out.defaults.lead === true && byName(home).billed === true) out.card.push(`Lead model costs 3 to 6 times the tokens, and ${label(home)} is billed by use.`);
    const texts = { model: (v) => `model ${v || 'default'}`, effort: (v) => `effort ${v || 'default'}`, lead: (v) => (v ? 'Lead model on' : 'Lead model off'), helpers: (v) => helpersText(v, home), permissionMode: (v) => `permission mode ${chip(v)}` };
    for (const k of Object.keys(texts)) if (k in out.defaults) {
      out.now.push(`default.${k}`);
      part('default', texts[k](out.defaults[k]));
    }
    if (Object.keys(before).length) out.before.default = before;
    if (prov && next.order.join() !== auto.order.join()) firstWords = `${label(prov)} is now first in your order: ${next.enabled ? 'with Auto mode on, a new chat starts on it while it is free.' : 'with Auto mode off, a new chat starts on it where the folder has no provider of its own yet.'}`;
  } else if (has('auto_on')) next.enabled = w.auto_on;

  if (has('auto_order')) {
    const list = w.auto_order;
    if (!Array.isArray(list) || !list.length || list.length > 10) no(SAY.ORDER);
    const names = [...new Set(list.map((x) => provider(x).name))];
    if (names.includes(AUTO)) no(SAY.AUTO_ORDER);
    if (!next.payPerUse && names.some((n) => byName(n).billed === true && !auto.order.includes(n))) no(SAY.PAID);
    next.order = names;
  }
  // Auto mode, and what it would use: a provider billed by use it would use now and did not use before asks first.
  const used = (a) => (a.enabled ? a.order.filter((n) => byName(n).tools?.includes('claude') && (a.payPerUse || byName(n).billed !== true)) : []);
  const was = used(auto);
  for (const n of used(next)) if (byName(n).billed === true && !was.includes(n)) out.card.push(`Auto mode would then use ${label(n)}, which is billed by use.`);
  // New chats start on the first usable provider of the order, and a chat on Auto does too: one billed by use that
  // becomes first, or a chat moved to Auto while it is first, asks as a provider billed by use said by name does.
  const firstOf = (a) => a.order.find((n) => byName(n).tools?.includes('claude') && (a.payPerUse || byName(n).billed !== true)) || null;
  const firstNext = firstOf(next);
  const paidCard = (n) => `${label(n)} is billed by use: every request there is paid per token.`;
  if (firstNext && byName(firstNext).billed === true && firstNext !== firstOf(auto)) out.card.push(paidCard(firstNext));
  if (out.chat.profile === AUTO && firstNext && byName(firstNext).billed === true) out.card.push(paidCard(firstNext));
  const beforeAuto = {};
  if (next.enabled !== auto.enabled) {
    out.auto.enabled = next.enabled;
    beforeAuto.enabled = auto.enabled;
    out.now.push('auto.enabled');
    part('computer', next.enabled ? 'Auto mode on' : 'Auto mode off');
  }
  if (next.order.join() !== auto.order.join()) {
    out.auto.order = next.order;
    beforeAuto.order = auto.order;
    out.now.push('auto.order');
    out.orderText = `order ${next.order.map(label).join(' → ')}`;
    if (!firstWords) part('computer', out.orderText);
  }
  if (Object.keys(beforeAuto).length) out.before.auto = beforeAuto;

  if (!out.parts.length && !firstWords) no(SAY.SAME);
  out.card = out.card.length ? [...new Set(out.card)] : null; // one reason said once
  out.firstWords = firstWords;
  out.words = wordsOf(out.parts, firstWords);
  return out;
}

const HEAD = { chat: 'Changed for this chat', default: 'Changed for every new chat', computer: 'Changed for this computer' };
function wordsOf(parts, firstWords) {
  const lines = Object.keys(HEAD).map((s) => [s, parts.filter((p) => p.scope === s).map((p) => p.text)]).filter(([, t]) => t.length).map(([s, t]) => `${HEAD[s]}: ${t.join(' · ')}.`);
  return [...lines, ...(firstWords ? [firstWords] : [])].join(' ');
}

const ASK_HEAD = { chat: 'For this chat', default: 'For every new chat', computer: 'For this computer' };
/** The card's lines: what WOULD change, one line per scope (never said as changed before the owner's tap). */
export function askLines(p) {
  const parts = [...p.parts, ...(p.firstWords && p.orderText ? [{ scope: 'computer', text: p.orderText }] : [])];
  return Object.keys(ASK_HEAD).map((sc) => [sc, parts.filter((x) => x.scope === sc).map((x) => x.text)]).filter(([, t]) => t.length).map(([sc, t]) => `${ASK_HEAD[sc]}: ${t.join(' · ')}.`);
}

/** The line in the chat: the plan's words, and what it waits for (a new start: the next reply, or its background work). */
export function lineOf(p, { waits = false, work = false } = {}) {
  return `${p.words}${waits ? (work ? ' It starts when its background work has ended.' : ' It starts with the next reply.') : ''}`;
}
