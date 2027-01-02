// Graph's answers as the contract's chats and messages (transport.mjs). Everything Meta names is checked for size and
// shape here, so one odd record is left out instead of stopping a whole round.
const ID = /^[\x21-\x7e]{1,256}$/;
const BODY_MAX = 65_536;

const text = (v, n = BODY_MAX) => (typeof v === 'string' ? v.replaceAll('\u0000', '').slice(0, n) : '');
const name = (v) => text(v, 200).replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || null;
const time = (v) => {
  const t = Date.parse(v);
  return Number.isSafeInteger(t) && t > 0 ? t : null;
};
const https = (v) => (typeof v === 'string' && v.length <= 2000 && /^https:\/\/[^\s]+$/.test(v) ? v : null);
const person = (id, who) => (typeof id === 'string' && ID.test(id) ? { externalId: id, name: name(who) } : null);
const kindOf = (mime) => (/^image\//.test(mime) ? 'image' : /^video\//.test(mime) ? 'video' : /^audio\//.test(mime) ? 'audio' : 'document');

export const attachmentUrl = (a) => a?.image_data?.url ?? a?.video_data?.url ?? a?.file_url ?? null;

/** One message of a conversation → { chat, message }, or null. `selfId`: the Page's or the Instagram account's id. */
export function directOf(m, selfId) {
  const at = time(m?.created_time);
  if (!at || typeof m.id !== 'string' || !ID.test(m.id)) return null;
  const out = m.from?.id === selfId;
  const other = out ? m.to?.data?.[0] : m.from;
  const peer = person(other?.id, other?.name ?? other?.username);
  if (!peer || peer.externalId === selfId) return null;
  const atts = Array.isArray(m.attachments?.data) ? m.attachments.data : [];
  const first = atts[0];
  const type = first ? text(first.mime_type, 120) || (first.image_data ? 'image/jpeg' : first.video_data ? 'video/mp4' : 'application/octet-stream') : null;
  let body = text(m.message) || https(m.shares?.data?.[0]?.link) || '';
  if (!body && atts.length > 1) body = `${atts.length} attachments; the first is shown`;
  return {
    chat: { thread: peer.externalId, kind: 'direct', peer },
    message: {
      externalId: m.id,
      direction: out ? 'out' : 'in',
      from: out ? null : peer,
      at,
      kind: first ? kindOf(type) : body ? 'text' : 'other',
      body,
      ...(first && `m:${m.id}`.length <= 2000 ? { media: { type, size: Number.isSafeInteger(first.size) ? first.size : null, name: name(first.name), ref: `m:${m.id}` } } : {}),
      ...(typeof m.reply_to?.mid === 'string' && ID.test(m.reply_to.mid) ? { replyTo: m.reply_to.mid } : {}),
    },
  };
}

/**
 * The comment threads of one post → [{ chat, message }]. `comments`: flat, each { id, text, at, from: { id, username,
 * name }, parent }. A thread is a top-level comment with its replies; one only the owner wrote in is left out.
 */
export function threadsOf(post, comments, self) {
  const mine = (c) => c.from?.id === self.selfId || (!!self.username && c.from?.username === self.username);
  const who = (c) => {
    const id = c.from?.id ?? (c.from?.username ? `u:${c.from.username}` : null);
    return person(id, c.from?.username ?? c.from?.name);
  };
  const threads = new Map();
  for (const c of comments) {
    if (typeof c?.id !== 'string' || !ID.test(c.id) || !time(c.at)) continue;
    const top = typeof c.parent === 'string' && ID.test(c.parent) ? c.parent : c.id;
    if (!threads.has(top)) threads.set(top, []);
    threads.get(top).push(c);
  }
  const out = [];
  for (const [thread, list] of threads) {
    if (list.every(mine)) continue;
    const top = list.find((c) => c.id === thread);
    const peer = top && !mine(top) ? who(top) : null;
    const caption = text(post.caption, 80).replace(/\s+/g, ' ').trim();
    const chat = {
      thread,
      kind: 'public',
      title: text([peer?.name, caption || 'Comment on a post'].filter(Boolean).join(': '), 300),
      ...(ID.test(post.id) ? { postRef: post.id } : {}),
      ...(https(post.url) ? { url: post.url } : {}),
      ...(peer ? { peer } : {}),
    };
    for (const c of list.sort((a, b) => time(a.at) - time(b.at))) {
      const own = mine(c);
      out.push({
        chat,
        message: { externalId: c.id, direction: own ? 'out' : 'in', from: own ? null : who(c), at: time(c.at), kind: 'text', body: text(c.text), ...(c.id === thread ? {} : { replyTo: thread }) },
      });
    }
  }
  return out;
}
