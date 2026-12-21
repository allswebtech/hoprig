// The earlier chats a new link brings (Baileys' messaging-history.set, in chunks, asynchronously: docs/advanced/
// history-sync.mdx) as `history` events (src/desk/transport.mjs): stored as history, so no rule, no draft, no unread
// and no window come from them.
//
// A busy number brings tens of thousands of messages. So each chunk is mapped and handed on at once in
// batches of BATCH_SIZE (nothing is gathered across chunks), media is never fetched for history (its ref is kept, a
// tap fetches it), and at most HISTORY_CAP messages a link are kept; the rest are counted (`left`) for the line that
// says so. Group chats in the chunk come first as `group` events, so their names are there before their messages.
// The import is done when Baileys says so (progress 100, or messaging-history.status complete or paused); `done` is
// said once, on the batch that ends it (an empty one when the last chunk brought nothing).
import { mapMessage, cleanName, isGroupJid, normalJid } from './map.mjs';

export const HISTORY_CAP = 100_000;
export const BATCH_SIZE = 1000;

/** One link's import. `ids`: the socket's LID-to-phone mapping (map.mjs makeIds). */
export function historyImport({ cap = HISTORY_CAP, size = BATCH_SIZE, ids = null, now = Date.now } = {}) {
  let index = 0;
  let kept = 0;
  let left = 0;
  let done = false;

  const event = (items, last) => ({ type: 'history', batch: { index: index++, done: last, total: kept }, items });
  const batches = (items, end) => {
    const finish = end && !done;
    if (finish) done = true;
    if (!items.length) return finish ? [event([], true)] : [];
    const out = [];
    for (let i = 0; i < items.length; i += size) out.push(event(items.slice(i, i + size), finish && i + size >= items.length));
    return out;
  };

  return {
    /** One messaging-history.set → the events to hand on, in order: groups first, then the batches. */
    take(set) {
      for (const m of Array.isArray(set?.lidPnMappings) ? set.lidPnMappings : []) ids?.learn?.(m?.lid, m?.pn);
      const names = new Map();
      for (const c of Array.isArray(set?.contacts) ? set.contacts : []) {
        ids?.learn?.(c?.lid || c?.id, c?.phoneNumber || c?.id);
        const name = cleanName(c?.notify || c?.name || c?.verifiedName);
        if (!name) continue;
        for (const j of [c.id, c.lid, c.phoneNumber]) if (j) names.set(normalJid(j), name);
      }
      const groups = [];
      for (const c of Array.isArray(set?.chats) ? set.chats : []) {
        const jid = normalJid(c?.id);
        if (isGroupJid(jid) && cleanName(c.name, 300)) groups.push({ type: 'group', thread: jid, title: cleanName(c.name, 300), members: [], left: false });
      }
      const items = [];
      for (const msg of Array.isArray(set?.messages) ? set.messages : []) {
        const r = mapMessage(msg, { ids, now });
        if (!r) continue;
        if (kept >= cap) {
          left += 1;
          continue;
        }
        kept += 1;
        // a name from the chunk's contacts where the message has none (the peer and an inbound sender are one object)
        const peer = r.chat.peer;
        if (peer && !peer.name && names.has(peer.externalId)) peer.name = names.get(peer.externalId);
        const from = r.message.from;
        if (from && !from.name && names.has(from.externalId)) from.name = names.get(from.externalId);
        items.push(r);
      }
      return [...groups, ...batches(items, set?.progress === 100)];
    },
    /** messaging-history.status → the closing batch when this ends the import, else nothing. */
    status(st) {
      if (done || !st || (st.status !== 'complete' && st.status !== 'paused')) return [];
      return batches([], true);
    },
    get kept() {
      return kept;
    },
    get left() {
      return left;
    },
    get done() {
      return done;
    },
  };
}
