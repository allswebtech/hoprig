// The groups of a QR number: Baileys' group metadata kept in a cache, and each change handed on as a `group` event
// (src/desk/transport.mjs) with the group's name and members.
//
// Why a cache: every send to a group needs its member list, and "without caching, this hits the rate limit fast"
// (Baileys' docs/faq.mdx): the socket's `cachedGroupMetadata` reads from here. The cache is filled once per connect
// (groupFetchAllParticipating), by groups.upsert, and by a fetch of a group Desk meets for the first time in a message;
// groups.update and group-participants.update keep it current. Members are keyed like everyone else (map.mjs): the
// LID, with the phone when given.
import { cleanName, identityOf, isGroupJid, normalJid } from './map.mjs';
import { ARRAY_MAX } from '../shape.mjs';

export const GROUP_TTL_MS = 24 * 60 * 60 * 1000;
export const GROUPS_MAX = 2000;

/** The members of a metadata as Identities (at most ARRAY_MAX). */
export function membersOf(meta, ids = null) {
  const list = Array.isArray(meta?.participants) ? meta.participants : [];
  const out = [];
  const seen = new Set();
  for (const p of list) {
    if (out.length >= ARRAY_MAX) break;
    const who = identityOf(p?.id, p?.lid || p?.phoneNumber, p?.notify || p?.name, ids);
    if (who && !seen.has(who.externalId)) {
      seen.add(who.externalId);
      out.push(who);
    }
  }
  return out;
}

/** The `group` event (without number and at) of a metadata; null when it is not a group's. */
export function groupEventOf(meta, { ids = null, left = false } = {}) {
  const thread = normalJid(meta?.id);
  if (!isGroupJid(thread)) return null;
  return { type: 'group', thread, title: cleanName(meta.subject, 300), members: left ? [] : membersOf(meta, ids), left };
}

/**
 * The cache. `now` for the tests. get(jid) is what the socket's cachedGroupMetadata calls (undefined: Baileys fetches
 * it itself). Each change returns the `group` event to hand on, or null.
 */
export function groupCache({ now = Date.now, ttlMs = GROUP_TTL_MS, max = GROUPS_MAX, ids = null, self = () => [] } = {}) {
  const map = new Map();
  const put = (meta) => {
    const jid = normalJid(meta?.id);
    if (!isGroupJid(jid)) return null;
    map.delete(jid);
    map.set(jid, { meta: { ...meta, id: jid }, at: now() });
    if (map.size > max) map.delete(map.keys().next().value);
    return map.get(jid).meta;
  };
  const isSelf = (p) => {
    const mine = new Set(self().map(normalJid).filter(Boolean));
    const jids = typeof p === 'string' ? [p] : [p?.id, p?.lid, p?.phoneNumber];
    return jids.map(normalJid).some((j) => j && mine.has(j));
  };
  return {
    async get(jid) {
      const e = map.get(normalJid(jid));
      return e && now() - e.at < ttlMs ? e.meta : undefined;
    },
    has: (jid) => map.has(normalJid(jid)),
    meta: (jid) => map.get(normalJid(jid))?.meta || null,
    get size() {
      return map.size;
    },
    /** A whole metadata (a fetch, groups.upsert). */
    put(meta) {
      const m = put(meta);
      return m ? groupEventOf(m, { ids }) : null;
    },
    /** groups.update: a part of a metadata (a new name, settings). */
    update(part) {
      const jid = normalJid(part?.id);
      if (!isGroupJid(jid)) return null;
      const old = map.get(jid)?.meta;
      if (!old) {
        // not known yet: hand on the name alone (the store keeps the members it has)
        return part.subject ? { type: 'group', thread: jid, title: cleanName(part.subject, 300), members: [], left: false } : null;
      }
      const m = put({ ...old, ...part, participants: part.participants || old.participants });
      return groupEventOf(m, { ids });
    },
    /** group-participants.update: members added, removed or changed; this number itself removed: left. */
    participants({ id, participants, action }) {
      const jid = normalJid(id);
      if (!isGroupJid(jid)) return null;
      const list = Array.isArray(participants) ? participants : [];
      if (action === 'remove' && list.some(isSelf)) {
        map.delete(jid);
        return { type: 'group', thread: jid, members: [], left: true };
      }
      const old = map.get(jid)?.meta;
      if (!old) return null; // the transport fetches the group: its whole member list comes then
      const key = (p) => normalJid(typeof p === 'string' ? p : p?.id);
      let members = Array.isArray(old.participants) ? [...old.participants] : [];
      if (action === 'add') {
        const have = new Set(members.map(key));
        for (const p of list) if (!have.has(key(p))) members.push(typeof p === 'string' ? { id: p } : p);
      } else if (action === 'remove') {
        const gone = new Set(list.map(key));
        members = members.filter((p) => !gone.has(key(p)));
      } else {
        const by = new Map(list.map((p) => [key(p), p]));
        members = members.map((p) => (by.has(key(p)) && typeof by.get(key(p)) === 'object' ? { ...p, ...by.get(key(p)) } : p));
      }
      return groupEventOf(put({ ...old, participants: members }), { ids });
    },
    clear: () => map.clear(),
  };
}
