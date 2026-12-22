// A Baileys message to the transport's record (src/desk/transport.mjs: ChatRef and Message). Pure: no socket, no file.
//
// Who a person is: Baileys 7 keys Signal sessions on the LID (`<digits>@lid`); the phone number (`<digits>@s.whatsapp.net`)
// comes beside it only sometimes (`remoteJidAlt`, `participantAlt`, a LID-to-phone mapping). Desk keys a person on the
// LID when it is known and keeps the phone as an attribute. The same LID is the thread of a
// direct chat, so a chat that once came by the phone and once by the LID stays one chat as soon as the mapping is known.
// A group's thread is its `@g.us` id; its sender is `participant` with `participantAlt`.
//
// Left out on purpose: status posts, broadcast lists, channels (newsletters), protocol messages (a delete, an edit:
// v1 keeps what was said), a reaction taken back, and anything whose ids are not plain printable text.
//
// Customer text in these records is data: nothing here reads it as anything but text.

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const EXT = /^[\x21-\x7e]{1,256}$/;
const PHONE = /^[1-9][0-9]{5,14}$/;

/** 'user:device@server' → { user, server } (the device and agent parts dropped), or null. */
function split(jid) {
  if (typeof jid !== 'string') return null;
  const at = jid.lastIndexOf('@');
  if (at < 1 || at === jid.length - 1) return null;
  let user = jid.slice(0, at);
  let server = jid.slice(at + 1);
  const colon = user.indexOf(':');
  if (colon >= 0) user = user.slice(0, colon);
  const agent = user.indexOf('_');
  if (agent >= 0 && server !== 'g.us') user = user.slice(0, agent);
  if (server === 'c.us') server = 's.whatsapp.net';
  return user ? { user, server } : null;
}

/** A jid without its device part (`91...:12@s.whatsapp.net` → `91...@s.whatsapp.net`), or null. */
export function normalJid(jid) {
  const s = split(jid);
  return s ? `${s.user}@${s.server}` : null;
}
export const isLid = (jid) => typeof jid === 'string' && jid.endsWith('@lid');
export const isPhoneJid = (jid) => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net');
export const isGroupJid = (jid) => typeof jid === 'string' && jid.endsWith('@g.us');
/** Chats Desk never takes: status posts, broadcast lists, channels, bots, and anything that is not a jid. */
export const ignoredJid = (jid) => typeof jid !== 'string' || !/@(s\.whatsapp\.net|lid|g\.us|c\.us)$/.test(jid);

/** The phone digits of a phone jid, or null. */
export function phoneOf(jid) {
  if (!isPhoneJid(jid)) return null;
  const s = split(jid);
  return s && PHONE.test(s.user) ? s.user : null;
}

/** A name as Desk keeps it: control characters out, at most `max` characters; null when nothing is left. */
export function cleanName(v, max = 200) {
  if (typeof v !== 'string') return null;
  const t = v.replace(CONTROL, '').trim().slice(0, max);
  return t || null;
}
const cleanBody = (v) => (typeof v === 'string' ? v.replace(/\u0000/g, '').slice(0, 65536) : null);

/**
 * The Identity of a person from two jids that name him (any order: a LID, a phone jid, either missing), a name, and
 * `ids` (the LID-to-phone mapping the socket learnt: { pnOf(lid), lidOf(pn) }). → Identity or null.
 */
export function identityOf(a, b, name = null, ids = null) {
  const jids = [a, b].map(normalJid).filter(Boolean);
  let lid = jids.find(isLid) || null;
  let pn = jids.find(isPhoneJid) || null;
  if (!lid && pn && ids?.lidOf) lid = normalJid(ids.lidOf(pn)) || null;
  if (lid && !pn && ids?.pnOf) pn = normalJid(ids.pnOf(lid)) || null;
  const externalId = lid || pn;
  if (!externalId || !EXT.test(externalId)) return null;
  return { externalId, phone: phoneOf(pn), name: cleanName(name) };
}

/** The message inside the wrappers WhatsApp puts around one (disappearing, view once, a document with a caption, an edit). */
export function unwrap(m) {
  for (let i = 0; i < 6 && m && typeof m === 'object'; i += 1) {
    const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message
      || m.viewOnceMessageV2Extension?.message || m.documentWithCaptionMessage?.message || m.editedMessage?.message;
    if (!inner) break;
    m = inner;
  }
  return m && typeof m === 'object' ? m : null;
}

