// Desk's approvals (only what the owner approved goes to a customer): the rules as the owner keeps them, Tia's cards as a
// person sends them, and the check the outbox makes before a rule's text goes out.
//
//   rules    a draft until the owner's Approve of exactly the version and the text hash he saw (rule-approve's body);
//            any edit makes it a draft again (off, mode ask, the picks counted from 0). Only the owner's viewer adds,
//            edits, approves, switches, sets a mode or deletes: a member's viewer, Desk itself (SYSTEM) and so Tia can
//            not. On approval a rule is on only when all its numbers are API numbers: on a QR number (or "every
//            number") it stays off until he turns it on (WhatsApp's Terms name auto-messaging).
//   cards    Tia's draft or pick on a chat's newest message, and the owner's proposals. A card is never a send: only
//            a person's press sends it (the server's route card-send: once, before it expires, while the chat's newest
//            message is the one it was made on). A new card of a chat replaces the one before.
//   outbox   queueRuleSend puts the rule's approved text in the outbox (the server's queueOut, author rule);
//            outboxAllowed is the check right before the transport's send (guardSends, rulesparts.mjs): the rule
//            still approved, on and hashing the same, the row's text equal to it byte for byte, the chat not held,
//            the contact not opted out, the reply window open. Any other answer than null: the row is not sent.
//
// Only node: imports and Desk's own modules, so Desk's process loads it under its permissions.
import { LATE_MS, queueOut } from './outbox.mjs';
import { ID_PREFIX, SYSTEM, newId } from './store.mjs';
import { RECORDS } from './routes.list.mjs';
import { checkShape } from './shape.mjs';
import { mayAuto, normalize, replyOpen, textHash, words } from './rules.mjs';

/** How long a card of Tia's waits for a person (a chat may wait hours: the reply window). A proposal waits a week. */
export const CARD_TTL_MS = 24 * 3600_000;
export const PROPOSAL_TTL_MS = 7 * 86400_000;

export class ApproveError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ApproveError';
    this.code = code; // owner | person | shape | unknown | stale | used | expired | window | refused
  }
}

const ownerOnly = (viewer) => {
  if (!viewer || viewer.role !== 'owner') throw new ApproveError('owner', 'only the owner may do this');
};
/** The audit's name of a viewer. */
export const actorOf = (viewer) => (viewer.role === 'owner' ? 'owner' : viewer.role === 'member' ? `person:${viewer.id}` : 'system');

const json = (v, fallback) => {
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
};

/** A row of `rule` as the pure rules read it (rules.mjs). */
export function parseRule(row) {
  const when = json(row.when_json, { kind: 'words', words: [] });
  return {
    id: row.id,
    version: Number(row.version),
    state: row.state,
    on: Number(row.is_on) === 1,
    deleted: row.deleted_at != null,
    name: row.name,
    when: { kind: when.kind, words: Array.isArray(when.words) ? when.words : [] },
    toWhom: row.to_whom,
    numbers: json(row.numbers_json, []),
    text: row.then_text ?? null,
    file: row.then_file ?? null,
    assign: row.then_assign ?? null,
    stage: row.then_stage ?? null,
    mode: row.mode,
    picksUnchanged: Number(row.picks_unchanged),
    proposed: Number(row.proposed) === 1,
    approvedBy: row.approved_by ?? null,
    approvedAt: row.approved_at ?? null,
    textHash: row.text_hash ?? null,
    createdAt: row.created_at,
  };
}

/**
 * The route record `Rule` (routes.list.mjs). `textHash` is the approved hash, or for a draft the hash of its text as
 * it is now: the page sends it back with the version on Approve, so he approves what he saw. `file`: the server fills
 * the Media record of an attached file; here null.
 */
