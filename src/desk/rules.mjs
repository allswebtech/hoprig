// Desk's rules, the pure part (only what the owner approved goes out): what a message matches, to whom a rule may
// answer, and the guards' order on a new message. Nothing here reads the store or sends: approve.mjs keeps the rules,
// inbound.mjs runs the order on a stored message.
//
// What "approved" means, in code:
//   - a rule answers only when it is approved AND on AND not deleted, and its text (with its file) still hashes to
//     the hash kept with the owner's approval: the text sent is the approved text byte for byte;
//   - never in a group, never on history, never on a message this number sent, never to a contact who wrote an
//     opt-out word, never on a chat a person holds;
//   - an automatic send at most once per contact in 12 h (no loop between two bots), only within 24 h of the
//     contact's message; on a QR number at most 30 an hour, after a wait of 2 to 5 s;
//   - "Tia picks" chooses only among approved texts (answersFor); a pick goes out by itself only in mode auto, which
//     the owner may set after 10 of her picks went out unchanged (mayAuto).
// A customer's text is only matched against words: nothing in it can change a rule, a switch or a mode.
//
// Only node: imports, so Desk's process loads it under its permissions.
import crypto from 'node:crypto';

export const HOLD_MS = 12 * 3600_000;
export const LOOP_MS = 12 * 3600_000;
export const REPLY_WINDOW_MS = 24 * 3600_000;
export const QR_HOURLY_MAX = 30;
export const QR_WAIT_MS = Object.freeze({ min: 2000, max: 5000 });
export const PICKS_TO_AUTO = 10;
export const PROPOSAL_CONTACTS = 5;
export const PROPOSAL_DAYS = 7;
/** Tia's answer: a draft's text and her one line of why, at most. */
export const TIA_TEXT_MAX = 1000;
export const TIA_WHY_MAX = 300;
const OPT_OUT_MAX_WORDS = 6;
const PROPOSAL_MAX_WORDS = 12;

// ---- the normaliser ----

// Control characters and the characters nobody can see (format characters, the tag block, variation selectors): a
// word split by a zero-width space is still that word.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\x00-\x1f\x7f-\x9f\p{Cf}\u{e0000}-\u{e007f}\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;

const DV_VOWEL = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ii', 'उ': 'u', 'ऊ': 'uu', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e' };
const DV_SIGN = { 'ा': 'aa', 'ि': 'i', 'ी': 'ii', 'ु': 'u', 'ू': 'uu', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o' };
const DV_CONS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th',
  'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh',
  'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
};
// A consonant with the nukta (NFKC takes the precomposed letters apart into the consonant and U+093C).
const DV_NUKTA = { k: 'k', kh: 'kh', g: 'g', j: 'z', d: 'r', dh: 'rh', ph: 'f', y: 'y' };
const DV_MARK = { 'ं': 'n', 'ँ': 'n', 'ः': 'h' };
const VIRAMA = '्';
const NUKTA = '़';
const isDevanagari = (c) => c >= '\u0900' && c <= '\u097f';

/** Devanagari in Latin letters as Hinglish writes them: the inherent "a" after a consonant, dropped at a word's end. */
function latinOf(text) {
  let out = '';
  let pending = false; // a consonant waits for its vowel
  let last = '';
  const chars = [...text];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i];
    if (c === NUKTA && last) {
      const to = DV_NUKTA[last] ?? last;
      out = out.slice(0, out.length - last.length) + to;
      last = to;
      continue;
    }
    if (Object.hasOwn(DV_SIGN, c)) {
      out += DV_SIGN[c];
      pending = false;
      last = '';
      continue;
    }
    if (c === VIRAMA) {
      pending = false;
      last = '';
      continue;
    }
    if (pending) {
      // The inherent vowel is said inside a word and dropped at its end (schwa deletion at the end only).
      if (isDevanagari(c)) out += 'a';
      pending = false;
    }
    last = '';
    if (Object.hasOwn(DV_CONS, c)) {
      out += DV_CONS[c];
      last = DV_CONS[c];
      pending = true;
    } else if (Object.hasOwn(DV_VOWEL, c)) out += DV_VOWEL[c];
    else if (Object.hasOwn(DV_MARK, c)) out += DV_MARK[c];
    else if (c >= '\u0966' && c <= '\u096f') out += String(c.charCodeAt(0) - 0x0966);
    else if (c === '\u0964' || c === '\u0965') out += ' ';
    else out += c;
  }
  return out;
}

/** One Latin word folded so that common Hinglish spellings meet: kitnaa/kitna, keemat/kimat, karo/kro, phone/fone. */
function fold(w) {
  if (!/^[a-z0-9]+$/.test(w)) return w;
  let t = w.replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/c(?!h)/g, 'k').replace(/q/g, 'k').replace(/w/g, 'v').replace(/z/g, 'j');
  t = t.replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u').replace(/aa/g, 'a');
  t = t.replace(/([a-z])\1+/g, '$1');
  t = t.replace(/(?<=[^aeiou])y$/, 'i');
  if (t.length >= 4) t = t.replace(/(?<=[b-df-hj-np-tv-z])a(?=[b-df-hj-np-tv-z])/g, '');
  return t;
}

