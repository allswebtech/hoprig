// A fake WhatsApp number that keeps the transport contract (src/desk/transport.mjs): the server, page, rules and add-on tests drive
// Desk with it, the QR and API transports' tests compare their events with its. Nothing leaves the process: no socket, no file, no
// number. Every event it gives passes checkEvent, so a fake that drifts from the contract fails at once.
//
//   const t = fakeTransport({ number: 'n_test1', kind: 'qr' });
//   await t.start(onEvent);            // emits link { state: 'qr' } and waits, or linked when made with linked: true
//   await t.scan();                    // the phone took the QR: linked
//   await t.inbound({ text: 'hi' });   // a direct message from a made-up person
//   await t.inbound({ group: true, text: 'hello all' });
//   await t.history(3);                // three earlier messages, one batch
//   await t.send(chat, { key, body }, { author })  // recorded in t.sent (with the author the outbox named);
//                                      // t.refuseNext('replies-only') makes the next one throw (t.refuseNext('pace', { retryAt }))
//   await t.mark(externalId, 'read');  // a delivery mark
//   await t.end('logged-out');         // the link ended
import { checkEvent, checkOut, checkSendChat, SendError } from '../../../src/desk/transport.mjs';

const BASE_AT = Date.UTC(2026, 11, 21, 9, 0, 0);

/** A made-up person: a LID-like id, a made-up phone of the reserved test range, a name. */
export const fakePerson = (i = 1) => ({ externalId: `1000${String(i).padStart(4, '0')}@lid`, phone: `9199900${String(i).padStart(5, '0')}`, name: `Test Person ${i}` });

