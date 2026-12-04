// A session's short title, asked of its provider in one small request (chat.mjs askTitle): the person's first message
// cut to FIRST_MAX characters, the start of the first answer (ANSWER_MAX) and a short instruction, to the provider's
// small model where its environment names one (else the session's own model), at most OUT_MAX tokens back. Only for
// a provider reached with a key (ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN, not a Claude plan's sign-in): else the
// chat asks Claude Code itself, whose request carries its own longer instructions.
import { plainText } from './events.mjs';
import { isSubscriptionToken } from '../secretenv.mjs';

export const FIRST_MAX = 600;
export const ANSWER_MAX = 300;
const OUT_MAX = 24;
const WAIT_MS = 20_000;
const ANTHROPIC = 'https://api.anthropic.com';
const INSTRUCTION = 'Name this coding session in two to five words, in sentence case, with no quotes and no full stop. Answer with the name only.';

const cut = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) : t;
};

/** The words of the ask: the instruction, the first message and the start of the first answer. */
export function titleAskText(first, answer) {
  const a = cut(answer, ANSWER_MAX);
  return `${INSTRUCTION}\n\nThe person wrote:\n${cut(first, FIRST_MAX)}${a ? `\n\nThe first answer began:\n${a}` : ''}`;
}

/** Where and how the ask goes for a session's environment `env` and model, or null (no key it may use, or no model). */
export function titleAskOf(env, model) {
  const e = env || {};
  const bearer = e.ANTHROPIC_AUTH_TOKEN;
  const key = e.ANTHROPIC_API_KEY;
  const secret = bearer || key;
  if (!secret || isSubscriptionToken(secret) || e.CLAUDE_CODE_USE_BEDROCK || e.CLAUDE_CODE_USE_VERTEX) return null; // not Claude's own API
  const small = e.ANTHROPIC_DEFAULT_HAIKU_MODEL || e.ANTHROPIC_SMALL_FAST_MODEL || '';
  const m = small || model || e.ANTHROPIC_MODEL || '';
  if (!m) return null;
  const headers = { 'anthropic-version': '2023-06-01', 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : { 'x-api-key': key }) };
  return { url: `${String(e.ANTHROPIC_BASE_URL || ANTHROPIC).replace(/\/+$/, '')}/v1/messages`, headers, model: m };
}

/** A title from the model's answer: its first line, plain, no quotes or full stop, at most 80 letters; '' for none. */
export function titleFrom(text) {
  const line = String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  return plainText(line.replace(/^["'“”`]+|["'“”`]+$/g, '').replace(/[.。]+$/, ''), 80);
}

/** Ask: → the title, or '' (no answer, a refusal, too slow). o.fetch: tests. */
export async function askShortTitle(ask, first, answer, o = {}) {
  const body = { model: ask.model, max_tokens: OUT_MAX, messages: [{ role: 'user', content: titleAskText(first, answer) }] };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.waitMs || WAIT_MS);
  try {
    const r = await (o.fetch || fetch)(ask.url, { method: 'POST', headers: ask.headers, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) return '';
    const j = await r.json();
    return titleFrom((Array.isArray(j && j.content) ? j.content : []).filter((c) => c && c.type === 'text').map((c) => c.text).join('\n'));
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}
