// The choice of Auto (design E, section 2): ONE pure function. Every fact comes in as an argument; no file, no network,
// no clock of its own. Other lanes (the router, the launcher, the page) call it and show what it returns.
//
// choose(facts, need) -> result
//
// facts = {
//   now: number,                       // milliseconds, from the caller's clock
//   providers: Provider[],             // IN THE PERSON'S ORDER: the array order is the Order of providers
//   fmtTime?: (ms) => string,          // "14:00" for the sentence; the default is UTC, callers pass their own zone
//   fmtDay?: (ms) => string,           // "Tue"; the default is UTC
// }
// Provider = {
//   id: string, name: string,          // name is what a person reads
//   company?: 'anthropic' | string,    // default 'anthropic'; any other company is "another company"
//   billing: 'plan' | 'use',           // plan (a subscription or a plan key) or billed for every use
//   subscription?: boolean,            // a Claude sign-in: only Claude Code itself may use it
//   servesClaudeCode?: boolean,        // default true
//   signedIn?: boolean,                // default true
//   signInRefused?: boolean,           // the sign-in was refused and its token has not changed since
//   atLimit?: boolean, limitUntil?: number,   // marked at its limit, and when it comes back (ms)
//   refusals5m?: number,               // refusals in the last 5 minutes (3 or more: refusing now)
//   models?: { fast?: string, strong?: string, strongest?: string, top?: string },  // the model it serves per tier, by its own map and check
//   windows?: { fiveHour?: { left: number, resetsAt?: number }, week?: { left: number, resetsAt?: number } },
//                                      // left is a percent 0 to 100; absent windows: no figures
//   speed?: { medianFirstByteMs: number, samples: number },
//   warm?: boolean,                    // its cache is warm for this conversation
// }
// need = {
//   tier: 'fast' | 'strong' | 'strongest' | 'top',  // the tier of the kind of work (src/models/tiers.mjs, kinds.json), or of the model chosen
//   tierName?: string,                 // how the sentence names that tier (default Haiku, Sonnet, Opus, Fable)
//   paidOn?: boolean,                  // "Also use pay-per-use providers" is on (default false)
//   byClaudeCode?: boolean,            // the work runs inside Claude Code itself (default true); a subscription is used by nothing else
//   reservePct?: number,               // least room (percent of the tightest window) to take work (default 10)
//   currentId?: string, running?: boolean,   // a running conversation and the provider it is on: the sentence says "Staying on"
// }
// result = {
//   chosen: { id, name, model, tier, class: 'plan' | 'use' } | null,
//   how: 'stay' | 'score' | 'order' | 'lower-tier' | 'none',
//   left: [{ id, name, class, score: number | null }],   // who may take the work, in the person's order
//   filtered: [{ id, name, code, reason, until? }],      // who was left out, each with its reason in plain words
//   lowerTier: boolean,                // the chosen one serves a model below the tier (only from the person's order)
//   sentence: string,                  // why, in the design's words
// }
export function choose(facts, need) {
  const now = facts.now;
  const fmtTime = facts.fmtTime || utcTime;
  const fmtDay = facts.fmtDay || utcDay;
  const reserve = Number.isFinite(need.reservePct) ? need.reservePct : DEFAULT_RESERVE;
  const wanted = TIER_RANK[need.tier];
  const tierName = need.tierName || TIER_NAME[need.tier] || 'the needed level';
  const all = (facts.providers || []).map((p, order) => ({ p, order, fails: failsOf(p, need, { now, reserve, wanted, tierName, fmtTime }) }));

  const filtered = [];
  const passing = [];
  for (const x of all) {
    if (x.fails.length === 0) passing.push(x);
    else filtered.push({ id: x.p.id, name: x.p.name, code: x.fails[0].code, reason: x.fails[0].reason, ...(x.fails[0].until ? { until: x.fails[0].until } : {}) });
  }
  const done = (chosen, how, left, sentence, lowerTier = false) => ({ chosen, how, left: left.map((x) => leftOf(x, now)), filtered, lowerTier, sentence });

  // A running conversation stays on its provider while that provider may still take work (its cache is warm there).
  if (need.running && need.currentId != null) {
    const cur = passing.find((x) => x.p.id === need.currentId);
    if (cur) return done(chosenOf(cur, wanted), 'stay', passing, stayingSentence(cur.p, now));
  }

  if (passing.length) {
    const plans = passing.filter((x) => x.p.billing !== 'use');
    const pool = plans.length ? plans : passing;
    const scored = pool.map((x) => ({ x, score: scoreOf(x.p, now) }));
    // Plans without figures cannot be compared: the person's order decides for the whole class.
    const comparable = plans.length > 0 && scored.every((s) => s.score !== null);
    let pick;
    let how = 'order';
    if (comparable) {
      const best = Math.max(...scored.map((s) => s.score));
      pick = scored.find((s) => s.score >= best - TIE_POINTS).x; // the first of the order inside the tie
      how = 'score';
    } else {
      pick = pool[0];
    }
    const sentence = plans.length
      ? comparable
        ? plainSentence(pick.p, now, fmtDay)
        : orderSentence(pick.p, pool, now)
      : restSentence(pick.p, filtered, fmtTime);
    return done(chosenOf(pick, wanted), how, passing, sentence);
  }

  // Nothing passed. The person's yes: a provider of his order that fails only the tier may take the work when every
  // Claude provider is out (at its limit, refused, signed out, refusing: not merely short of the reserve, and not merely
  // under the tier itself), and the sentence says so. Every other filter still holds for it.
  const claude = all.filter((x) => (x.p.company || 'anthropic') === 'anthropic');
  const onlyTier = all.filter((x) => x.fails.length === 1 && x.fails[0].code === 'tier' && (x.p.company || 'anthropic') !== 'anthropic');
  const out = (x) => x.fails.some((f) => f.code !== 'no-room' && f.code !== 'tier');
  if (onlyTier.length && claude.every(out)) {
    const plans = onlyTier.filter((x) => x.p.billing !== 'use');
    const pick = (plans.length ? plans : onlyTier)[0];
    const allLimit = claude.length > 0 && claude.every((x) => x.fails[0].code === 'limit');
    const sentence = `${allLimit ? 'Every Claude provider is at its limit' : 'No Claude provider can take this work now'}; carried on with ${pick.p.name}, which is below ${tierName}, because it is in your order.`;
    const kept = filtered.filter((f) => f.id !== pick.p.id);
    const r = done(chosenOf(pick, wanted), 'lower-tier', [pick], sentence, true);
    r.filtered = kept;
    return r;
  }

  // Every provider that may serve at all has less than the reserve of room left (nobody is at a limit or refused): the
  // router does not stop, it starts on the first subscription of the order, else the first provider. `fallback` names it
  // for the router and for the sentence alike, so that they cannot disagree.
  const room = all.filter((x) => x.fails.every((f) => f.code === 'no-room'));
  if (room.length && all.every((x) => x.fails.every((f) => f.code === 'no-room' || f.code === 'paid-off'))) {
    const pick = room.find((x) => x.p.subscription) || room[0];
    const r = done(null, 'reserve', [], `${pick.p.name}: first in your order; every provider is nearly at its limit.`);
    r.fallback = { id: pick.p.id, name: pick.p.name };
    return r;
  }
  const sentence = `No provider can take this work now.${filtered.length ? ` ${filtered.map((f) => f.reason).join(' ')}` : ''}`;
  return done(null, 'none', [], sentence);
}

