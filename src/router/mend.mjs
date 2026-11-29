// The mend ladder of the router (design A, section 1.2). When the provider a request was moved to refuses it (a 400) for
// something only another provider understands (a thinking signature, a beta header, a cache time), the router takes away
// exactly that part and sends once more. Rules that never bend:
//   - only AFTER a refusal, and only removing: no step here adds a field, a block or a header;
//   - a request an account accepted is never touched (except by a mend that account needed before, kept for an hour so
//     the provider's cached start of the conversation is the same every time and warms again);
//   - the words of a refusal are read in memory and never kept; only positions and mend names are remembered.
import fs from 'node:fs';

const DATA = JSON.parse(fs.readFileSync(new URL('./mends.json', import.meta.url), 'utf8'));

export const MEND_ROWS = DATA.rows;
export const ERROR_TEXT_MAX = DATA.errorTextMax;
export const STEPS = DATA.steps;
const REMEMBER_MS = DATA.rememberMinutes * 60_000;

/** The mends a refusal's words ask for, in the data file's order (the too-long one first). */
export function mendsFor(text) {
  const t = String(text || '').toLowerCase();
  return MEND_ROWS.filter((r) => r.words.some((w) => t.includes(w))).map((r) => r.name);
}

const isThinking = (b) => b && (b.type === 'thinking' || b.type === 'redacted_thinking');

// Take blocks out of assistant messages (`touch(index)` says which); a message left empty goes. true when something went.
function dropBlocks(json, touch, drop) {
  if (!Array.isArray(json.messages)) return false;
  let changed = false;
  const out = [];
  json.messages.forEach((m, i) => {
    if (m?.role !== 'assistant' || !Array.isArray(m.content) || !touch(i)) return out.push(m);
    const kept = m.content.filter((b) => !drop(b));
    if (kept.length === m.content.length) return out.push(m);
    changed = true;
    if (kept.length) out.push({ ...m, content: kept });
  });
  if (changed) json.messages = out;
  return changed;
}

function marks(json, fn) {
  let changed = false;
  const visit = (o) => {
    if (o && typeof o === 'object' && o.cache_control && typeof o.cache_control === 'object' && fn(o)) changed = true;
  };
  for (const part of [json.system, json.tools]) if (Array.isArray(part)) part.forEach(visit);
  for (const m of Array.isArray(json.messages) ? json.messages : []) if (Array.isArray(m?.content)) m.content.forEach(visit);
  return changed;
}

const keepBeta = (v) => DATA.keepBeta.some((p) => v.startsWith(p));

/**
 * One step of a mend on `ctx` ({ json, headers, text, profileIsAnthropic, elsewhere }), changing it in place. Returns
 * whether anything was taken away (a step that takes away nothing cannot help, so the ladder skips it).
 */
export function applyStep(step, ctx) {
  const { json, headers } = ctx;
  if (step === 'signature:1' || step === 'signature:2') {
    const second = step === 'signature:2';
    if (ctx.profileIsAnthropic) {
      // Anthropic refuses what another provider made: only those messages, by position, and never one it made itself.
      const where = ctx.elsewhere || new Set();
      if (!where.size) return false;
      return dropBlocks(json, (i) => where.has(i), isThinking);
    }
    if (!second) {
      let changed = dropBlocks(json, () => true, (b) => b?.type === 'redacted_thinking');
      for (const m of Array.isArray(json.messages) ? json.messages : []) {
        if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue;
        for (const b of m.content) if (b?.type === 'thinking' && 'signature' in b) { delete b.signature; changed = true; }
      }
      return changed;
    }
    let changed = dropBlocks(json, () => true, isThinking);
    if ('thinking' in json) { delete json.thinking; changed = true; }
    return changed;
  }
  if (step === 'beta') {
    const list = String(headers['anthropic-beta'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const text = String(ctx.text || '').toLowerCase();
    const named = list.filter((v) => text.includes(v.toLowerCase()) && !v.startsWith('oauth-'));
    const gone = named.length ? named : list.filter((v) => !keepBeta(v));
    if (!gone.length) return false;
    const left = list.filter((v) => !gone.includes(v));
    if (left.length) headers['anthropic-beta'] = left.join(',');
    else delete headers['anthropic-beta'];
    return true;
  }
  if (step === 'cachettl:1') return marks(json, (o) => (o.cache_control.ttl === undefined ? false : (delete o.cache_control.ttl, true)));
  if (step === 'cachettl:2') return marks(json, (o) => (delete o.cache_control, true));
  return false;
}

/**
 * What the router remembers, in memory only. `get/note/forget`: the mends that worked for a provider (toward Anthropic
 * also for one session) for an hour. `noteElsewhere/elsewhere`: per session, the positions of the assistant messages a
 * provider other than Anthropic made (positions only, no text).
 */
export function createMendMemory(clock = Date.now) {
  const mends = new Map();
  const sessions = new Map();
  const key = (name, sid) => `${name}|${sid || ''}`;
  const sweep = () => {
    const now = clock();
    if (mends.size > 200) for (const [k, v] of mends) if (v.until <= now) mends.delete(k);
    while (sessions.size > 500) sessions.delete(sessions.keys().next().value);
  };
  return {
    get(name, sid) {
      const m = mends.get(key(name, sid));
      if (!m) return [];
      if (m.until <= clock()) { mends.delete(key(name, sid)); return []; }
      return m.steps;
    },
    note(name, sid, steps) {
      if (!steps.length) return;
      mends.set(key(name, sid), { steps: [...steps], until: clock() + REMEMBER_MS });
      sweep();
    },
    forget(name, sid) { mends.delete(key(name, sid)); },
    noteElsewhere(sid, index) {
      if (!sid) return;
      const s = sessions.get(sid) || { at: 0, set: new Set() };
      s.set.add(index);
      s.at = clock();
      sessions.delete(sid);
      sessions.set(sid, s);
      sweep();
    },
    /** The positions made elsewhere for a message list of `length`; a list shorter than one of them was compacted. */
    elsewhere(sid, length) {
      const s = sessions.get(sid);
      if (!s) return new Set();
      if ([...s.set].some((i) => i >= length)) { sessions.delete(sid); return new Set(); }
      return s.set;
    },
  };
}

const num = (s) => Number(String(s).replace(/,/g, ''));

/**
 * Anthropic's own words for a conversation that is too long, as the body of a 400: Claude Code reads them and shortens
 * the conversation by itself. The figures are the provider's when its text names them; else they are made from the
 * request's size (about four letters to a token) so that the first is larger than the second.
 */
export function tooLongWords(text, bodyBytes) {
  const t = String(text || '');
  let m = /(\d[\d,]*)\s+tokens?\s*>\s*(\d[\d,]*)/.exec(t);
  let n; let max;
  if (m) { n = num(m[1]); max = num(m[2]); }
  else if ((m = /maximum context length is (\d[\d,]*)[\s\S]*?(?:requested|resulted in|contains|has)\D{0,20}(\d[\d,]*)\s+tokens/i.exec(t))) { max = num(m[1]); n = num(m[2]); }
  if (!(n > max)) {
    n = Math.max(2, Math.ceil(Number(bodyBytes) / 4));
    max = Math.max(1, Math.floor(n * 0.8));
  }
  return { type: 'error', error: { type: 'invalid_request_error', message: `prompt is too long: ${n} tokens > ${max} maximum` } };
}
