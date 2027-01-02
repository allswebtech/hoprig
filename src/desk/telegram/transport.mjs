// The customer bot on Telegram: private chats and the groups it is in, read by long polling (no public address), replies
// and files. It is a second bot: Telegram lets one program read a bot, and Hoprig's team door reads the first.
import fs from 'node:fs';
import { readKeys, stateOf } from '../social/account.mjs';
import { polledTransport } from '../social/base.mjs';
import { FILE_MAX, netFailure, request } from '../social/http.mjs';
import { SendError } from '../transport.mjs';
import { API, bot, sendOne } from './api.mjs';

const LONG_POLL_S = 25;
const MESSAGE_ID = /^-?[0-9]+:([0-9]+)$/;

const nameOf = (u) => [u?.first_name, u?.last_name].filter(Boolean).join(' ').slice(0, 200) || u?.username || null;

/** The kinds of a message: [kind, its file, the text that stands for it]. */
function partsOf(m) {
  const photo = m.photo?.at(-1);
  if (photo) return ['image', { ...photo, mime_type: 'image/jpeg' }];
  if (m.sticker) return ['sticker', { ...m.sticker, mime_type: m.sticker.is_video ? 'video/webm' : 'image/webp' }, m.sticker.emoji];
  if (m.voice) return ['audio', { mime_type: 'audio/ogg', ...m.voice }];
  if (m.audio) return ['audio', { mime_type: 'audio/mpeg', ...m.audio }];
  const video = m.video ?? m.video_note ?? m.animation;
  if (video) return ['video', { mime_type: 'video/mp4', ...video }];
  if (m.document) return ['document', { mime_type: 'application/octet-stream', ...m.document }];
  if (m.location) return ['location', null, `${m.location.latitude}, ${m.location.longitude}`];
  if (m.contact) return ['contact', null, [m.contact.first_name, m.contact.last_name, m.contact.phone_number].filter(Boolean).join(' ')];
  return [m.text === undefined ? 'other' : 'text', null];
}

/** A Telegram message → { chat, message } of the contract, or null (a channel's post, another bot, a service note). */
export function toRecord(m) {
  if (!m?.chat || !m.from || m.from.is_bot) return null;
  const direct = m.chat.type === 'private';
  if (!direct && m.chat.type !== 'group' && m.chat.type !== 'supergroup') return null;
  const [kind, file, words] = partsOf(m);
  if (kind === 'other') return null; // "x joined", "x pinned": nothing a person wrote
  const from = { externalId: String(m.from.id), name: nameOf(m.from) };
  return {
    chat: direct ? { thread: String(m.chat.id), kind: 'direct', peer: from } : { thread: String(m.chat.id), kind: 'group', title: String(m.chat.title || 'Group').slice(0, 300) },
    message: {
      externalId: `${m.chat.id}:${m.message_id}`,
      direction: 'in',
      from,
      at: m.date * 1000,
      kind,
      body: m.text ?? m.caption ?? words ?? null,
      media: file ? { type: file.mime_type, size: file.file_size ?? null, name: file.file_name ?? null, ref: file.file_id } : null,
      replyTo: m.reply_to_message ? `${m.chat.id}:${m.reply_to_message.message_id}` : null,
    },
  };
}

export function createTransport({ number, kind, store, poll }) {
  const state = stateOf(store, number);
  let stopper = new AbortController();
  const token = () => readKeys(number)?.token;

  const net = {
    async self() {
      stopper = new AbortController();
      const me = await bot(token(), 'getMe', { signal: stopper.signal });
      return { externalId: String(me.id), name: me.username ? `@${me.username}` : nameOf(me) };
    },
    async pull(emit) {
      const offset = Number(state.get('offset') || 0);
      const updates = await bot(token(), 'getUpdates', {
        json: { offset, timeout: LONG_POLL_S, allowed_updates: ['message'] },
        signal: stopper.signal,
        timeoutMs: (LONG_POLL_S + 10) * 1000,
      });
      for (const u of updates) {
        const record = toRecord(u.message);
        if (record) await emit(record);
        // Only after it is stored: the next call with this offset makes Telegram forget it.
        state.set('offset', u.update_id + 1);
      }
      return true;
    },
    async send(chat, m) {
      const id = m.replyTo && MESSAGE_ID.exec(m.replyTo)?.[1];
      const more = id ? { reply_parameters: { message_id: Number(id), allow_sending_without_reply: true } } : {};
      const sent = await sendOne(token(), { chat: chat.thread, text: m.body, media: m.media, bytes: m.media ? fs.readFileSync(m.media.path) : null, more });
      return { externalId: `${chat.thread}:${sent.message_id}` };
    },
    async media(ref, { maxBytes = FILE_MAX } = {}) {
      const file = await bot(token(), 'getFile', { json: { file_id: ref } });
      if (!/^[A-Za-z0-9_./-]+$/.test(file.file_path ?? '') || file.file_path.includes('..')) throw new SendError('rejected', 'no such file');
      let res;
      try {
        res = await request(`${API}/file/bot${token()}/${file.file_path}`, { bytes: true, maxBytes, timeoutMs: 120_000 });
      } catch (e) {
        throw netFailure(e, { safe: true });
      }
      if (res.status !== 200) throw new SendError('rejected', 'Telegram no longer has this file');
      return { type: res.headers.get('content-type') || 'application/octet-stream', bytes: res.data };
    },
    abort: () => stopper.abort(),
  };
  // Long polling: the request waits at Telegram, so a message comes at once and a quiet bot costs one idle connection.
  return polledTransport({ number, kind, poll, net, activeMs: 500, idleMs: 60_000 });
}

/** The check of a token when it is pasted → { externalId, name, keys }. */
export async function connect({ token }) {
  const me = await bot(token, 'getMe');
  const hook = await bot(token, 'getWebhookInfo');
  if (hook.url) throw new SendError('token', 'Another program reads this bot. The customer bot must be a second bot of its own.');
  return { externalId: String(me.id), name: me.username ? `@${me.username}` : nameOf(me), keys: { token } };
}
