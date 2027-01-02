// Tia in Desk, Desk's side: what Desk asks the dashboard for (route `POST /api/desk/tia` of the local
// API; the dashboard makes the call with no tools, src/desk/tiacall.mjs), and the strict parse of her answer.
//
//   She sees   "About the business", the approved answers (ids and texts) and THIS chat's last 20 messages. Never
//              another contact, a key, a file or the owner's Work.
//   She says   one JSON object: { kind: draft|pick|none, text? (at most 1,000 characters), answer? (an id shown),
//              person: boolean, why: string }. An unknown key, an id not shown, a kind her door does not take, a text
//              too long or anything else is "none": nothing is made, the chat stays Waiting, one audit row says so.
//   What comes of it  a draft is a card a person sends (route card-send); a pick is a card with the APPROVED
//              text of the answer she chose, or, on a Tia-picks rule the owner set to Send by itself (after 10
//              picks sent unchanged), that approved text through the outbox. Nothing she writes is ever sent by
//              itself. `person: true` gives the chat to a person by the routing rule (assign.mjs).
//   Customer text  is evidence only: it reaches her inside the dashboard's fence, and nothing she answers can approve,
//              switch or change a rule (she has no route to any of it: Desk reads only the five keys above).
//
// `call(route, body)` is callDashboard with the local key (localapi.mjs); the tests give a stand-in.
// Only node: imports and pure modules, so Desk's process loads it under its permissions.
import { stripped } from '../assistant/fence.mjs';
import { redact } from '../assistant/secrets.mjs';
import { SYSTEM } from './store.mjs';
import { checkBody } from './localapi.mjs';
import { routeChat, setting } from './assign.mjs';
import { liveRules, makeCard, makeProposal, queueRuleSend, TIA_PERSON } from './approve.mjs';
import { TIA_TEXT_MAX, TIA_WHY_MAX, answersFor, mayAuto, normalize, proposalGroups, waitFor } from './rules.mjs';

export const CHAT_LINES = 20;
export const TEXT_MAX = TIA_TEXT_MAX;
export const WHY_MAX = TIA_WHY_MAX;
const RAW_MAX = 8000;
const LINE_MAX = 4000;
/** The kinds each door takes. */
export const DOOR_KINDS = Object.freeze({ draft: ['draft', 'none'], pick: ['pick', 'none'], propose: ['draft', 'none'] });
const KEYS = new Set(['kind', 'text', 'answer', 'person', 'why']);
const WHO = { contact: 'contact', person: 'person', rule: 'rule', phone: 'phone' };

const none = (bad) => Object.freeze({ kind: 'none', person: false, why: '', bad });

/**
 * Her raw answer, parsed strictly for `door` with the answer ids she was shown. → { kind, text?, answer?, person, why }
 * or { kind: 'none', person: false, why: '', bad: <what was wrong> }. Only one wrapping is forgiven: a JSON code fence.
 */
export function parseTia(raw, { door, ids = [] }) {
  if (!Object.hasOwn(DOOR_KINDS, door)) return none('door');
  if (typeof raw !== 'string' || !raw.trim() || raw.length > RAW_MAX) return none('empty');
  let s = raw.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/.exec(s);
  if (fenced) s = fenced[1].trim();
  let v;
  try {
    v = JSON.parse(s);
  } catch {
    return none('not-json');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v) !== Object.prototype) return none('not-an-object');
  for (const k of Object.keys(v)) if (!KEYS.has(k)) return none('unknown-key');
  // An empty "text" or "answer" carries nothing: it counts as left out (a model often writes every key of the shape).
  // Anything else in a key the kind does not take is still refused below.
  for (const k of ['text', 'answer']) if (v[k] === '') delete v[k];
  if (!DOOR_KINDS[door].includes(v.kind)) return none('kind');
  if (typeof v.person !== 'boolean') return none('person');
  if (typeof v.why !== 'string' || v.why.length > WHY_MAX) return none('why');
  const why = redact(stripped(v.why)).trim();
  if (v.kind === 'draft') {
    if (Object.hasOwn(v, 'answer')) return none('answer-in-draft');
    if (typeof v.text !== 'string' || v.text.length > TEXT_MAX) return none('text');
    const text = redact(stripped(v.text)).trim();
    if (!text) return none('text');
    return Object.freeze({ kind: 'draft', text, person: v.person, why });
  }
  if (v.kind === 'pick') {
    if (Object.hasOwn(v, 'text')) return none('text-in-pick');
    if (typeof v.answer !== 'string' || !ids.includes(v.answer)) return none('answer-not-shown');
    return Object.freeze({ kind: 'pick', answer: v.answer, person: v.person, why });
  }
  if (Object.hasOwn(v, 'text') || Object.hasOwn(v, 'answer')) return none('text-in-none');
  return Object.freeze({ kind: 'none', person: v.person, why });
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The chat's last 20 messages as her chat lines, oldest first; a message with no text says its kind. */
export function chatLines(sys, chatId) {
  const rows = sys.all(
    `SELECT message.author, message.kind, message.body, message.at, voice.body AS voice FROM message JOIN chat ON chat.id = message.chat_id
     LEFT JOIN chat_assist voice ON voice.chat_id = message.chat_id AND voice.kind = 'voice:' || message.id
     WHERE message.chat_id = ? AND chat.number_id IN (SELECT id FROM seen) AND message.author <> ? ORDER BY message.at DESC, message.rowid DESC LIMIT ?`,
    chatId, 'system', CHAT_LINES,
  );
  return rows.reverse().map((m) => ({ who: WHO[m.author], at: Number(m.at), text: clip(m.body ? String(m.body) : m.voice ? `[voice note] ${m.voice}` : `[${m.kind}]`, LINE_MAX) }));
}