export function ruleRecord(row) {
  const r = parseRule(row);
  return {
    id: r.id, name: r.name, state: r.state, on: r.on, version: r.version, when: r.when, toWhom: r.toWhom, numbers: r.numbers,
    text: r.text, file: null, assign: r.assign, stage: r.stage, mode: r.mode, picksUnchanged: r.picksUnchanged, proposed: r.proposed,
    approvedAt: r.approvedAt, textHash: r.textHash ?? textHash(r.text, r.file),
  };
}

const RULE_COLUMNS = 'id, version, state, is_on, name, when_json, to_whom, numbers_json, then_text, then_file, then_assign, then_stage, mode, picks_unchanged, proposed, approved_by, approved_at, text_hash, created_at, updated_at, deleted_at';
const ruleRow = (sys, id) => sys.get(`SELECT ${RULE_COLUMNS} FROM rule WHERE id = ? AND deleted_at IS NULL`, id);
const mustRule = (sys, id) => {
  const row = ruleRow(sys, id);
  if (!row) throw new ApproveError('unknown', 'there is no such rule');
  return row;
};

/** Every rule that is not deleted, parsed, oldest first (inbound.mjs gives them to decide). */
export function liveRules(store) {
  return store.view(SYSTEM).all(`SELECT ${RULE_COLUMNS} FROM rule WHERE deleted_at IS NULL ORDER BY created_at, id`).map(parseRule);
}

/** A RuleIn (routes.list.mjs) checked strictly, and against the store: its numbers exist, the rule does something. */
function cleanRuleIn(sys, input) {
  let v;
  try {
    v = checkShape(RECORDS.RuleIn, input, 'rule', RECORDS);
  } catch (e) {
    throw new ApproveError('shape', e.message);
  }
  for (const n of v.numbers) {
    if (!sys.get('SELECT id FROM number WHERE id = ? AND removed_at IS NULL AND id IN (SELECT id FROM seen)', n)) throw new ApproveError('shape', `no such number: ${n}`);
  }
  if (new Set(v.numbers).size !== v.numbers.length) throw new ApproveError('shape', 'a number is named twice');
  const kind = v.when.kind;
  if (kind === 'words') {
    v.when.words = v.when.words.filter((w) => words(w).length);
    if (!v.when.words.length) throw new ApproveError('shape', 'a rule of words needs a word to look for');
  } else v.when.words = [];
  if (kind === 'pick' && (v.text != null || v.file != null)) throw new ApproveError('shape', 'Tia picks among the approved texts: this rule has no text of its own');
  const text = typeof v.text === 'string' && v.text.length ? v.text : null;
  if (kind !== 'pick' && !text && !v.file && !v.assign && !v.stage) throw new ApproveError('shape', 'the rule does nothing: give it a text, a file, a person or a stage');
  // A file on a rule waits for a way to upload one for a rule (the upload route takes a chat's file only).
  if (v.file) throw new ApproveError('shape', 'a file on a rule is not in this version: give it a text');
  if (v.assign && !sys.get('SELECT id FROM person WHERE id = ? AND removed_at IS NULL', v.assign)) throw new ApproveError('shape', 'no such person in Inbox');
  return { ...v, text, file: v.file ?? null, assign: v.assign ?? null, stage: v.stage ?? null };
}

/** The owner adds a rule: a draft, off. → the Rule record */
export function addRule(store, viewer, input, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const v = cleanRuleIn(sys, input);
    const id = newId(ID_PREFIX.rule);
    sys.run(
      `INSERT INTO rule (id, version, state, is_on, name, when_json, to_whom, numbers_json, then_text, then_file, then_assign, then_stage, mode, picks_unchanged, proposed, created_at, updated_at)
       VALUES (?, 1, 'draft', 0, ?, ?, ?, ?, ?, ?, ?, ?, 'ask', 0, 0, ?, ?)`,
      id, v.name, JSON.stringify(v.when), v.toWhom, JSON.stringify(v.numbers), v.text, v.file, v.assign, v.stage, now, now,
    );
    store.audit({ kind: 'rule-edit', actor: actorOf(viewer), at: now, detail: { rule: id, version: 1, hash: textHash(v.text, v.file) } });
    return ruleRecord(ruleRow(sys, id));
  });
}

