// A small client of Telegram's Bot API (core.telegram.org/bots/api). The token is part of the address, so no address is
// ever put in an error or a log.
import { netFailure, refusal, request } from '../social/http.mjs';
import { SendError } from '../transport.mjs';

export const API = 'https://api.telegram.org';
export const TOKEN = /^[0-9]{3,20}:[A-Za-z0-9_-]{20,100}$/;

/** One method → its `result`. `write`: a failure says whether it may have gone out. */
export async function bot(token, method, { json, body, signal, timeoutMs, write = false, publishing = false } = {}) {
  if (!TOKEN.test(token ?? '')) throw new SendError('token', 'That is not a Telegram bot token.');
  let res;
  try {
    res = await request(`${API}/bot${token}/${method}`, { method: 'POST', json, body, signal, timeoutMs });
  } catch (e) {
    throw write ? netFailure(e, { publishing }) : e;
  }
  if (res.status === 200 && res.data?.ok) return res.data.result;
  // 404: Telegram does not know the token. 409: another program reads this bot (the team's, or a webhook).
  if (res.status === 401 || res.status === 404) throw new SendError('token', 'Telegram does not take this bot token.');
  if (res.status === 409) throw new SendError('token', 'Another program reads this bot. The customer bot must be a second bot of its own.');
  if (res.status === 429) {
    throw new SendError('pace', 'Telegram asks to wait.', { retryAt: Date.now() + Number(res.data?.parameters?.retry_after || 30) * 1000 });
  }
  throw refusal(res, 'Telegram', res.data?.description);
}

const FIELDS = { photo: 'sendPhoto', video: 'sendVideo', audio: 'sendAudio', document: 'sendDocument' };
export const PHOTO_MAX = 10 * 1024 * 1024;
export const UPLOAD_MAX = 50 * 1024 * 1024;
export const CAPTION_MAX = 1024;
export const TEXT_MAX = 4096;

/** The way a file goes: a photo or a video as itself, anything else as a document. */
export const fieldOf = (type, size) => (/^image\/(jpeg|png)$/.test(type) && size <= PHOTO_MAX ? 'photo' : type === 'video/mp4' ? 'video' : /^audio\/(mpeg|mp4)$/.test(type) ? 'audio' : 'document');

/** One message: text, or one file with the text as its caption. `more`: reply_parameters. → the sent message */
export async function sendOne(token, { chat, text, media, bytes, more = {}, publishing = false }) {
  if (!media) {
    if (!text || text.length > TEXT_MAX) throw new SendError(text ? 'too-big' : 'rejected', `A Telegram message has at most ${TEXT_MAX} characters.`);
    return bot(token, 'sendMessage', { json: { chat_id: chat, text, ...more }, write: true, publishing });
  }
  if (bytes.length > UPLOAD_MAX) throw new SendError('too-big', 'Telegram takes files up to 50 MB.');
  if (text && text.length > CAPTION_MAX) throw new SendError('too-big', `A text with a file has at most ${CAPTION_MAX} characters.`);
  const field = fieldOf(media.type, bytes.length);
  const form = new FormData();
  form.set('chat_id', String(chat));
  if (text) form.set('caption', text);
  for (const [k, v] of Object.entries(more)) form.set(k, JSON.stringify(v));
  form.set(field, new Blob([bytes], { type: media.type }), media.name || 'file');
  return bot(token, FIELDS[field], { body: form, write: true, publishing, timeoutMs: 120_000 });
}
