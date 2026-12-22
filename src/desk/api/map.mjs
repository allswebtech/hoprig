// Meta's WhatsApp Cloud API webhook payloads into Desk's transport events (src/desk/transport.mjs). Pure: the hook
// (hook.mjs) has checked the signature and parsed the JSON; this reads what Meta documents and nothing else.
//
// A person is keyed on his business-scoped user id (`user_id`, in every messages webhook since April 2026): a user who
// turns on a WhatsApp username is sent without a phone number, so the phone is an attribute when Meta gives one.
// A payload from before user ids, with a phone only, falls back to the phone as the id.
//
// What a payload holds is the customer's data: it is copied into the records as text, never run, never logged.

const SECOND = 1000;
const EXT = /^[\x21-\x7e]{1,256}$/;
const PHONE = /^[1-9][0-9]{5,14}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const MEDIA_KINDS = { image: 'image', document: 'document', audio: 'audio', voice: 'audio', video: 'video', sticker: 'sticker' };
const STATUSES = new Set(['sent', 'delivered', 'read', 'failed']);

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const list = (v) => (Array.isArray(v) ? v : []);
const ext = (v) => (typeof v === 'string' && EXT.test(v) ? v : null);
const phone = (v) => (typeof v === 'string' && PHONE.test(v) ? v : null);
/** A short string for the contract: control characters out, cut to `max`; null when nothing is left. */
const str = (v, max) => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).replace(CONTROL, ' ').trim().slice(0, max);
  return s.length ? s : null;
};
/** A message body: any text but NUL, at most the contract's 65,536 characters. */
const body = (v) => (typeof v === 'string' && v.length ? v.replace(/\u0000/g, '').slice(0, 65536) : null);
const atOf = (ts, fallback) => {
  const n = Number(ts);
  return Number.isSafeInteger(n) && n > 0 ? n * SECOND : fallback;
};

/** The person who wrote `m`, with his contact entry of the same payload (matched by user id or phone). */
function who(m, contacts) {
  const userId = ext(m.from_user_id);
  const from = phone(m.from);
  const c = contacts.find((x) => (userId && x.user_id === userId) || (from && x.wa_id === from)) || (contacts.length === 1 ? contacts[0] : null);
  const id = userId || ext(c && c.user_id) || from || phone(c && c.wa_id);
  if (!id) return null;
  const profile = obj(c && c.profile) || {};
  return { externalId: id, phone: from || phone(c && c.wa_id), name: str(profile.name, 200) || str(profile.username, 200) };
}

