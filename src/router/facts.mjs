// The facts src/router/choose.mjs reads, taken from what the product already keeps: the plan figures of Anthropic's
// answers (routerstate.mjs), the limit marks (autoswitch.mjs), the speed and refusals the router saw, refused sign-ins,
// billing, and the model each provider serves for the model the conversation asks for. The one place that reads files
// for the choice; choose.mjs and sticky.mjs stay pure.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.mjs';
import { servedTier, tierOf } from '../models/tiers.mjs';
import { stateDir } from '../paths.mjs';
import { providerName } from '../operator/detect/util.mjs';
import { billedLogin, profileUsage, providerFacts, routerSpeed, speedVerdict, stillRefused } from '../routerstate.mjs';
import { servesTools } from '../profiles.mjs';

/**
 * 'choose' (Hoprig chooses) or 'order' (My order, today's behaviour). The same value and default as the Providers page
 * and `hoprig auto status`: autoSwitch.mode in config.json is 'chooses' or 'order'; unset, it is 'order' when the person
 * has an order and 'chooses' when he has none.
 */
export function autoMode(config = loadConfig()) {
  const a = config && typeof config.autoSwitch === 'object' && config.autoSwitch ? config.autoSwitch : {};
  if (a.mode === 'chooses') return 'choose';
  if (a.mode === 'order') return 'order';
  return Array.isArray(a.order) && a.order.length ? 'order' : 'choose';
}

/** The tier a model id asks for ('fast' | 'strong' | 'strongest'), or undefined when its name says no family. */
export const tierOfModel = (model) => tierOf({ id: String(model || '') }) || undefined;

const left = (w) => (w && Number.isFinite(w.pct) ? { left: Math.max(0, Math.min(100, 100 - w.pct)), ...(Number.isFinite(w.resetsAt) ? { resetsAt: w.resetsAt } : {}) } : null);

/**
 * choose() facts for `profiles` (profile objects, in the person's order) at `now`.
 *   limited   { name: { until, reason } } (autoswitch.mjs limitedProfiles or unavailableProfiles: reason 'auth' means a
 *             refused sign-in, which is marked as refused here and never as a limit)
 *   excluded  names that refused this very request (treated as refusing now)
 *   model     the model the conversation asks for: each provider serves what its own map turns it into
 *   isAnthropic(p), mapModel(model, p)   the router's own rules, passed in
 */
// The last "Check this provider" of each provider, as providers/check.mjs keeps it (providers/checks.json in the state
// folder; read here directly, so that the router does not load the check's own modules).
export function lastChecks() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(stateDir(), 'providers', 'checks.json'), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch {
    return {};
  }
}

export function routerFacts(profiles, { now, limited = {}, excluded = new Set(), model = '', isAnthropic, mapModel }) {
  const usage = profileUsage(now);
  const speed = routerSpeed();
  const checks = lastChecks();
  const sub = (p) => p.kind === 'login' || p.kind === 'subscription';
  return {
    now,
    providers: profiles.map((p) => {
      // What it really serves for this model: its own map, its last check, another company's tier (src/models/tiers.mjs).
      const served = mapModel ? servedTier(model, p, { check: checks[p.name] }) : (tierOfModel(model) ? { tier: tierOfModel(model), model } : null);
      const u = usage[p.name] || {};
      const fiveHour = left(u.fiveHour);
      const week = left(u.week);
      const verdict = speedVerdict(speed[p.name], now);
      const stuck = limited[p.name];
      const refused = (sub(p) ? stillRefused(p.name, now) : null) || (stuck && stuck.reason === 'auth' ? stuck : null); // a refused sign-in is not a limit
      const atLimit = stuck && stuck.reason !== 'auth' ? stuck : null;
      return {
        id: p.name,
        name: providerName(p.name, p.label),
        company: isAnthropic(p) ? 'anthropic' : p.name,
        billing: p.paid === true || billedLogin(p) ? 'use' : 'plan',
        subscription: sub(p),
        servesClaudeCode: servesTools(p).includes('claude'),
        signedIn: sub(p) ? providerFacts(p).signedIn !== false : true,
        signInRefused: Boolean(refused),
        ...(atLimit ? { atLimit: true, limitUntil: atLimit.until } : {}),
        refusals5m: excluded.has(p.name) || (verdict && verdict.verdict === 'refusing') ? 3 : 0,
        models: served ? { [served.tier]: served.model } : {},
        ...(fiveHour || week ? { windows: { ...(fiveHour ? { fiveHour } : {}), ...(week ? { week } : {}) } } : {}),
        ...(verdict && verdict.seconds ? { speed: { medianFirstByteMs: verdict.seconds * 1000, samples: 3 } } : {}),
      };
    }),
  };
}

/**
 * The providers of routerFacts() as src/router/rules.mjs replyEnd wants them: { id: { name, billing, windows, out,
 * belowKind } }. `tier`: the tier the work asks for (a provider that serves no model of it is below the kind). `walls`:
 * providers a conversation was moved off at their wall (routerstate.mjs wallsNow): out until their window resets.
 */
export function replyProviders(facts, tier, walls = {}) {
  const RANK = { fast: 0, strong: 1, strongest: 2, top: 3 };
  const out = {};
  for (const p of facts.providers) {
    const served = Object.keys(p.models || {}).map((t) => RANK[t]).filter((r) => r !== undefined);
    out[p.id] = {
      name: p.name, billing: p.billing, windows: p.windows || {},
      out: Boolean((p.id in walls) || p.atLimit || p.signInRefused || p.signedIn === false || p.servesClaudeCode === false || (p.refusals5m || 0) >= 3),
      belowKind: tier in RANK ? !served.some((r) => r >= RANK[tier]) : false,
    };
  }
  return out;
}
