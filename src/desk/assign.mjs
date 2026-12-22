// Desk's assignment: who has a chat, and who holds it.
//   assign   by hand (route assign: a person who sees the chat gives it to a person who sees its number, or takes it
//            back to nobody), or by the routing rule the owner set (setting `routing`): `in-turn` among the people
//            marked Available who see the number (the cursor in setting `routingCursor`), `per-number` the number's
//            `route_to` person while he is Available, `none`. A chat that has its person is not routed again. A
//            group is never assigned (its rows have no contact).
//   hold     a person's reply takes the chat for 12 h (the server's send and card-send; Hand back is its route):
//            rules.mjs decide reads the hold and answers nothing while it lasts.
// The one to tell comes back as `tell` (a member who did not do it himself); the caller asks tell.mjs.
//
// Only node: imports and Desk's own modules, so Desk's process loads it under its permissions.
import { SYSTEM } from './store.mjs';

export const ROUTINGS = Object.freeze(['in-turn', 'per-number', 'none']);

export class AssignError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AssignError';
    this.code = code;
  }
}

const actorOf = (viewer) => (viewer.role === 'owner' ? 'owner' : viewer.role === 'member' ? `person:${viewer.id}` : 'system');

/** A setting's value (setting is the owner's table: read through Desk's own view). */
export function setting(store, key, fallback = null) {
  const row = store.view(SYSTEM).get('SELECT value FROM setting WHERE key = ?', key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}
function putSetting(store, key, value) {
  store.view(SYSTEM).run('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}

const chatOf = (v, chatId) => v.get(
  'SELECT chat.id, chat.kind, chat.contact_id, chat.number_id, number.seen_by, number.route_to, contact.assignee FROM chat JOIN number ON number.id = chat.number_id LEFT JOIN contact ON contact.id = chat.contact_id WHERE chat.id = ? AND chat.number_id IN (SELECT id FROM seen)',
  chatId,
);

/** The live people of Desk who see a number of this sharing (`owner` or `team`), oldest first. */
function peopleSeeing(store, seenBy, { available = false } = {}) {
  return store.view(SYSTEM).all(
    `SELECT id, role, tell, available FROM person WHERE removed_at IS NULL AND (role = 'owner' OR ? = 'team') ${available ? 'AND available = 1' : ''} ORDER BY added_at, id`,
    seenBy,
  );
}

function setAssignee(store, chat, personId, actor, now, how) {
  store.view(SYSTEM).run('UPDATE contact SET assignee = ? WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', personId, chat.contact_id);
  store.audit({ kind: 'assign', actor, number: chat.number_id, chat: chat.id, contact: chat.contact_id, at: now, detail: { to: personId, how } });
}

/**
 * By hand (route assign). `viewer` a person (owner or member), or SYSTEM for a rule's "then assign" (`actor` names the
 * rule). `personId` null: nobody. → { assignee, tell } (tell: the member to tell, or null)
 */
export function assignChat(store, viewer, chatId, personId, { now = Date.now(), actor = null } = {}) {
  if (!viewer || !['owner', 'member', 'system'].includes(viewer.role)) throw new AssignError('person', 'a viewer assigns');
  return store.tx(() => {
    const chat = chatOf(store.view(viewer), chatId);
    if (!chat) throw new AssignError('unknown', 'there is no such chat');
    if (chat.kind !== 'direct') throw new AssignError('refused', 'a group is not given to a person');
    let tell = null;
    if (personId !== null) {
      const who = peopleSeeing(store, 'team').find((p) => p.id === personId);
      if (!who) throw new AssignError('unknown', 'there is no such person in Desk');
      if (!peopleSeeing(store, chat.seen_by).some((p) => p.id === personId)) throw new AssignError('refused', 'this person does not see this number: share it with the team first');
      if (who.role === 'member' && personId !== viewer.id && Number(who.tell) === 1) tell = personId;
    }
    setAssignee(store, chat, personId, actor || actorOf(viewer), now, 'hand');
    return { assignee: personId, tell };
  });
}

/**
 * By the routing rule (a chat that waits, or Tia said it needs a person). Only a direct chat with nobody yet.
 * → { assignee, tell } or null when nobody was chosen
 */
export function routeChat(store, chatId, { now = Date.now() } = {}) {
  return store.tx(() => {
    const chat = chatOf(store.view(SYSTEM), chatId);
    if (!chat || chat.kind !== 'direct' || chat.assignee) return null;
    const how = setting(store, 'routing', 'none');
    const people = peopleSeeing(store, chat.seen_by, { available: true });
    let who = null;
    if (how === 'per-number') who = people.find((p) => p.id === chat.route_to) || null;
    else if (how === 'in-turn' && people.length) {
      const last = setting(store, 'routingCursor', null);
      const at = people.findIndex((p) => p.id === last);
      who = people[(at + 1) % people.length];
      putSetting(store, 'routingCursor', who.id);
    }
    if (!who) return null;
    setAssignee(store, chat, who.id, 'system', now, how);
    return { assignee: who.id, tell: who.role === 'member' && Number(who.tell) === 1 ? who.id : null };
  });
}