const DEFAULT_RESERVE = 10;
const TIE_POINTS = 10;
const SLOW_MS = 5000;
const SLOW_SAMPLES = 3;
const DAY = 24 * 3600 * 1000;
const TIER_RANK = { fast: 0, strong: 1, strongest: 2, top: 3 };
const TIERS = ['fast', 'strong', 'strongest', 'top'];
const TIER_NAME = { fast: 'Haiku', strong: 'Sonnet', strongest: 'Opus', top: 'Fable' };

const pad = (n) => String(n).padStart(2, '0');
const utcTime = (ms) => `${pad(new Date(ms).getUTCHours())}:${pad(new Date(ms).getUTCMinutes())}`;
const utcDay = (ms) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(ms).getUTCDay()];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The lowest model the provider serves at the tier or above: { tier, model } or null. */
function modelFor(p, wanted) {
  const models = p.models || {};
  for (const t of TIERS) {
    if (TIER_RANK[t] >= wanted && typeof models[t] === 'string' && models[t]) return { tier: t, model: models[t] };
  }
  return null;
}

/** Every reason a provider may not take the work, the first one is shown. */
function failsOf(p, need, { now, reserve, wanted, tierName, fmtTime }) {
  const name = p.name;
  const fails = [];
  const add = (code, reason, until) => fails.push({ code, reason, ...(until ? { until } : {}) });
  if (p.servesClaudeCode === false) add('no-claude-code', `${name} does not work with Claude Code.`);
  if (p.signedIn === false) add('not-signed-in', `${name} is not signed in.`);
  if (p.signInRefused) add('refused-signin', `${name}'s sign-in was refused.`);
  if (p.atLimit) {
    const until = num(p.limitUntil);
    add('limit', `${name} is at its limit${until ? ` until ${fmtTime(until)}` : ''}.`, until || undefined);
  }
  if ((num(p.refusals5m) || 0) >= 3) add('refusing', `${name} refused ${p.refusals5m} requests in the last 5 minutes.`);
  if (p.billing === 'use' && !need.paidOn) add('paid-off', `${name} is billed for every use, and Also use pay-per-use providers is off.`);
  if (p.subscription && need.byClaudeCode === false) add('subscription-only', `${name} is a Claude sign-in, which only Claude Code itself may use.`);
  if (wanted !== undefined && !modelFor(p, wanted)) add('tier', `${name} serves no model of ${tierName} level.`);
  const w = p.windows || {};
  const five = num(w.fiveHour && w.fiveHour.left);
  const week = num(w.week && w.week.left);
  const under = (left) => left !== null && left < reserve;
  if (under(five) && (week === null || five <= week)) add('no-room', `${name} has ${five}% of its 5-hour limit left, under the ${reserve}% a new piece of work needs.`);
  else if (under(week)) add('no-room', `${name} has ${week}% of its week left, under the ${reserve}% a new piece of work needs.`);
  return fails;
}