const toNum = (v) => {
  if (v == null) return null;
  const n = typeof v === 'object' && typeof v.toNumber === 'function' ? v.toNumber() : Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};
const b64 = (v) => (v == null ? null : typeof v === 'string' ? v : Buffer.from(v).toString('base64'));

const MEDIA = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', documentMessage: 'document', stickerMessage: 'sticker' };
const MEDIA_FIELDS = ['url', 'directPath', 'mediaKey', 'fileEncSha256', 'fileSha256', 'mimetype', 'fileLength', 'mediaKeyTimestamp'];
const BYTES = new Set(['mediaKey', 'fileEncSha256', 'fileSha256']);

/**
 * The media handle of a message (Media.ref): what downloadMediaMessage needs, packed into the ref itself, so a picture
 * can still be fetched on a tap after a restart (group media and history come only on a tap). It holds the
 * media's own key: the ref lives only in the store, inside Desk's data folder, and no route answers it.
 */
export function mediaRef(key, type, part) {
  const m = {};
  for (const f of MEDIA_FIELDS) {
    const v = part[f];
    if (v == null) continue;
    m[f] = BYTES.has(f) ? b64(v) : f === 'fileLength' || f === 'mediaKeyTimestamp' ? toNum(v) : String(v);
  }
  const k = { remoteJid: key.remoteJid, id: key.id, fromMe: !!key.fromMe, ...(key.participant ? { participant: key.participant } : {}) };
  let ref = `m1.${Buffer.from(JSON.stringify({ k, t: type, m })).toString('base64url')}`;
  if (ref.length > 2000) {
    delete m.url; // directPath alone is enough to fetch it
    ref = `m1.${Buffer.from(JSON.stringify({ k, t: type, m })).toString('base64url')}`;
  }
  return ref.length <= 2000 ? ref : null;
}

