// The transport of one Meta account: Instagram (direct messages and the comments on its posts), a Page's Messenger,
// or a Page's comments. Desk's transport contract (transport.mjs), polled over the Graph API, so no callback address is
// needed.
//
// What was there when the account was connected comes as history (no rule, no draft, no unread); what is written after
// that comes as live messages. Graph keeps these limits: of a conversation only the 20 newest messages can be read, and
// comments are read on the 25 newest posts.
//
// A reply goes only while the account answers, a direct one only inside 24 hours of the person's last message, and the
// same outbox key never twice.
import fs from 'node:fs';
import path from 'node:path';
import { mediaDir } from '../paths.mjs';
import { SYSTEM } from '../store.mjs';
import { checkEvent, checkOut, checkSendChat, SendError, unsureSend } from '../transport.mjs';
import { client, fetchMedia, isTokenError, readKeys, sendError } from './client.mjs';
import { attachmentUrl, directOf, threadsOf } from './map.mjs';

const WINDOW_MS = 24 * 3_600_000;
const FILE_MAX = 25 * 1024 * 1024;
const PAGES_MAX = 5;
/** The Conversations API takes 2 calls a second. */
const PACE_MS = 500;
const KEEP = 20_000;
const ATTACHMENTS = 'attachments{id,mime_type,name,size,file_url,image_data,video_data}';
const MESSAGES = `messages.limit(20){id,created_time,from,to,message,reply_to,shares{link},${ATTACHMENTS}}`;
const IG_COMMENT = 'id,text,timestamp,username,from';
const SOURCES = {
  instagram: { dm: 'instagram', comments: true },
  messenger: { dm: 'messenger', comments: false },
  fbpage: { dm: null, comments: true },
};
/** The longest text each way, and how it is counted. */
const LIMITS = { instagram: { direct: 1000, bytes: true, public: 2200 }, messenger: { direct: 2000 }, fbpage: { public: 8000 } };

function remember(m, k, v = true) {
  m.set(k, v);
  if (m.size > KEEP) m.delete(m.keys().next().value);
}