/** The owner edits a rule: a draft again, off, mode ask, the picks from 0, the next version. → the Rule record */
export function editRule(store, viewer, id, input, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const was = mustRule(sys, id);
    const v = cleanRuleIn(sys, input);
    const version = Number(was.version) + 1;
    sys.run(
      `UPDATE rule SET version = ?, state = 'draft', is_on = 0, name = ?, when_json = ?, to_whom = ?, numbers_json = ?, then_text = ?, then_file = ?, then_assign = ?, then_stage = ?,
       mode = 'ask', picks_unchanged = 0, approved_by = NULL, approved_at = NULL, text_hash = NULL, updated_at = ? WHERE id = ?`,
      version, v.name, JSON.stringify(v.when), v.toWhom, JSON.stringify(v.numbers), v.text, v.file, v.assign, v.stage, now, id,
    );
    store.audit({ kind: 'rule-edit', actor: actorOf(viewer), at: now, detail: { rule: id, version, hash: textHash(v.text, v.file) } });
    return ruleRecord(ruleRow(sys, id));
  });
}

/**
 * The owner's Approve of the version and the text hash he saw: anything changed since is refused. On when every
 * number of the rule is an API number; else off until he turns it on (WhatsApp's Terms name auto-messaging). → the Rule record
 */
export function approveRule(store, viewer, id, { version, hash }, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const row = mustRule(sys, id);
    const r = parseRule(row);
    const h = textHash(r.text, r.file);
    if (version !== r.version || hash !== h) throw new ApproveError('stale', 'the rule changed since you saw it: look at it again, then approve');
    if (r.when.kind !== 'pick' && !r.text && !r.file && !r.assign && !r.stage) throw new ApproveError('shape', 'the rule does nothing');
    const numbers = r.numbers.length ? r.numbers.map((n) => sys.get('SELECT kind FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n)?.kind) : ['every'];
    const on = numbers.every((k) => k === 'api') ? 1 : 0;
    sys.run("UPDATE rule SET state = 'approved', is_on = ?, proposed = 0, approved_by = ?, approved_at = ?, text_hash = ?, updated_at = ? WHERE id = ?", on, viewer.id, now, h, now, id);
    store.audit({ kind: 'approve', actor: actorOf(viewer), at: now, detail: { rule: id, version: r.version, hash: h, on: on === 1 } });
    return ruleRecord(ruleRow(sys, id));
  });
}

/** The owner's switch. A draft cannot be turned on (approve it first). → the Rule record */
export function switchRule(store, viewer, id, on, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  if (typeof on !== 'boolean') throw new ApproveError('shape', 'on is true or false');
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const r = parseRule(mustRule(sys, id));
    if (on && r.state !== 'approved') throw new ApproveError('refused', 'approve it first, then turn it on');
    sys.run('UPDATE rule SET is_on = ?, updated_at = ? WHERE id = ?', on ? 1 : 0, now, id);
    store.audit({ kind: 'rule-switch', actor: actorOf(viewer), at: now, detail: { rule: id, on } });
    return ruleRecord(ruleRow(sys, id));
  });
}

/** The owner's mode of a Tia-picks rule: auto only after 10 of her picks went out unchanged. → the Rule record */
export function setRuleMode(store, viewer, id, mode, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  if (mode !== 'ask' && mode !== 'auto') throw new ApproveError('shape', 'mode is ask or auto');
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const r = parseRule(mustRule(sys, id));
    if (mode === 'auto' && !mayAuto(r)) throw new ApproveError('refused', 'Send by itself comes after 10 of her picks went out unchanged, on an approved Tia-picks rule');
    sys.run('UPDATE rule SET mode = ?, updated_at = ? WHERE id = ?', mode, now, id);
    store.audit({ kind: 'rule-switch', actor: actorOf(viewer), at: now, detail: { rule: id, mode } });
    return ruleRecord(ruleRow(sys, id));
  });
}

