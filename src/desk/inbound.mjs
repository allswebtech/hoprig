// The steps after a message is stored: the store's ingest result of a live message in, and then, in this
// order, by code (rules.mjs decide): a group stops, history stops, an opted-out contact stops, an opt-out word marks
// the contact, a chat a person holds is his, a rule that matches sends its approved text (through the outbox, which
// checks it again right before the send: approve.mjs outboxAllowed), "Tia picks" asks her to choose among the approved
// texts, else the chat waits: given to a person by the routing rule (he is told in the closed kind chat-given), the
// owner's phones get one push when a chat starts to wait, and Tia drafts when "Tia drafts by herself" is on.
//
// Whoever stores a transport's events calls afterIngest with each result (Desk's server). deps: { call (the local
// API to the dashboard with the local key), now, rand, address (Desk's public address for the links; asked of the
// dashboard when missing) }. A failure of Tia or of a tell never undoes the stored message.
import { SYSTEM } from './store.mjs';
import { assignChat, routeChat, setting } from './assign.mjs';
import { liveRules, queueRuleSend } from './approve.mjs';
import { decide } from './rules.mjs';
import { draftFor, pickFor } from './tia.mjs';
import { chatLink, pushOwner, tellPerson } from './tell.mjs';

// His own chats only: what he wrote under a public post is no part of the conversation with him.
const inContactChats = 'chat_id IN (SELECT id FROM chat WHERE kind = \'direct\' AND contact_id = ? AND number_id IN (SELECT id FROM seen))';

/** The facts decide() needs about one stored message. → the facts, or null when it is not a live message in a chat. */
export function factsOf(store, messageId, now) {
  const sys = store.view(SYSTEM);
  const m = sys.get(
    `SELECT message.id, message.direction, message.kind, message.body, message.at, message.history, chat.id AS chat_id, chat.kind AS chat_kind, chat.contact_id, chat.unread, number.id AS number_id, number.kind AS number_kind
     FROM message JOIN chat ON chat.id = message.chat_id JOIN number ON number.id = chat.number_id WHERE message.id = ? AND chat.number_id IN (SELECT id FROM seen)`,
    messageId,
  );
  if (!m) return null;
  const contact = m.contact_id
    ? sys.get('SELECT id, opted_out, holder, hold_until, assignee FROM contact WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', m.contact_id)
    : null;
  const c = m.contact_id;
  const known = c ? sys.get(`SELECT 1 AS k FROM message WHERE ${inContactChats} AND (history = 1 OR author = ?) LIMIT 1`, c, 'phone') : null;
  const ins = c ? Number(sys.get(`SELECT count(*) AS n FROM message WHERE ${inContactChats} AND direction = 'in' AND history = 0`, c).n) : 0;
  const lastRule = c ? sys.get(`SELECT max(created_at) AS at FROM outbox WHERE ${inContactChats} AND author = ? AND number_id IN (SELECT id FROM seen)`, c, 'rule').at : null;
  const hour = Number(sys.get('SELECT count(*) AS n FROM outbox WHERE number_id = ? AND author = ? AND created_at > ? AND number_id IN (SELECT id FROM seen)', m.number_id, 'rule', now - 3600_000).n);
  return {
    now,
    number: { id: m.number_id, kind: m.number_kind },
    chat: { id: m.chat_id, kind: m.chat_kind, history: Number(m.history) === 1, unread: Number(m.unread) },
    message: { id: m.id, direction: m.direction, kind: m.kind, body: m.body, at: Number(m.at) },
    contact: {
      id: c,
      optedOut: !!contact && Number(contact.opted_out) === 1,
      holder: contact?.holder ?? null,
      holdUntil: contact?.hold_until ?? null,
      assignee: contact?.assignee ?? null,
      isNew: !known,
      first: ins === 1,
    },
    lastRuleSendAt: lastRule == null ? null : Number(lastRule),
    ruleSendsLastHour: hour,
    hours: setting(store, 'hours', null),
    rules: liveRules(store),
  };
}

async function tellAssigned(store, deps, chatId, who) {
  if (!who) return null;
  let address = deps.address;
  if (!address) {
    try {
      address = (await deps.call('GET /api/desk/address', null))?.url || null;
    } catch {
      address = null;
    }
  }
  if (!address) return 'no-address';
  return tellPerson(store, deps, { person: who, kind: 'chat-given', link: chatLink(address, chatId), address });
}

