// The ready providers of Add provider (presets.json): Kimi, GLM, DeepSeek, MiniMax and OpenAI. Data lives in the file;
// this reads it, says what the page may see, picks the model from the provider's own list by the preference list
// (no model name is fixed in code) and settles how the key is billed. The addresses were never tried live
// (provenLive false in every row): "Test" is how a person proves one.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MODEL_RE } from '../server/endpoint.mjs';
import { BILLINGS } from '../profiles.mjs';

const FILE = fileURLToPath(new URL('./presets.json', import.meta.url));
let cache = null;

/** The rows, in the order the page shows them. */
export function presets() {
  if (!cache) cache = JSON.parse(fs.readFileSync(FILE, 'utf8')).presets;
  return cache;
}

export const getPreset = (id) => presets().find((p) => p.id === id) || null;

/** What the page may see of the rows: no model lists (the server picks the model), nothing secret exists in them. */
export function publicPresets() {
  return presets().map(({ id, label, address, keyPage, billing, line, via, provenLive }) => ({
    id, label, ...(address ? { address } : {}), keyPage, billing, line, ...(via ? { via } : {}), provenLive: provenLive === true,
  }));
}

const matches = (pattern, id) => (pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : id === pattern);
const firstOf = (patterns, ids) => {
  for (const pat of patterns || []) {
    const hit = ids.find((id) => matches(pat, id));
    if (hit) return hit;
  }
  return '';
};

/**
 * The model and the small model to start with: the first of the preference list that the provider's own list holds
 * (`list`: [{ id }], or null when it gave none), else the first plain name of the list (the row's default). A small
 * model is left empty when nothing matches: Claude Code then uses the main one.
 */
export function pickModels(preset, list) {
  const ids = (Array.isArray(list) ? list : []).map((m) => m && m.id).filter((id) => typeof id === 'string' && MODEL_RE.test(id));
  const plain = (patterns) => (patterns || []).find((x) => !x.endsWith('*') && MODEL_RE.test(x)) || '';
  return {
    model: firstOf(preset.models, ids) || plain(preset.models),
    smallModel: firstOf(preset.smallModels, ids),
  };
}

/**
 * How a key of this row is billed: plan or metered. A row that says one decides it, whatever a page sent; a row that
 * asks (GLM, MiniMax) needs the person's word, plan or metered, and nothing is guessed.
 */
export function billingFor(preset, said) {
  if (BILLINGS.includes(preset.billing)) return preset.billing;
  if (typeof said === 'string' && BILLINGS.includes(said)) return said;
  throw Object.assign(new Error(`Say whether your ${preset.label} key is for a coding plan or billed per use.`), { status: 400 });
}

/** The rows of `hoprig add`, numbered after its own six. */
export const presetRows = () => presets().map((preset, i) => ({ n: String(7 + i), preset }));

/**
 * The arguments of writeProfile for a ready row and a pasted key (the terminal's way: no request is made here, the
 * first model of the preference list is used; Test on the provider's page proves it). OpenAI has none: it goes
 * through the gateway.
 */
export function presetProfile(preset, key, said) {
  if (!preset.address) throw Object.assign(new Error(`${preset.label} for Claude Code goes through the gateway: add it from the Providers page.`), { status: 400 });
  const billing = billingFor(preset, said);
  const { model } = pickModels(preset, null);
  return {
    label: preset.label, billing, ...(model ? { models: `*=${model}` } : {}),
    env: { ANTHROPIC_BASE_URL: preset.address, [preset.auth === 'bearer' ? 'ANTHROPIC_AUTH_TOKEN' : 'ANTHROPIC_API_KEY']: key, ...(model ? { ANTHROPIC_MODEL: model } : {}) },
  };
}