let made = 0;
export function fakeTransport({ number, kind = 'qr', linked = false, clock = null } = {}) {
  made += 1;
  // This fake's own number on WhatsApp: a made-up phone of its own (two numbers never share one).
  const SELF = Object.freeze({ externalId: `9${String(made).padStart(7, '0')}@lid`, phone: `91888${String(made).padStart(7, '0')}`, name: 'Test Shop' });
  let t0 = BASE_AT;
  const now = clock || (() => (t0 += 1000));
  let seq = 0;
  let onEvent = null;
  let state = { state: 'off', since: now() };
  let refuse = null;
  const sent = [];
  const events = [];
  const media = new Map();

  // As the QR transport does: a link the store refused (another number's phone, or not this number's own) is logged
  // out, and nothing more of it is handed on.
  let refused = false;
  const emit = async (ev) => {
    const checked = checkEvent({ number, at: now(), ...ev });
    events.push(checked);
    const r = onEvent && !refused ? await onEvent(checked) : null;
    if (checked.type === 'linked' && r && r.state === 'ended') {
      refused = true;
      t.loggedOut = true;
      setState('ended', { reason: r.taken ? 'taken' : 'other-phone' });
    }
    return checked;
  };
  const setState = (s, extra = {}) => {
    state = { state: s, since: now(), ...extra };
  };
  const nextId = (p) => `${p}${(seq += 1).toString(16).toUpperCase().padStart(8, '0')}`;
  const directChat = (who) => ({ thread: kind === 'qr' ? who.externalId : who.externalId.replace(/@lid$/, ''), kind: 'direct', peer: who });
  const groupChat = (g = 1) => ({ thread: `12036300000000${g}@g.us`, kind: 'group', title: `Test Group ${g}` });

  const t = {
    kind,
    number,
    async start(cb) {
      onEvent = cb;
      refused = false;
      if (linked) {
        setState('open', { phone: SELF.phone });
        await emit({ type: 'linked', self: SELF, phone: SELF.phone, name: SELF.name });
      } else if (kind === 'qr') {
        setState('qr');
        await emit({ type: 'link', state: 'qr', qr: `2@${'fake'}-qr-${number}` });
      } else {
        setState('connecting');
        await emit({ type: 'link', state: 'connecting' });
      }
    },
    async stop() {
      onEvent = null;
      setState('off');
    },
    status: () => ({ ...state }),
    async send(chat, message, { author = null } = {}) {
      const c = checkSendChat(chat);
      const m = checkOut(message);
      if (state.state !== 'open') throw new SendError('not-linked');
      if (refuse) {
        const { code, retryAt } = refuse;
        refuse = null;
        throw new SendError(code, code, { retryAt });
      }
      const again = sent.find((s) => s.message.key === m.key);
      if (again) return { externalId: again.externalId };
      const externalId = nextId(kind === 'qr' ? '3EB0' : 'wamid.FAKE');
      sent.push({ chat: c, message: m, externalId, author });
      return { externalId };
    },
    async media(ref, { maxBytes = 25 * 1024 * 1024 } = {}) {
      const m = media.get(ref);
      if (!m) throw new SendError('rejected', 'no such media');
      if (m.bytes.length > maxBytes) throw new SendError('too-big');
      return { type: m.type, bytes: Buffer.from(m.bytes) };
    },

    // ---- the driver: what the phone, WhatsApp or Meta would do ----
    sent,
    events,
    loggedOut: false,
    refuseNext(code, { retryAt = null } = {}) {
      refuse = { code, retryAt };
    },
    async scan(self = SELF) {
      setState('open', { phone: self.phone });
      return emit({ type: 'linked', self, phone: self.phone, name: self.name });
    },
    /** One message in: from `person` (fakePerson's index or an Identity), in a direct chat or a group; with media when `media` names a type. */
    async inbound({ text = 'hello', person = 1, group = false, groupNo = 1, media: type = null, at = null } = {}) {
      const who = typeof person === 'number' ? fakePerson(person) : person;
      const chat = group ? groupChat(groupNo) : directChat(who);
      let m = null;
      if (type) {
        const ref = nextId('media-');
        media.set(ref, { type, bytes: Buffer.from(`made-up ${type} bytes`) });
        m = { type, size: 20, name: null, ref };
      }
      return emit({
        type: 'message',
        chat,
        message: { externalId: nextId(kind === 'qr' ? '3A' : 'wamid.IN'), direction: 'in', from: who, at: at ?? now(), kind: type ? (type.startsWith('image/') ? 'image' : 'document') : 'text', body: text, media: m },
      });
    },
    /** `n` earlier messages from fakePerson(1..), in batches of `size`. */
    async history(n = 3, { size = 1000 } = {}) {
      const out = [];
      const batches = Math.max(1, Math.ceil(n / size));
      for (let b = 0; b < batches; b += 1) {
        const items = [];
        for (let i = b * size; i < Math.min(n, (b + 1) * size); i += 1) {
          const who = fakePerson((i % 5) + 1);
          items.push({ chat: directChat(who), message: { externalId: nextId('H'), direction: i % 3 === 2 ? 'out' : 'in', from: i % 3 === 2 ? null : who, at: BASE_AT - (n - i) * 60_000, kind: 'text', body: `earlier message ${i + 1}` } });
        }
        out.push(await emit({ type: 'history', batch: { index: b, done: b === batches - 1, total: n }, items }));
      }
      return out;
    },
    async mark(externalId, status, thread = null) {
      const s = sent.find((x) => x.externalId === externalId);
      return emit({ type: 'status', thread: thread || (s && s.chat.thread) || 'unknown', externalId, status });
    },
    async groupChange({ groupNo = 1, members = [1, 2], left = false } = {}) {
      const g = groupChat(groupNo);
      return emit({ type: 'group', thread: g.thread, title: g.title, members: members.map((i) => fakePerson(i)), left });
    },
    async end(reason = 'logged-out', { code = null, relink = reason !== 'removed' } = {}) {
      setState('ended', { reason });
      return emit({ type: 'ended', reason, code, relink });
    },
  };
  if (kind === 'qr') {
    t.pair = async (phone) => {
      if (!/^[1-9][0-9]{5,14}$/.test(String(phone))) throw new SendError('rejected', 'not a phone number');
      setState('code');
      await emit({ type: 'link', state: 'code', code: 'ABCD1234' });
      return { code: 'ABCD1234' };
    };
    t.logout = async () => {
      setState('ended', { reason: 'logged-out' });
    };
  } else {
    t.templates = async () => [{ name: 'hello_world', language: 'en_US', category: 'utility', params: 0, text: 'Hello World' }];
  }
  return t;
}