export function createTransport({ number, kind, store, poll, now = Date.now, mediaRoot = mediaDir(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const sys = store.view(SYSTEM);
  const source = SOURCES[kind];
  const seen = new Map();
  const conversations = new Map();
  const sentKeys = new Map();
  let keys = null;
  let graph = null;
  let onEvent = null;
  let st = { state: 'off', since: now() };

  const setState = (state, extra = {}) => {
    st = { state, since: now(), ...extra };
  };
  const emit = async (ev) => onEvent?.(checkEvent({ number, at: now(), ...ev }));
  const get = (key) => {
    const row = sys.get('SELECT value FROM account_state WHERE number_id = ? AND key = ? AND number_id IN (SELECT id FROM seen)', number, key);
    return row ? Number(row.value) : null;
  };
  const set = (key, value) => sys.run(
    'INSERT INTO account_state (number_id, key, value) SELECT ?, ?, ? WHERE ? IN (SELECT id FROM seen) ON CONFLICT (number_id, key) DO UPDATE SET value = excluded.value',
    number, key, String(value), number,
  );

  const endToken = async () => {
    if (st.state === 'ended') return;
    setState('ended', { reason: 'token' });
    poll.stop();
    await emit({ type: 'ended', reason: 'token', relink: true });
  };

  /** Each new one as a live message or, written before the account was connected, as history. → how many were new */
  async function deliver(items, floor) {
    const fresh = items.filter((i) => !seen.has(i.message.externalId)).sort((a, b) => a.message.at - b.message.at);
    const old = fresh.filter((i) => i.message.at <= floor);
    if (old.length) await emit({ type: 'history', batch: { index: 0, done: true, total: old.length }, items: old });
    for (const i of old) remember(seen, i.message.externalId);
    let live = 0;
    for (const i of fresh.filter((x) => x.message.at > floor)) {
      const r = await emit({ type: 'message', chat: i.chat, message: i.message });
      remember(seen, i.message.externalId);
      if (r?.stored !== false) live += 1;
    }
    return live + old.length;
  }

  async function directs(floor) {
    const cursor = get('dm');
    const changed = [];
    let after = null;
    let newest = cursor ?? 0;
    for (let page = 0; page < PAGES_MAX; page += 1) {
      const list = await graph.get(`/${keys.pageId}/conversations`, { platform: source.dm, fields: 'id,updated_time', limit: 25, after });
      const rows = Array.isArray(list.data) ? list.data : [];
      let all = rows.length > 0;
      for (const c of rows) {
        const at = Date.parse(c.updated_time) || 0;
        newest = Math.max(newest, at);
        if (cursor !== null && at < cursor) all = false;
        else if (conversations.get(c.id) !== at) changed.push({ id: c.id, at });
      }
      after = list.paging?.next ? list.paging.cursors?.after : null;
      // The first look takes the newest page only.
      if (!after || !all || cursor === null) break;
    }
    let found = 0;
    for (const c of changed.reverse()) {
      await sleep(PACE_MS);
      const got = await graph.get(`/${c.id}`, { fields: MESSAGES });
      const items = (got.messages?.data ?? []).map((m) => directOf(m, keys.selfId)).filter(Boolean);
      found += await deliver(items, floor);
      remember(conversations, c.id, c.at);
    }
    set('dm', newest);
    return found;
  }

  async function comments(floor) {
    let posts;
    if (kind === 'instagram') {
      const got = await graph.get(`/${keys.selfId}/media`, { fields: `id,caption,permalink,comments.limit(50){${IG_COMMENT},replies.limit(50){${IG_COMMENT}}}`, limit: 25 });
      const row = (c, parent) => ({ id: c.id, text: c.text, at: c.timestamp, parent, from: { id: c.from?.id, username: c.from?.username ?? c.username } });
      posts = (got.data ?? []).map((p) => ({
        post: { id: p.id, caption: p.caption, url: p.permalink },
        comments: (p.comments?.data ?? []).flatMap((c) => [row(c, null), ...(c.replies?.data ?? []).map((r) => row(r, c.id))]),
      }));
    } else {
      const got = await graph.get(`/${keys.pageId}/feed`, { fields: 'id,message,permalink_url,comments.filter(stream).order(reverse_chronological).limit(50){id,message,created_time,from,parent{id}}', limit: 25 });
      posts = (got.data ?? []).map((p) => ({
        post: { id: p.id, caption: p.message, url: p.permalink_url },
        comments: (p.comments?.data ?? []).map((c) => ({ id: c.id, text: c.message, at: c.created_time, parent: c.parent?.id ?? null, from: { id: c.from?.id, name: c.from?.name } })),
      }));
    }
    return deliver(posts.flatMap((p) => threadsOf(p.post, p.comments, keys)), floor);
  }

  async function round() {
    if (!graph || st.state === 'off' || st.state === 'ended') return false;
    try {
      if (st.state !== 'open') {
        await graph.get(`/${keys.selfId}`, { fields: 'id' });
        if (st.state === 'off') return false;
        setState('open');
        await emit({ type: 'linked', self: { externalId: keys.selfId, name: keys.name ?? null }, name: keys.name ?? null });
      }
      let floor = get('floor');
      if (floor === null) {
        floor = now();
        set('floor', floor);
      }
      let found = 0;
      if (source.dm) found += await directs(floor);
      if (source.comments) found += await comments(floor);
      return found > 0;
    } catch (e) {
      if (isTokenError(e)) await endToken();
      else if (st.state !== 'off') {
        setState('retrying', { reason: 'meta-unreached' });
        await emit({ type: 'link', state: 'retrying' });
      }
      return false;
    }
  }

  async function deliverSend(chat, m) {
    const limit = LIMITS[kind];
    const max = limit[chat.kind];
    if (!max) throw new SendError('rejected', 'This account has no such chat.');
    if (m.template) throw new SendError('rejected', 'There are no templates here.');
    const size = m.body ? (limit.bytes && chat.kind === 'direct' ? Buffer.byteLength(m.body) : m.body.length) : 0;
    if (size > max) throw new SendError('too-big', `The text is longer than ${max} ${limit.bytes && chat.kind === 'direct' ? 'bytes' : 'characters'}.`);
    if (m.media && !(kind === 'messenger' && chat.kind === 'direct')) throw new SendError('rejected', 'Only text goes here.');
    if (chat.kind === 'public') {
      const r = await graph.post(`/${chat.thread}/${kind === 'instagram' ? 'replies' : 'comments'}`, { message: m.body });
      return r.id;
    }
    const last = sys.get('SELECT last_in FROM chat WHERE number_id = ? AND thread = ? AND number_id IN (SELECT id FROM seen)', number, chat.thread)?.last_in;
    if (!last || now() - Number(last) >= WINDOW_MS) throw new SendError('window-closed', 'The 24-hour window is closed.');
    const to = { recipient: { id: chat.thread }, messaging_type: 'RESPONSE' };
    let first = null;
    if (m.media) {
      const file = path.resolve(m.media.path);
      if (!file.startsWith(path.resolve(mediaRoot) + path.sep)) throw new SendError('rejected', 'a file is sent only from Inbox media folder');
      let bytes;
      try {
        bytes = fs.statSync(file).size;
      } catch {
        throw new SendError('rejected', 'the file is not there');
      }
      if (bytes > FILE_MAX) throw new SendError('too-big');
      const type = /^(image|video|audio)\//.exec(m.media.type)?.[1] ?? 'file';
      const form = new FormData();
      form.set('recipient', JSON.stringify(to.recipient));
      form.set('messaging_type', to.messaging_type);
      form.set('message', JSON.stringify({ attachment: { type, payload: { is_reusable: false } } }));
      form.set('filedata', await fs.openAsBlob(file, { type: m.media.type }), m.media.name ?? 'file');
      first = (await graph.upload(`/${keys.pageId}/messages`, form)).message_id;
      if (!m.body) return first;
    }
    // Messenger has no caption: the text follows the file.
    const r = await graph.post(`/${keys.pageId}/messages`, { ...to, message: { text: m.body }, ...(m.replyTo ? { reply_to: { mid: m.replyTo } } : {}) });
    return first ?? r.message_id;
  }

  return {
    kind,
    number,
    async start(cb) {
      onEvent = cb;
      keys = readKeys(number);
      if (!keys) return endToken();
      graph = client(keys);
      setState('connecting');
      poll.every(round);
    },
    async stop() {
      poll.stop();
      onEvent = null;
      graph = null;
      setState('off');
    },
    status: () => ({ ...st }),
    async send(chat, message) {
      const c = checkSendChat(chat);
      const m = checkOut(message);
      if (sentKeys.has(m.key)) return { externalId: sentKeys.get(m.key) };
      if (st.state !== 'open') throw new SendError('not-linked');
      let externalId;
      try {
        externalId = await deliverSend(c, m);
      } catch (e) {
        const err = sendError(e);
        if (err.code === 'token') await endToken();
        throw err;
      }
      if (typeof externalId !== 'string' || !externalId) throw unsureSend('Meta gave no message id: look before sending it again');
      remember(sentKeys, m.key, externalId);
      // Its echo in the next round is already stored.
      remember(seen, externalId);
      return { externalId };
    },
    async media(ref, { maxBytes }) {
      const id = /^m:([A-Za-z0-9_.-]{1,256})$/.exec(ref)?.[1];
      if (!id || !graph) throw new SendError('rejected', 'no such file');
      let got;
      try {
        got = await graph.get(`/${id}`, { fields: ATTACHMENTS });
      } catch (e) {
        throw sendError(e, { sent: 'no' });
      }
      return fetchMedia(attachmentUrl(got.attachments?.data?.[0]), { maxBytes });
    },
  };
}