const optOut = (store, f, now) => {
  store.view(SYSTEM).run('UPDATE contact SET opted_out = 1 WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', f.contact.id);
  store.audit({ kind: 'opt-out', actor: 'system', number: f.number.id, chat: f.chat.id, contact: f.contact.id, at: now });
};

/**
 * A STOP counts the moment it is stored, before the steps that wait their turn (one of them may wait long for Tia):
 * a campaign or a follow-up sends meanwhile. The steps then find the contact opted out.
 */
export function markStop(store, res, now) {
  if (!res || res.type !== 'message' || !res.stored || res.history) return;
  const f = factsOf(store, res.messageId, now);
  if (f && decide(f).action === 'opt-out') optOut(store, f, now);
}

/**
 * The steps for one ingest result (store.ingest's answer). Only a newly stored live message goes on: a duplicate, history, a
 * status, a group event do nothing here. → { action, ... } what was done (for the live page and the tests)
 */
export async function afterIngest(store, res, deps) {
  if (!res || res.type !== 'message' || !res.stored || res.history) return { action: 'none' };
  const now = deps.now ?? Date.now();
  const f = factsOf(store, res.messageId, now);
  if (!f) return { action: 'none' };
  const d = decide({ ...f, rand: deps.rand });
  const sys = store.view(SYSTEM);
  switch (d.action) {
    case 'stop':
    case 'held':
      return d;
    case 'opt-out':
      optOut(store, f, now);
      return d;
    case 'rule': {
      const out = { action: 'rule', rule: d.rule.id, outbox: null, assigned: null, told: null };
      if (d.text || d.file) out.outbox = queueRuleSend(store, { rule: d.rule, chatId: f.chat.id, messageId: f.message.id, now, delayMs: d.delayMs });
      if (d.rule.stage) {
        sys.run('UPDATE contact SET stage = ? WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', d.rule.stage, f.contact.id);
        store.audit({ kind: 'stage', actor: `rule:${d.rule.id}`, number: f.number.id, chat: f.chat.id, contact: f.contact.id, at: now, detail: { stage: d.rule.stage } });
      }
      if (d.rule.assign && !f.contact.assignee) {
        try {
          const a = assignChat(store, SYSTEM, f.chat.id, d.rule.assign, { now, actor: `rule:${d.rule.id}` });
          out.assigned = a.assignee;
          out.told = await tellAssigned(store, deps, f.chat.id, a.tell);
        } catch {
          out.assigned = null; // the person left Desk or no longer sees the number: the chat waits for the routing rule
        }
      }
      return out;
    }
    case 'pick': {
      const p = await pickFor(store, f.chat.id, d.rule, { call: deps.call, now, rand: deps.rand, messageId: f.message.id, autoBlocked: d.autoBlocked, contact: f.contact });
      const told = p.routed ? await tellAssigned(store, deps, f.chat.id, p.routed.tell) : null;
      return { action: 'pick', card: p.card?.id ?? null, outbox: p.outbox ?? null, assigned: p.routed?.assignee ?? null, told, resting: p.resting };
    }
    default: {
      const out = { action: 'waiting', why: d.why ?? null, assigned: null, told: null, card: null, pushed: false, resting: false };
      const routed = f.contact.assignee ? null : routeChat(store, f.chat.id, { now });
      if (routed) {
        out.assigned = routed.assignee;
        out.told = await tellAssigned(store, deps, f.chat.id, routed.tell);
      }
      // One push when a chat starts to wait (its first unread message), never for a group (groups would drown the inbox).
      if (f.chat.unread === 1) out.pushed = await pushOwner(deps, { kind: 'chat-waits', count: 1 });
      if (setting(store, 'tiaDrafts', false) === true) {
        const r = await draftFor(store, SYSTEM, f.chat.id, { call: deps.call, now });
        out.card = r.card?.id ?? null;
        out.resting = r.resting;
        if (r.routed && !out.assigned) {
          out.assigned = r.routed.assignee;
          out.told = await tellAssigned(store, deps, f.chat.id, r.routed.tell);
        }
      }
      return out;
    }
  }
}