/** The message Baileys' downloadMediaMessage takes, back from a ref. → WAMessage, or null for a ref that is not one. */
export function messageOfRef(ref) {
  if (typeof ref !== 'string' || !ref.startsWith('m1.')) return null;
  let r;
  try {
    r = JSON.parse(Buffer.from(ref.slice(3), 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!r || typeof r !== 'object' || !Object.hasOwn(MEDIA, r.t) || !r.k || !r.m) return null;
  const part = {};
  for (const f of MEDIA_FIELDS) if (r.m[f] != null) part[f] = BYTES.has(f) ? Buffer.from(String(r.m[f]), 'base64') : r.m[f];
  return { key: r.k, message: { [r.t]: part } };
}

/** What a message is: { kind, body, media?, extra?, replyTo? }, or null for one Desk leaves out. */
export function contentOf(key, raw) {
  const m = unwrap(raw);
  if (!m) return null;
  const ctx = (p) => (p && typeof p.contextInfo?.stanzaId === 'string' && EXT.test(p.contextInfo.stanzaId) ? p.contextInfo.stanzaId : null);
  if (typeof m.conversation === 'string' && m.conversation) return { kind: 'text', body: cleanBody(m.conversation) };
  if (m.extendedTextMessage && typeof m.extendedTextMessage.text === 'string') {
    return { kind: 'text', body: cleanBody(m.extendedTextMessage.text), replyTo: ctx(m.extendedTextMessage) };
  }
  for (const [field, kind] of Object.entries(MEDIA)) {
    const p = m[field];
    if (!p) continue;
    const ref = mediaRef(key, field, p);
    const type = cleanName(p.mimetype, 120) || (kind === 'sticker' ? 'image/webp' : 'application/octet-stream');
    const media = ref ? { type, size: toNum(p.fileLength), name: cleanName(p.fileName, 300), ref, sha256: p.fileSha256 ? b64(p.fileSha256).slice(0, 100) : null } : null;
    return { kind, body: cleanBody(p.caption) || null, media, replyTo: ctx(p) };
  }
  const loc = m.locationMessage || m.liveLocationMessage;
  if (loc) {
    const lat = Number(loc.degreesLatitude);
    const lng = Number(loc.degreesLongitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const name = cleanName(loc.name, 200);
    return { kind: 'location', body: `Location: ${name ? `${name}, ` : ''}${lat}, ${lng}`, extra: { lat, lng }, replyTo: ctx(loc) };
  }
  if (m.contactMessage) {
    const name = cleanName(m.contactMessage.displayName) || 'Contact';
    return { kind: 'contact', body: name, extra: { vcard: cleanBody(m.contactMessage.vcard) || '' } };
  }
  if (m.contactsArrayMessage) {
    const list = Array.isArray(m.contactsArrayMessage.contacts) ? m.contactsArrayMessage.contacts : [];
    const names = list.map((c) => cleanName(c?.displayName)).filter(Boolean);
    return { kind: 'contact', body: names.join(', ').slice(0, 1000) || 'Contacts', extra: { vcard: cleanBody(list.map((c) => c?.vcard || '').join('\n')) || '' } };
  }
  if (m.reactionMessage) {
    const emoji = typeof m.reactionMessage.text === 'string' ? m.reactionMessage.text.slice(0, 32) : '';
    const to = m.reactionMessage.key?.id;
    if (!emoji || typeof to !== 'string' || !EXT.test(to)) return null; // a reaction taken back
    return { kind: 'reaction', body: emoji, extra: { to, emoji } };
  }
  // Nothing a person wrote: Signal's key messages, protocol messages (deletes, edits, history notices), context only.
  const keys = Object.keys(m).filter((k) => m[k] != null);
  const silent = new Set(['protocolMessage', 'senderKeyDistributionMessage', 'messageContextInfo', 'keepInChatMessage', 'pollUpdateMessage', 'encReactionMessage']);
  if (!keys.length || keys.every((k) => silent.has(k))) return null;
  const poll = m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3;
  return { kind: 'other', body: poll && typeof poll.name === 'string' ? cleanBody(`Poll: ${poll.name}`) : null };
}

/**
 * One Baileys message (WAMessage) → { chat: ChatRef, message: Message } as the transport contract has them, or null
 * when Desk leaves it out. `ids`: the LID-to-phone mapping; `now`: the time when the message has none.
 */
export function mapMessage(msg, { ids = null, now = Date.now } = {}) {
  const key = msg?.key;
  if (!key || typeof key.id !== 'string' || !EXT.test(key.id)) return null;
  const jid = key.remoteJid;
  if (ignoredJid(jid)) return null;
  const c = contentOf(key, msg.message);
  if (!c) return null;
  const out = !!key.fromMe;
  const name = out ? null : msg.pushName;
  let chat;
  let from = null;
  if (isGroupJid(jid)) {
    const thread = normalJid(jid);
    if (!thread || !EXT.test(thread)) return null;
    chat = { thread, kind: 'group' };
    if (!out) {
      from = identityOf(key.participant, key.participantAlt, name, ids);
      if (!from) return null; // a group message names its sender
    }
  } else {
    const peer = identityOf(jid, key.remoteJidAlt, name, ids);
    if (!peer) return null;
    chat = { thread: peer.externalId, kind: 'direct', peer };
    if (!out) from = peer;
  }
  const secs = toNum(msg.messageTimestamp);
  const message = {
    externalId: key.id,
    direction: out ? 'out' : 'in',
    from,
    at: secs ? secs * 1000 : now(),
    kind: c.kind,
    body: c.body ?? null,
    media: c.media ?? null,
    replyTo: c.replyTo ?? null,
    extra: c.extra ?? null,
  };
  return { chat, message };
}

/**
 * The LID-to-phone mapping one socket learns (lid-mapping.update, history's lidPnMappings, contacts that carry both),
 * kept in memory and bounded (the oldest go first). → { learn(lid, pn), pnOf(lid), lidOf(pn), size }
 */
export function makeIds(max = 50_000) {
  const byLid = new Map();
  const byPn = new Map();
  const drop = (m) => {
    if (m.size > max) m.delete(m.keys().next().value);
  };
  return {
    learn(a, b) {
      const jids = [a, b].map(normalJid).filter(Boolean);
      const lid = jids.find(isLid);
      const pn = jids.find(isPhoneJid);
      if (!lid || !pn) return;
      byLid.delete(lid);
      byLid.set(lid, pn);
      byPn.delete(pn);
      byPn.set(pn, lid);
      drop(byLid);
      drop(byPn);
    },
    pnOf: (lid) => byLid.get(normalJid(lid)) || null,
    lidOf: (pn) => byPn.get(normalJid(pn)) || null,
    get size() {
      return byLid.size;
    },
  };
}