/** A vCard 3.0 of Meta's contact entries (as WhatsApp itself writes one), and the names for the body. */
function vcardOf(cards) {
  const esc = (v) => String(v).replace(/[\r\n]+/g, ' ').replace(CONTROL, ' ').replace(/([\\;,])/g, '\\$1');
  const out = [];
  const names = [];
  for (const c of cards.map(obj).filter(Boolean).slice(0, 20)) {
    const n = obj(c.name) || {};
    const name = str(n.formatted_name, 200) || str([n.first_name, n.last_name].filter(Boolean).join(' '), 200) || 'Contact';
    names.push(name);
    const lines = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${esc(name)}`];
    const org = obj(c.org);
    if (org && str(org.company, 200)) lines.push(`ORG:${esc(str(org.company, 200))}`);
    for (const p of list(c.phones).map(obj).filter(Boolean).slice(0, 10)) {
      const num = str(p.phone, 40);
      if (!num) continue;
      const type = str(p.type, 20) && /^[A-Za-z]+$/.test(p.type) ? `;type=${p.type}` : '';
      const waid = phone(p.wa_id) ? `;waid=${p.wa_id}` : '';
      lines.push(`TEL${type}${waid}:${esc(num)}`);
    }
    for (const e of list(c.emails).map(obj).filter(Boolean).slice(0, 10)) if (str(e.email, 200)) lines.push(`EMAIL:${esc(str(e.email, 200))}`);
    lines.push('END:VCARD');
    out.push(lines.join('\r\n'));
  }
  return { vcard: out.join('\r\n'), names };
}

/** The Message record of one of Meta's messages (the transport contract's kinds), or null when it has no id. */
function messageOf(m, from, now) {
  const externalId = ext(m.id);
  if (!externalId) return null;
  const type = typeof m.type === 'string' ? m.type : '';
  const out = { externalId, direction: 'in', from, at: atOf(m.timestamp, now), kind: 'other', body: null, media: null, replyTo: ext(obj(m.context)?.id), extra: null };
  const part = obj(m[type]);
  if (type === 'text') {
    out.kind = 'text';
    out.body = body(part?.body);
  } else if (Object.hasOwn(MEDIA_KINDS, type) && part && ext(part.id)) {
    out.kind = MEDIA_KINDS[type];
    out.body = body(part.caption);
    out.media = { type: str(part.mime_type, 120) || 'application/octet-stream', size: null, name: str(part.filename, 300), ref: part.id, sha256: str(part.sha256, 100) };
  } else if (type === 'location' && part) {
    const lat = Number(part.latitude);
    const lng = Number(part.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      out.kind = 'location';
      out.extra = { lat, lng };
      out.body = [str(part.name, 300), str(part.address, 1000)].filter(Boolean).join(', ') || `${lat}, ${lng}`;
    }
  } else if (type === 'contacts' && list(m.contacts).length) {
    const { vcard, names } = vcardOf(list(m.contacts));
    if (vcard) {
      out.kind = 'contact';
      out.extra = { vcard };
      out.body = names.join(', ');
    }
  } else if (type === 'reaction' && part && ext(part.message_id)) {
    const emoji = typeof part.emoji === 'string' ? part.emoji.slice(0, 32) : '';
    out.kind = 'reaction';
    out.extra = { to: part.message_id, emoji };
    out.body = emoji || null;
  } else if (type === 'button' && part) {
    out.kind = 'text';
    out.body = body(part.text) || body(part.payload);
  } else if (type === 'interactive' && part) {
    const reply = obj(part.button_reply) || obj(part.list_reply) || {};
    out.kind = 'text';
    out.body = body(reply.title) || body(reply.id);
  }
  return out;
}

/** A status of a message this number sent → the contract's status event fields, or null for a mark Desk does not keep. */
function statusOf(s) {
  const externalId = ext(s.id);
  const thread = ext(s.recipient_user_id) || phone(s.recipient_id);
  if (!externalId || !thread || !STATUSES.has(s.status)) return null;
  const e = obj(list(s.errors)[0]);
  const error = s.status === 'failed' ? str(e ? [e.code, e.title || e.message].filter((x) => x !== undefined && x !== null).join(' ') : 'failed', 300) : null;
  return { thread, externalId, status: s.status, error, at: atOf(s.timestamp, null) };
}

/** The Meta number ids the message changes of a payload name (one callback gets every number of an app). */
export function numberIdsOf(payload) {
  const ids = new Set();
  for (const entry of list(obj(payload)?.entry)) {
    for (const change of list(obj(entry)?.changes)) {
      const c = obj(change);
      const id = c && c.field === 'messages' ? obj(obj(c.value)?.metadata)?.phone_number_id : null;
      if ((typeof id === 'string' && id) || Number.isSafeInteger(id)) ids.add(String(id));
    }
  }
  return [...ids];
}

/**
 * The events of one webhook payload for one number. `phoneNumberId`: Meta's id of this number (a change of another
 * number is left out: Meta posts every number of the app to the same callback when one is set app-wide).
 * → { events, keys, dropped, templatesChanged }: `keys[i]` is the duplicate key of `events[i]` (Meta retries for up to
 * 7 days, which "can result in duplicate" notifications); `dropped` counts items that could not be read;
 * `templatesChanged` when Meta said a template's state changed (the list is read again).
 */
export function eventsOf(payload, { number, phoneNumberId, now = Date.now() }) {
  const out = { events: [], keys: [], dropped: 0, templatesChanged: false };
  for (const entry of list(obj(payload)?.entry)) {
    for (const change of list(obj(entry)?.changes)) {
      const c = obj(change);
      if (!c) continue;
      if (typeof c.field === 'string' && c.field.startsWith('message_template')) out.templatesChanged = true;
      const value = obj(c.value);
      if (c.field !== 'messages' || !value) continue;
      if (String(obj(value.metadata)?.phone_number_id ?? '') !== String(phoneNumberId)) continue;
      const contacts = list(value.contacts).map(obj).filter(Boolean);
      for (const raw of list(value.messages)) {
        const m = obj(raw);
        const from = m && who(m, contacts);
        const message = from && messageOf(m, from, now);
        if (!message) {
          out.dropped += 1;
          continue;
        }
        out.events.push({ type: 'message', number, at: now, chat: { thread: from.externalId, kind: 'direct', peer: from, title: null }, message });
        out.keys.push(`m:${message.externalId}`);
      }
      for (const raw of list(value.statuses)) {
        const s = obj(raw) && statusOf(raw);
        if (!s) {
          if (!obj(raw) || !STATUSES.has(raw.status)) continue; // a mark Desk does not keep (Meta has more kinds)
          out.dropped += 1;
          continue;
        }
        out.events.push({ type: 'status', number, at: s.at ?? now, thread: s.thread, externalId: s.externalId, status: s.status, error: s.error });
        out.keys.push(`s:${s.externalId}:${s.status}`);
      }
    }
  }
  return out;
}