/** The owner deletes a rule (kept as a row for the audit, never used again). */
export function deleteRule(store, viewer, id, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  const sys = store.view(SYSTEM);
  store.tx(() => {
    mustRule(sys, id);
    sys.run('UPDATE rule SET deleted_at = ?, is_on = 0, updated_at = ? WHERE id = ?', now, now, id);
    store.audit({ kind: 'rule-edit', actor: actorOf(viewer), at: now, detail: { rule: id, deleted: true } });
  });
  return { ok: true };
}

// ---- cards ----

const CARD_COLUMNS = 'card.id, card.kind, card.chat_id, card.rule_id, card.body, card.answer_id, card.before_id, card.made_by, card.state, card.created_at, card.expires_at';
/** Tia marks a card "needs a person" by its maker: `tia` or `tia:person`. */
export const TIA_PERSON = 'tia:person';

/** The route record `Card` of a row. */
export function cardRecord(row) {
  return {
    id: row.id, kind: row.kind, body: row.body ?? null, rule: row.rule_id ?? null, madeBy: row.made_by === TIA_PERSON ? 'tia' : row.made_by,
    expiresAt: row.expires_at ?? null, person: row.made_by === TIA_PERSON,
  };
}

const newestIn = (v, chatId) => v.get('SELECT id FROM message WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY at DESC, rowid DESC LIMIT 1', chatId)?.id ?? null;

/**
 * A card of Tia's on a chat (Desk itself makes it: SYSTEM), on the chat's newest message; the chat's pending draft or
 * pick before it is discarded. → the Card record
 */
export function makeCard(store, { kind, chatId, ruleId = null, answerId = null, body = null, madeBy = 'tia', now = Date.now(), ttlMs = CARD_TTL_MS }) {
  if (kind !== 'draft' && kind !== 'pick') throw new ApproveError('shape', 'a chat card is a draft or a pick');
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const chat = sys.get('SELECT id, kind FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', chatId);
    if (!chat) throw new ApproveError('unknown', 'there is no such chat');
    if (chat.kind !== 'direct') throw new ApproveError('refused', 'no draft and no pick in a group');
    sys.run("UPDATE card SET state = 'discarded', used_at = ? WHERE chat_id = ? AND state = 'pending' AND kind IN ('draft', 'pick') AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", now, chatId);
    const id = newId(ID_PREFIX.card);
    sys.run(
      'INSERT INTO card (id, kind, chat_id, rule_id, body, answer_id, before_id, made_by, state, created_at, expires_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ? IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))',
      id, kind, chatId, ruleId, body, answerId, newestIn(sys, chatId), madeBy, 'pending', now, now + ttlMs, chatId,
    );
    return cardRecord(sys.get(`SELECT ${CARD_COLUMNS} FROM card WHERE card.id = ? AND card.chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))`, id));
  });
}

// ---- the outbox of a rule ----

/**
 * A rule's approved text into the outbox (Desk itself, after decide said so), through the server's queueOut: once per rule
 * and message (the key), `delayMs` later (2 to 5 s on a QR number). `answerOf`: the Tia-picks rule when this is her
 * pick sent by itself. → the outbox id
 */
