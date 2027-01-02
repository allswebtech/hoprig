// Tia's answer at an Assist door, parsed strictly: exactly the keys of the door, each within its length, hidden
// characters and secrets out. Anything else is "bad" and nothing of it is shown. Nothing she answers acts: a card and a
// translation are shown to a person, a written text goes into his composer for him to send.
import { stripped } from '../../assistant/fence.mjs';
import { redact } from '../../assistant/secrets.mjs';
import { CATEGORIES } from './category.mjs';

export const TONES = Object.freeze(['calm', 'happy', 'unsure', 'upset', 'angry']);
export const TEXT_MAX = 2000;
const LINE = 500;
const RAW_MAX = 12_000;

const bad = (why) => Object.freeze({ kind: 'none', person: false, why: '', bad: why });
const clean = (v, max) => {
  if (typeof v !== 'string' || v.length > max) return null;
  return redact(stripped(v)).trim() || null;
};

/** → { kind: <door>, ... } or { kind: 'none', bad }. `person` is always false: Assist never gives a chat away. */
export function parseAssist(raw, { door }) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > RAW_MAX) return bad('empty');
  let s = raw.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/.exec(s);
  if (fenced) s = fenced[1].trim();
  let v;
  try {
    v = JSON.parse(s);
  } catch {
    return bad('not-json');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return bad('not-an-object');
  const keys = door === 'card' ? ['about', 'wants', 'next', 'tone', 'category'] : ['text'];
  for (const k of Object.keys(v)) if (!keys.includes(k)) return bad('unknown-key');
  if (door !== 'card') {
    const text = clean(v.text, TEXT_MAX);
    return text ? Object.freeze({ kind: door, person: false, text }) : bad('text');
  }
  const [about, wants, next] = [v.about, v.wants, v.next].map((x) => clean(x, LINE));
  if (!about || !wants || !next) return bad('line');
  if (!TONES.includes(v.tone)) return bad('tone');
  const category = Object.hasOwn(CATEGORIES, v.category) ? v.category : null;
  return Object.freeze({ kind: 'card', person: false, about, wants, next, tone: v.tone, category });
}
