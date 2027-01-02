// What Desk asks the dashboard to say: to a person of the team on his linked Telegram
// chat, or to the owner's phones as a push. Each is one kind of a closed list, and the words are the dashboard's own,
// chosen by the kind (the dashboard's tellPerson and push event `desk`). Desk sends no text of its own and nothing of a
// customer: a tell carries the kind, the person and Desk's own link (its address with a chat's id or a sign-in
// fragment); a push the kind, a count and a number's short label. A person is told only when the owner approved the
// class for him (person.tell, set when he added him to Desk); the owner is never told on Telegram (he gets the push).
//
// `call(route, body)` is the local API's callDashboard with the local key (src/desk/localapi.mjs); the tests give a
// stand-in. Only node: imports, so Desk's process loads it under its permissions.
import { SYSTEM } from './store.mjs';
import { TO_DASHBOARD, checkBody } from './localapi.mjs';

const enumOf = (route, key) => TO_DASHBOARD[route].body[key].replace(/^enum:/, '').replace(/\?$/, '').split('|');
export const PERSON_KINDS = Object.freeze(enumOf('POST /api/desk/tell', 'kind'));
export const PUSH_KINDS = Object.freeze(enumOf('POST /api/desk/push', 'kind'));

const FRAGMENT = /^#(?:chat=[a-z]{1,8}_[A-Za-z0-9_-]{4,55}|signin=[A-Za-z0-9_-]{43})$/;

/** Desk's public origin, or null when `address` is not a plain http(s) address. */
function originOf(address) {
  try {
    const u = new URL(address);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** The link of a chat in Desk: its address and the chat's id in the fragment (the page opens that chat). */
export function chatLink(address, chatId) {
  const o = originOf(address);
  if (!o || !/^[a-z]{1,8}_[A-Za-z0-9_-]{4,55}$/.test(String(chatId))) throw new Error('a chat link needs Inbox\'s address and a chat id');
  return `${o}/#chat=${chatId}`;
}

/** Is `link` Desk's own (its origin, then only a chat id or a sign-in fragment)? */
export function ownLink(link, address) {
  const o = originOf(address);
  if (!o || typeof link !== 'string' || !link.startsWith(`${o}/`)) return false;
  const rest = link.slice(o.length + 1);
  return rest === '' || FRAGMENT.test(rest);
}

/**
 * Tell a person (route `POST /api/desk/tell`). → 'sent' | 'held' (the owner has not approved the class for him) |
 * 'unlinked' | 'refused' (a kind not on the list, a link not Desk's own, the owner, someone not in Desk) | 'failed'
 * (the dashboard did not answer). Nothing refused or held reaches the dashboard.
 */
export async function tellPerson(store, { call }, { person, kind, link, address }) {
  if (!PERSON_KINDS.includes(kind) || !ownLink(link, address)) return 'refused';
  const p = store.view(SYSTEM).get('SELECT id, role, tell FROM person WHERE id = ? AND removed_at IS NULL', String(person));
  if (!p || p.role !== 'member') return 'refused';
  if (Number(p.tell) !== 1) return 'held';
  let body;
  try {
    body = checkBody('POST /api/desk/tell', { person: p.id, kind, link });
  } catch {
    return 'refused';
  }
  try {
    const a = await call('POST /api/desk/tell', body);
    return a && typeof a.state === 'string' ? a.state : 'failed';
  } catch {
    return 'failed';
  }
}

/** A push to the owner's phones (route `POST /api/desk/push`). Only the shape of the list passes. → sent (bool) */
export async function pushOwner({ call }, push) {
  if (!push || !PUSH_KINDS.includes(push.kind)) return false;
  if (push.count != null && !(Number.isSafeInteger(push.count) && push.count >= 0)) return false;
  let body;
  try {
    body = checkBody('POST /api/desk/push', push);
  } catch {
    return false;
  }
  try {
    const a = await call('POST /api/desk/push', body);
    return !!(a && a.sent);
  } catch {
    return false;
  }
}