export function queueRuleSend(store, { rule, chatId, messageId, now = Date.now(), delayMs = 0, answerOf = null }) {
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const row = ruleRow(sys, rule.id);
    const r = row && parseRule(row);
    if (!r || r.state !== 'approved' || !r.on || r.textHash !== textHash(r.text, r.file) || r.textHash !== rule.textHash) throw new ApproveError('refused', 'the rule is not approved and on as it was');
    if (!r.text || r.file) throw new ApproveError('refused', 'the rule has no text to send');
    const chat = sys.get('SELECT id, number_id, contact_id FROM chat WHERE id = ? AND kind = ? AND number_id IN (SELECT id FROM seen)', chatId, 'direct');
    if (!chat) throw new ApproveError('refused', 'a rule answers a direct chat only');
    const key = `${RULE_KEY}${r.id}:${messageId}`;
    const had = sys.get('SELECT id FROM outbox WHERE key = ? AND number_id IN (SELECT id FROM seen)', key);
    const id = queueOut(sys, { key, chat: chat.id, number: chat.number_id, author: 'rule', authorId: r.id, body: r.text, at: now + delayMs });
    if (!had) store.audit({ kind: 'send', actor: answerOf ? 'tia' : `rule:${r.id}`, number: chat.number_id, chat: chat.id, contact: chat.contact_id, at: now, detail: { outbox: id, rule: r.id, hash: r.textHash, queued: true, ...(answerOf ? { picks: answerOf } : {}) } });
    return id;
  });
}
/** The outbox key of a rule's send starts so. */
export const RULE_KEY = 'rule:';

const sendGates = new Map();
/** The check right before the send for rows of `author` ('followup', 'campaign'): (store, outboxId, now) → null to send, else why not. */
export function addSendGate(author, gate) {
  sendGates.set(author, gate);
}

/**
 * The check right before an outbox row of a rule goes to the transport: null when it may go, else why not ('gone',
 * 'deleted', 'draft', 'off', 'text-changed', 'group', 'held', 'opted-out', 'replies-only'). A person's row is his press
 * (the server checks it at his send): stopped only when he was removed ('person-removed') or its set time is long past
 * ('missed').
 */
export function outboxAllowed(store, outboxId, now = Date.now()) {
  const sys = store.view(SYSTEM);
  const o = sys.get(
    `SELECT outbox.author, outbox.author_id, outbox.tries, outbox.next_at, outbox.created_at, outbox.body, outbox.media, outbox.template, chat.kind AS chat_kind, chat.last_in, contact.opted_out, contact.holder, contact.hold_until
     FROM outbox JOIN chat ON chat.id = outbox.chat_id LEFT JOIN contact ON contact.id = chat.contact_id WHERE outbox.id = ? AND outbox.number_id IN (SELECT id FROM seen)`,
    outboxId,
  );
  if (!o) return 'gone';
  if (o.author === 'person') {
    // A member removed since he wrote it: nothing of his goes any more.
    if (o.author_id !== 'owner' && !sys.get("SELECT 1 AS one FROM person WHERE id = ? AND removed_at IS NULL", o.author_id)) return 'person-removed';
    // A message set for a time or waiting for its next try, reached long after it (the computer slept): the person decides.
    return (o.tries || o.next_at - o.created_at > 60_000) && now - o.next_at > LATE_MS ? 'missed' : null;
  }
  // A follow-up or a campaign is checked by the feature that queued it; without its check nothing of it goes.
  if (o.author !== 'rule') return sendGates.has(o.author) ? sendGates.get(o.author)(store, outboxId, now) : 'no-gate';
  const row = sys.get(`SELECT ${RULE_COLUMNS} FROM rule WHERE id = ?`, o.author_id);
  if (!row) return 'gone';
  const r = parseRule(row);
  if (r.deleted) return 'deleted';
  if (r.state !== 'approved') return 'draft';
  if (!r.on) return 'off';
  if (o.media || o.template || o.body !== r.text || textHash(r.text, r.file) !== r.textHash || textHash(o.body, null) !== r.textHash) return 'text-changed';
  if (o.chat_kind !== 'direct') return 'group';
  if (Number(o.opted_out) === 1) return 'opted-out';
  if (o.holder && Number(o.hold_until) > now) return 'held';
  if (!replyOpen(o.last_in, now)) return 'replies-only';
  return null;
}

// ---- proposals (one question 5 times in a week with no answer) ----

