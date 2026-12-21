// Free models: TRouteAI's built-in Free combo (from 1.3.0) offered as a provider of Hoprig. TRouteAI makes the combo
// over the official free tiers the owner connected there (its Combos page, Free), each tier tried in order until its
// own reset; Hoprig only reads it and points a provider at it. Hoprig never asks for a provider key itself: the free
// keys are added in TRouteAI's own page.
//
// What is offered comes from two answers of the gateway, each through the one allowlisted client:
//   GET /api/combos              the combo named "free" (TRouteAI's FREE_COMBO_NAME) and its steps
//   GET /api/free-tier/summary   the one free-token figure as TRouteAI computes it (headline, with headlineAsOf), and
//                                the rows whose free tier may use prompts to improve the provider's products
// A gateway older than 1.3.0 has no headline in its summary: nothing is offered and nothing is said. The figure is the
// gateway's sentence as it is, never a number of Hoprig's own (one source per fact).
//
// A step of the combo whose free tier may use prompts (today Gemini's) is named where the combo is offered, and the
// combo is used only after the owner ticks one consent line, kept in the settings (config.json freeModels.promptsOk,
// the time of the tick, and promptsFor, the names of the tiers it was given for: a tier not among them asks again). TRouteAI leaves such a step out only when its provider is not connected there or the step is
// removed in its Combos page; then no tick is asked.
import { loadConfig, saveConfig } from '../config.mjs';
import { ownProfiles, readProfile, writeProfile } from '../profiles.mjs';

/** The Free combo's name in TRouteAI 1.3.0 (open-sse/config/freeCombo.ts FREE_COMBO_NAME). */
export const FREE_COMBO = 'free';
/** The provider Hoprig makes for it, and its label. */
export const FREE_PROFILE = 'free';
export const FREE_LABEL = 'Free models';
/** The key of the gateway the provider uses: named so that Keys Hoprig made lists it, one per computer. */
export const freeKeyName = (computer) => `Hoprig free models (${computer})`;
const MODELS_LINE = `claude-*=${FREE_COMBO}`;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The offer from the combos answer and the summary (both as the allowlisted client keeps them), or null when the gateway
 * has no Free combo feature (older than 1.3.0: no headline with its date). → { state: 'ready' | 'empty' | 'make',
 * comboId, steps, figure: { line, asOf }, trains: [model names] }. 'make': no combo "free" yet (TRouteAI's Combos, Free);
 * 'empty': the combo has no step (no free tier connected).
 */
export function freeOffer(combos, summary) {
  if (!summary || typeof summary.headline !== 'string' || !summary.headline || !DAY.test(String(summary.asOf || ''))) return null;
  // The sentence carries its own date; a sentence that does not is not the gateway's figure with its date.
  if (!summary.headline.includes(summary.asOf)) return null;
  const combo = ((combos && combos.combos) || []).find((c) => c && c.name === FREE_COMBO) || null;
  const models = combo ? combo.models || [] : [];
  // A step "<alias>/<model>" may use prompts when a row of the gateway's free catalog with that model says so. The model
  // id alone decides (an alias is not always the provider's id): a doubt asks for the tick rather than leave it out.
  const flagged = (summary.trains || []).filter((r) => r && typeof r.modelId === 'string');
  const trains = [];
  for (const m of models) {
    const id = String(m).slice(String(m).indexOf('/') + 1);
    const row = flagged.find((r) => r.modelId === id);
    if (row && !trains.includes(row.name || id)) trains.push(row.name || id);
  }
  return {
    state: !combo ? 'make' : models.length ? 'ready' : 'empty',
    comboId: combo ? combo.id : null,
    steps: models.length,
    figure: { line: summary.headline, asOf: summary.asOf },
    trains,
  };
}

const tickedFor = (cfg) => (cfg.freeModels && typeof cfg.freeModels.promptsOk === 'string' && Array.isArray(cfg.freeModels.promptsFor) ? cfg.freeModels.promptsFor : null);
/** True once the owner ticked the consent line for each of the free tiers `names` (kept in the settings). */
export const consented = (names = [], cfg = loadConfig()) => {
  const had = tickedFor(cfg);
  return Boolean(had) && names.every((n) => had.includes(n));
};
/** Keep the tick, with the names of the free tiers it was given for beside the ones of an earlier tick. */
export const keepConsent = (names = [], at = new Date()) => {
  const cfg = loadConfig();
  const had = tickedFor(cfg) || [];
  saveConfig({ freeModels: { ...(cfg.freeModels || {}), promptsOk: at.toISOString(), promptsFor: [...had, ...names.filter((n) => !had.includes(n))] } });
};

const baseOf = (p) => String((p && p.env && p.env.ANTHROPIC_BASE_URL) || '').replace(/\/+$/, '');
/**
 * The provider Hoprig made for the Free combo (the combo's name for every model), or null: by its models line and combo
 * alone, so one made before the gateway's address changed is still found and rewritten in place (its key is the one Use
 * replaces). Where there are several, the one at this gateway's address.
 */
export function freeProvider(gateway) {
  const base = baseOf(gateway);
  const ours = ownProfiles().filter((p) => p.models === MODELS_LINE && p.env && p.env.ANTHROPIC_MODEL === FREE_COMBO);
  return ours.find((p) => baseOf(p) === base) || ours[0] || null;
}

/** The name the new provider gets: "free", or free2, free3 … where a provider of that name is someone else's. */
function nameFor() {
  for (let i = 1; i < 100; i++) {
    const n = i === 1 ? FREE_PROFILE : `${FREE_PROFILE}${i}`;
    if (!readProfile(n)) return n;
  }
  return `${FREE_PROFILE}-${Date.now().toString(36)}`;
}

/**
 * Use the Free combo: a key of the gateway for it (an old key of the same name is removed first, so presses never pile
 * keys up) and the provider (its own one again when it is there). `call(method, path, extra)`: the bound client; `offer`:
 * freeOffer's answer; `gateway`: the gateway's provider of Hoprig (address, key variable, start line). The tick must be
 * given or kept already where a step may use prompts (the caller checks). → { name, label }.
 */
export async function useFreeCombo({ call, gateway, computer, ManageError }) {
  const tag = freeKeyName(computer);
  const keys = await call('GET', '/api/keys');
  for (const k of keys.keys.filter((x) => x.name === tag)) await call('DELETE', `/api/keys/${k.id}`);
  const made = await call('POST', '/api/keys', { allowSecret: true, body: { name: tag } });
  if (!made.id || !made.key) throw new ManageError('TRouteAI did not make a key for the free models. Try again.', 502, 'refused');
  const mine = freeProvider(gateway);
  const name = mine ? mine.name : nameFor();
  const tokenVar = gateway.tokenVar || 'ANTHROPIC_AUTH_TOKEN';
  writeProfile(name, {
    label: FREE_LABEL, prerun: gateway.prerun || '', mapSessions: true, models: MODELS_LINE,
    env: { ANTHROPIC_BASE_URL: baseOf(gateway), [tokenVar]: made.key, ANTHROPIC_MODEL: FREE_COMBO },
  });
  return { name, label: FREE_LABEL };
}