/** The words of a text, normalised (case, width, accents, hidden characters, Devanagari, Hinglish spellings). */
export function words(text) {
  let s = String(text ?? '').normalize('NFKC').replace(HIDDEN, '');
  s = latinOf(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
  return s.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(fold);
}
/** The normalised text: its words joined by one space. */
export const normalize = (text) => words(text).join(' ');

const hasRun = (have, want) => {
  if (!want.length || want.length > have.length) return false;
  for (let i = 0; i + want.length <= have.length; i += 1) if (want.every((w, j) => have[i + j] === w)) return true;
  return false;
};
/** Does the message hold one of the phrases, as whole words in their order? */
export function matchWords(body, phrases) {
  const have = words(body);
  return (phrases || []).some((p) => hasRun(have, words(p)));
}

// ---- opt-out ----

export const OPT_OUT_PHRASES = Object.freeze([
  'stop', 'unsubscribe', 'opt out', 'no more messages', 'stop messages', 'stop messaging',
  'band karo', 'band kar do', 'message band karo', 'msg band karo', 'mat bhejo', 'message mat bhejo', 'msg mat bhejo', 'message mat karo',
  'बंद करो', 'बंद कर दो', 'मत भेजो', 'मैसेज मत भेजो',
]);
const OPT_OUT = OPT_OUT_PHRASES.map(words);
/** A short message that says stop (a long one that uses the word in passing is not an opt-out). */
export function isOptOut(body) {
  const have = words(body);
  if (!have.length || have.length > OPT_OUT_MAX_WORDS) return false;
  return OPT_OUT.some((p) => hasRun(have, p));
}

// ---- opening hours (Settings: { zone, days: [{ day 0 = Sunday ... 6, from 'HH:MM', to 'HH:MM' }] }) ----

const minutes = (hhmm) => {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(String(hhmm));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** Is the business open at `at`? null when no hours are set or the zone is not known here (then "closed" never fires). */
export function isOpen(hours, at) {
  if (!hours || !Array.isArray(hours.days) || !hours.days.length) return null;
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: hours.zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  } catch {
    return null;
  }
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const day = DAYS[get('weekday')];
  const now = Number(get('hour')) * 60 + Number(get('minute'));
  if (day === undefined || !Number.isFinite(now)) return null;
  let known = false;
  for (const row of hours.days) {
    const from = minutes(row.from);
    const to = minutes(row.to);
    if (from === null || to === null || !Number.isInteger(row.day) || row.day < 0 || row.day > 6) continue;
    known = true;
    if (from < to) {
      if (day === row.day && now >= from && now < to) return true;
    } else if ((day === row.day && now >= from) || (day === (row.day + 1) % 7 && now < to)) return true;
  }
  return known ? false : null;
}

// ---- the text hash ----

/** The hash kept with an approval and checked at the send: the exact text and its file, no normalising. */
export function textHash(text, file = null) {
  return crypto.createHash('sha256').update(JSON.stringify([text ?? null, file ?? null]), 'utf8').digest('hex');
}

// ---- one rule ----

const WHATSAPP = Object.freeze(['qr', 'api']);

/**
 * Why a rule cannot answer here, or null. `rule` is approve.mjs parseRule's shape; `f` the facts of decide().
 * 'draft' | 'off' | 'deleted' | 'text-changed' | 'number' | 'to-whom'.
 */
export function ruleBlocked(rule, f) {
  if (rule.deleted) return 'deleted';
  if (rule.state !== 'approved') return 'draft';
  if (!rule.on) return 'off';
  if (!rule.textHash || textHash(rule.text, rule.file) !== rule.textHash) return 'text-changed';
  // "Every number" (none named) is the WhatsApp numbers he approved it for, never an account of another channel added
  // later: that one only when the rule names it.
  if (rule.numbers.length ? !rule.numbers.includes(f.number.id) : !WHATSAPP.includes(f.number.kind)) return 'number';
  if (rule.toWhom === 'new' && !f.contact.isNew) return 'to-whom';
  return null;
}

function matches(rule, f) {
  switch (rule.when.kind) {
    case 'words':
      return matchWords(f.message.body, rule.when.words);
    case 'first':
      return !!f.contact.first;
    case 'closed':
      return isOpen(f.hours, f.message.at) === false;
    default:
      return false;
  }
}

/**
 * The approved texts Tia may pick from on this number for this contact: approved, on, not deleted, unchanged, with a
 * text, for him (an answer for new contacts only is no answer for a known one), never a pick rule. `contact`: { isNew }.
 */
export function answersFor(rules, number, contact = { isNew: false }) {
  return rules.filter((r) => r.when.kind !== 'pick' && typeof r.text === 'string' && r.text.trim()
    && !ruleBlocked(r, { number, contact }));
}

/** May the owner switch this rule to "Send by itself"? Only a Tia-picks rule, approved, after 10 picks sent unchanged. */
export const mayAuto = (rule) => rule.when.kind === 'pick' && rule.state === 'approved' && rule.picksUnchanged >= PICKS_TO_AUTO;

/** The reply window of both kinds: 24 h from the contact's last message. */
export const replyOpen = (lastIn, now) => Number.isFinite(lastIn) && now - lastIn <= REPLY_WINDOW_MS;

/** Why no automatic send may go now, or null: the loop guard, the reply window, a QR number's hourly cap. */
export function autoBlocked(f) {
  if (f.lastRuleSendAt != null && f.now - f.lastRuleSendAt <= LOOP_MS) return 'once-in-12h';
  if (!replyOpen(f.message.at, f.now)) return 'replies-only';
  if (f.number.kind === 'qr' && f.ruleSendsLastHour >= QR_HOURLY_MAX) return 'hourly-cap';
  return null;
}

/** The wait before an automatic send: 2 to 5 s with typing shown on a QR number, none on the API. */
export const waitFor = (kind, rand = Math.random) => (kind === 'qr' ? QR_WAIT_MS.min + Math.round(Math.min(1, Math.max(0, rand())) * (QR_WAIT_MS.max - QR_WAIT_MS.min)) : 0);

const ORDER = ['words', 'first', 'closed'];

/**
 * The guards for one stored message, by code, in this order. `f`: { now, number { id, kind }, chat { id, kind, history },
 * message { direction, kind, body, at }, contact { optedOut, holder, holdUntil, isNew, first }, lastRuleSendAt,
 * ruleSendsLastHour, hours, rules (parsed), rand? }. →
 *   { action: 'stop', why }                       a group, history, its own message, an opted-out contact
 *   { action: 'opt-out' }                         the message says stop: mark the contact, send nothing
 *   { action: 'held', holder }                    a person holds the chat
 *   { action: 'rule', rule, text, file, delayMs } send this approved text
 *   { action: 'pick', rule, autoBlocked }         ask Tia to pick among the approved texts (rule: the Tia-picks rule)
 *   { action: 'waiting', why? }                   a person's turn (routing, a draft when asked)
 */
export function decide(f) {
  // A group, and a public thread (a rule never answers in public).
  if (f.chat.kind !== 'direct') return { action: 'stop', why: f.chat.kind };
  if (f.chat.history) return { action: 'stop', why: 'history' };
  if (f.message.direction !== 'in') return { action: 'stop', why: 'own' };
  if (f.contact.optedOut) return { action: 'stop', why: 'opted-out' };
  if (isOptOut(f.message.body)) return { action: 'opt-out' };
  if (f.contact.holder && Number(f.contact.holdUntil) > f.now) return { action: 'held', holder: f.contact.holder };
  const live = (f.rules || []).filter((r) => !ruleBlocked(r, f));
  let firing = null;
  for (const kind of ORDER) {
    firing = live.find((r) => r.when.kind === kind && matches(r, f));
    if (firing) break;
  }
  const blocked = autoBlocked(f);
  if (firing) {
    if (blocked) return { action: 'waiting', why: blocked };
    return { action: 'rule', rule: firing, text: firing.text, file: firing.file, delayMs: waitFor(f.number.kind, f.rand) };
  }
  const pick = live.find((r) => r.when.kind === 'pick');
  if (pick && answersFor(f.rules, f.number, f.contact).length) return { action: 'pick', rule: pick, autoBlocked: blocked };
  return { action: 'waiting' };
}

// ---- proposals ----

/**
 * One question asked by 5 or more contacts in a week with no answer from a rule. `rows`: [{ contact, body, at,
 * answered }]. → [{ words, count, sample }], the most asked first.
 */
export function proposalGroups(rows, now) {
  const groups = new Map();
  for (const r of rows) {
    if (!(now - r.at <= PROPOSAL_DAYS * 86400_000) || r.at > now) continue;
    const w = words(r.body);
    if (!w.length || w.length > PROPOSAL_MAX_WORDS) continue;
    const key = w.join(' ');
    const g = groups.get(key) || { words: key, open: new Set(), answered: new Set(), sample: r.body, at: 0 };
    (r.answered ? g.answered : g.open).add(r.contact);
    if (r.at >= g.at) {
      g.at = r.at;
      g.sample = r.body;
    }
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ words: g.words, count: [...g.open].filter((c) => !g.answered.has(c)).length, sample: g.sample }))
    .filter((g) => g.count >= PROPOSAL_CONTACTS)
    .sort((a, b) => b.count - a.count);
}