/**
 * A proposal: a draft rule of the question's words (marked proposed), with Tia's suggested text when she gave one,
 * and a card for the owner. Never approved by itself. One per question: null when a rule of these words is there.
 * → { rule, card } or null
 */
export function makeProposal(store, { words: key, count, sample, text = null, now = Date.now() }) {
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const have = liveRules(store).some((r) => r.when.kind === 'words' && r.when.words.some((w) => normalize(w) === key));
    if (have) return null;
    const id = newId(ID_PREFIX.rule);
    const phrase = String(sample).slice(0, 200);
    sys.run(
      `INSERT INTO rule (id, version, state, is_on, name, when_json, to_whom, numbers_json, then_text, mode, picks_unchanged, proposed, created_at, updated_at)
       VALUES (?, 1, 'draft', 0, ?, ?, 'everyone', '[]', ?, 'ask', 0, 1, ?, ?)`,
      id, phrase.slice(0, 60), JSON.stringify({ kind: 'words', words: [phrase] }), text, now, now,
    );
    const card = newId(ID_PREFIX.card);
    sys.run(
      "INSERT INTO card (id, kind, rule_id, body, made_by, state, created_at, expires_at) SELECT ?, 'proposal', ?, ?, 'tia', 'pending', ?, ? WHERE EXISTS (SELECT 1 FROM seen)",
      card, id, `${count} people asked this week: ${phrase}`, now, now + PROPOSAL_TTL_MS,
    );
    return { rule: id, card };
  });
}

const proposalRow = (sys, cardId, now) => sys.get("SELECT id, rule_id FROM card WHERE id = ? AND kind = 'proposal' AND state = 'pending' AND expires_at > ? AND EXISTS (SELECT 1 FROM seen)", cardId, now);

/** The owner accepts a proposal: its rule stays a draft for him to finish and approve. → the Rule record */
export function acceptProposal(store, viewer, cardId, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const c = proposalRow(sys, cardId, now);
    if (!c) throw new ApproveError('unknown', 'there is no such proposal waiting');
    sys.run("UPDATE card SET state = 'sent', used_at = ?, used_by = ? WHERE id = ? AND EXISTS (SELECT 1 FROM seen)", now, viewer.id, cardId);
    sys.run('UPDATE rule SET proposed = 0, updated_at = ? WHERE id = ?', now, c.rule_id);
    return ruleRecord(mustRule(sys, c.rule_id));
  });
}

/** The owner dismisses a proposal: its draft rule goes. */
export function dismissProposal(store, viewer, cardId, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  const sys = store.view(SYSTEM);
  store.tx(() => {
    const c = proposalRow(sys, cardId, now);
    if (!c) throw new ApproveError('unknown', 'there is no such proposal waiting');
    sys.run("UPDATE card SET state = 'discarded', used_at = ?, used_by = ? WHERE id = ? AND EXISTS (SELECT 1 FROM seen)", now, viewer.id, cardId);
    sys.run("UPDATE rule SET deleted_at = ?, updated_at = ? WHERE id = ? AND proposed = 1 AND state = 'draft'", now, now, c.rule_id);
  });
  return { ok: true };
}

/** The Rules screen (route rules): every rule and the proposals waiting. Owner only. */
export function listRules(store, viewer, { now = Date.now() } = {}) {
  ownerOnly(viewer);
  const v = store.view(viewer);
  const rules = v.all(`SELECT ${RULE_COLUMNS} FROM rule WHERE deleted_at IS NULL ORDER BY proposed DESC, created_at, id`).map(ruleRecord);
  const proposals = v.all(`SELECT ${CARD_COLUMNS} FROM card WHERE card.kind = 'proposal' AND card.state = 'pending' AND card.expires_at > ? AND EXISTS (SELECT 1 FROM seen) ORDER BY card.created_at DESC`, now).map(cardRecord);
  return { rules, proposals };
}