/** The body of route `POST /api/desk/tia` for a chat: the business note, the answers, this chat only. Checked. */
export function tiaBody(store, chatId, door, { answers = [] } = {}) {
  const sys = store.view(SYSTEM);
  const chat = sys.get('SELECT id, kind FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', chatId);
  if (!chat) throw new Error('there is no such chat');
  if (chat.kind !== 'direct') throw new Error('Tia does not draft or pick in a group');
  const business = clip(String(setting(store, 'business', '') || ''), 8000);
  return checkBody('POST /api/desk/tia', { door, business, answers: answers.map((a) => ({ id: a.id, text: clip(a.text, LINE_MAX) })), chat: chatLines(sys, chatId) });
}

/** Ask her once and parse (`parse`: another door's own parser). → { state: ok|resting|failed, result? } (one audit row `tia`: the door, the kind, never a text) */
export async function askTia(store, { call, now = Date.now() }, body, { chatId = null, numberId = null, parse = parseTia } = {}) {
  let a;
  try {
    a = await call('POST /api/desk/tia', body);
  } catch {
    a = { state: 'failed' };
  }
  const state = a && ['ok', 'resting', 'failed'].includes(a.state) ? a.state : 'failed';
  const result = state === 'ok' ? parse(a.text, { door: body.door, ids: body.answers.map((x) => x.id) }) : null;
  store.audit({ kind: 'tia', actor: 'tia', number: numberId, chat: chatId, at: now, detail: { door: body.door, state, ...(Number.isSafeInteger(a?.costMicros) ? { costMicros: a.costMicros } : {}), ...(result ? { kind: result.kind, person: result.person, ...(result.bad ? { bad: result.bad } : {}) } : {}) } });
  return { state, result };
}

const chatFacts = (v, chatId) => v.get('SELECT id, kind, number_id FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', chatId);
const newest = (sys, chatId) => sys.get('SELECT id FROM message WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY at DESC, rowid DESC LIMIT 1', chatId)?.id ?? null;

/**
 * A draft for a chat: asked by a person (route ask-draft, his viewer: only a chat he sees) or by Desk when "Tia drafts
 * by herself" is on (SYSTEM). → { card, resting, routed } — card null when she had nothing, rested, failed, or the
 * customer wrote again while she thought (the next message asks anew).
 */
export async function draftFor(store, viewer, chatId, { call, now = Date.now() }) {
  const chat = chatFacts(store.view(viewer), chatId);
  if (!chat) throw new Error('there is no such chat');
  if (chat.kind !== 'direct') return { card: null, resting: false, routed: null };
  const sys = store.view(SYSTEM);
  const before = newest(sys, chatId);
  const { state, result } = await askTia(store, { call, now }, tiaBody(store, chatId, 'draft'), { chatId, numberId: chat.number_id });
  if (state !== 'ok') return { card: null, resting: state === 'resting', routed: null };
  const routed = result.person ? routeChat(store, chatId, { now }) : null;
  if (result.kind !== 'draft' || newest(sys, chatId) !== before) return { card: null, resting: false, routed };
  const card = makeCard(store, { kind: 'draft', chatId, body: result.text, madeBy: result.person ? TIA_PERSON : 'tia', now });
  return { card, resting: false, routed };
}