/** The score 0 to 100 of a provider with figures, or null when it reports none. */
function scoreOf(p, now) {
  const w = p.windows || {};
  const five = num(w.fiveHour && w.fiveHour.left);
  const week = num(w.week && w.week.left);
  if (five === null && week === null) return null;
  const parts = [];
  if (five !== null) parts.push(five);
  if (week !== null) {
    const reset = num(w.week.resetsAt);
    const days = reset === null ? 0 : Math.min((reset - now) / DAY, 7);
    parts.push(days > 0 ? Math.min(100, (week * 7) / days) : week);
  }
  let score = Math.min(...parts);
  const sp = p.speed;
  if (sp && num(sp.medianFirstByteMs) !== null && (num(sp.samples) || 0) >= SLOW_SAMPLES && sp.medianFirstByteMs > SLOW_MS) score -= 20;
  if (p.warm) score += 5;
  return Math.max(0, Math.min(100, score));
}

function chosenOf(x, wanted) {
  const m = modelFor(x.p, wanted) || (x.p.models && highest(x.p.models));
  return { id: x.p.id, name: x.p.name, model: m ? m.model : null, tier: m ? m.tier : null, class: x.p.billing === 'use' ? 'use' : 'plan' };
}
function highest(models) {
  for (const t of [...TIERS].reverse()) if (typeof models[t] === 'string' && models[t]) return { tier: t, model: models[t] };
  return null;
}
const leftOf = (x, now) => ({ id: x.p.id, name: x.p.name, class: x.p.billing === 'use' ? 'use' : 'plan', score: scoreOf(x.p, now) });

const join = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const hasFigures = (p) => scoreOf(p, 0) !== null;

/** "62% of the 5-hour limit left, week 40% left until Tue, answers in 2 s" (only what is known). */
function figuresText(p, now, fmtDay) {
  const w = p.windows || {};
  const five = num(w.fiveHour && w.fiveHour.left);
  const week = num(w.week && w.week.left);
  const segs = [];
  if (five !== null) segs.push(`${Math.round(five)}% of the 5-hour limit left`);
  if (week !== null) {
    const reset = num(w.week.resetsAt);
    segs.push(`${five === null ? `${Math.round(week)}% of the week left` : `week ${Math.round(week)}% left`}${reset !== null ? ` until ${fmtDay(reset)}` : ''}`);
  }
  const sp = p.speed;
  if (sp && num(sp.medianFirstByteMs) !== null && (num(sp.samples) || 0) >= SLOW_SAMPLES) segs.push(`answers in ${Math.round(sp.medianFirstByteMs / 1000)} s`);
  return segs;
}

function plainSentence(p, now, fmtDay) {
  return `${p.name}: ${figuresText(p, now, fmtDay).join(', ')}.`;
}

function stayingSentence(p, now) {
  const segs = [];
  if (p.warm) segs.push('cache warm');
  const five = num(p.windows && p.windows.fiveHour && p.windows.fiveHour.left);
  if (five !== null) segs.push(`${Math.round(five)}% of the 5-hour limit left`);
  return `Staying on ${p.name}${segs.length ? `: ${segs.join(', ')}` : ''}.`;
}

function orderSentence(p, pool) {
  const bare = pool.filter((x) => !hasFigures(x.p)).map((x) => x.p.name);
  if (!hasFigures(p)) return `By your order: ${p.name} reports no limit figures.`;
  return `${p.name}: first in your order; ${join(bare)} ${bare.length > 1 ? 'report' : 'reports'} no limit figures.`;
}

function restSentence(p, filtered, fmtTime) {
  const lim = filtered.filter((f) => f.code === 'limit');
  if (!lim.length) return `${p.name}: first in your order.`;
  const untils = lim.every((f) => f.until) ? ` until ${lim.map((f) => fmtTime(f.until)).join(' and ')}` : '';
  return `${p.name}: next in your order; ${join(lim.map((f) => f.name))} ${lim.length > 1 ? 'are at their limits' : 'is at its limit'}${untils}.`;
}