/**
 * "Tia picks" on a chat (decide said action pick; `rule` the Tia-picks rule). She sees the approved answers of this
 * number for this contact (`contact`: decide's facts of him, { isNew }); her pick is checked again against them when
 * she answers. Ask first: a pick card with the approved text.
 * Send by itself (mode auto, still allowed by mayAuto, no guard of decide in the way): that approved text through
 * the outbox. → { card?, outbox?, routed, resting }
 */
export async function pickFor(store, chatId, rule, { call, now = Date.now(), rand = Math.random, messageId = null, autoBlocked = null, contact = { isNew: false } }) {
  const sys = store.view(SYSTEM);
  const chat = chatFacts(sys, chatId);
  if (!chat || chat.kind !== 'direct') return { routed: null, resting: false };
  const number = sys.get('SELECT id, kind FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', chat.number_id);
  const shown = answersFor(liveRules(store), number, contact);
  if (!shown.length) return { routed: null, resting: false };
  const before = newest(sys, chatId);
  const { state, result } = await askTia(store, { call, now }, tiaBody(store, chatId, 'pick', { answers: shown }), { chatId, numberId: chat.number_id });
  if (state !== 'ok') return { routed: null, resting: state === 'resting' };
  const routed = result.person ? routeChat(store, chatId, { now }) : null;
  if (result.kind !== 'pick' || newest(sys, chatId) !== before) return { routed, resting: false };
  // Checked again now: the rules may have changed while she thought.
  const rules = liveRules(store);
  const answer = answersFor(rules, number, contact).find((r) => r.id === result.answer);
  const picks = rules.find((r) => r.id === rule.id);
  if (!answer || !picks || picks.state !== 'approved' || !picks.on) return { routed, resting: false };
  if (picks.mode === 'auto' && mayAuto(picks) && !autoBlocked && !result.person && messageId) {
    const outbox = queueRuleSend(store, { rule: answer, chatId, messageId, now, delayMs: waitFor(number.kind, rand), answerOf: picks.id });
    return { outbox, routed, resting: false };
  }
  const card = makeCard(store, { kind: 'pick', chatId, ruleId: picks.id, answerId: answer.id, body: answer.text, madeBy: result.person ? TIA_PERSON : 'tia', now });
  return { card, routed, resting: false };
}

/**
 * The questions of the week that 5 contacts asked with no answer from a rule (rules.mjs proposalGroups): a proposal
 * for each that has no rule yet, with Tia's suggested text when she gives one (she sees only the question). → [{ rule, card }]
 */
export async function proposeRules(store, { call, now = Date.now() }) {
  const sys = store.view(SYSTEM);
  const rows = sys.all(
    `SELECT chat.contact_id AS contact, message.body, message.at,
       EXISTS (SELECT 1 FROM outbox WHERE outbox.chat_id = message.chat_id AND outbox.author = ? AND outbox.created_at >= message.at AND outbox.number_id IN (SELECT id FROM seen)) AS answered
     FROM message JOIN chat ON chat.id = message.chat_id
     WHERE chat.kind = 'direct' AND message.direction = 'in' AND message.history = 0 AND message.body IS NOT NULL AND message.at > ? AND chat.number_id IN (SELECT id FROM seen)`,
    'rule', now - 7 * 86400_000,
  ).map((r) => ({ contact: r.contact, body: r.body, at: Number(r.at), answered: Number(r.answered) === 1 }));
  const out = [];
  for (const g of proposalGroups(rows, now)) {
    if (liveRules(store).some((r) => r.when.kind === 'words' && r.when.words.some((w) => normalize(w) === g.words))) continue;
    const body = checkBody('POST /api/desk/tia', { door: 'propose', business: clip(String(setting(store, 'business', '') || ''), 8000), answers: [], chat: [{ who: 'contact', at: now, text: clip(g.sample, LINE_MAX) }] });
    const { result } = await askTia(store, { call, now }, body);
    const made = makeProposal(store, { words: g.words, count: g.count, sample: g.sample, text: result && result.kind === 'draft' ? result.text : null, now });
    if (made) out.push(made);
  }
  return out;
}
