// The transport of the hosted inbox. Desk needs no public address, so it asks: the conversations changed since the last
// look (`updatedSince`, Zernio's own cursor) and, less often, the comment counts of the newest posts. Only what arrived
// after the account was connected comes in, so no rule ever answers an old message.
//
// A direct conversation is the thread `dm.<id>`, a top-level comment with its replies the public thread `c.<id>`.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { readKeys, lastInbound, stateOf } from '../social/account.mjs';
import { polledTransport } from '../social/base.mjs';
import { FILE_MAX, netFailure, request } from '../social/http.mjs';
import { SendError } from '../transport.mjs';
import { SYSTEM } from '../store.mjs';
import { accounts, call } from './api.mjs';

/** Comments are read live from the platforms: asked at most this often. */
export const COMMENTS_EVERY_MS = 5 * 60_000;
/** A file of a reply goes in the request itself, which Zernio takes up to about 4 MB. */
export const UPLOAD_MAX = 4 * 1024 * 1024 - 64 * 1024;
const PAGES = 10;
const MESSAGE_PAGES = 3;
const POSTS_PER_LOOK = 20;
const KINDS = { image: 'image', video: 'video', audio: 'audio', file: 'document', sticker: 'sticker' };

const ext = (v) => (typeof v === 'string' && /^[\x21-\x7e]{1,250}$/.test(v) ? v : null);
const text = (v, max) => (typeof v === 'string' && v.length ? v.replace(/\u0000/g, '').slice(0, max) : null);
const name = (v) => text(v, 200);

/** One message of a conversation → { chat, message }, or null (deleted, or without an id). */
export function messageRecord(c, m) {
  const id = ext(m.id);
  const thread = ext(c.id);
  if (!id || !thread || m.isDeleted) return null;
  const out = m.direction === 'outgoing';
  const peer = { externalId: ext(c.participantId) || thread, name: name(c.participantName) || name(c.participantUsername) };
  const file = m.attachments?.[0];
  const body = text(m.message, 65536);
  return {
    chat: c.isGroup ? { thread: `dm.${thread}`, kind: 'group', title: text(c.participantName, 300) || 'Group' } : { thread: `dm.${thread}`, kind: 'direct', peer },
    message: {
      externalId: id,
      direction: out ? 'out' : 'in',
      from: out ? null : { externalId: ext(m.senderId) || peer.externalId, name: name(m.senderName) || peer.name },
      at: Date.parse(m.createdAt ?? m.sentAt),
      kind: file ? KINDS[file.type] ?? 'document' : body ? 'text' : 'other',
      body: body ?? (file ? null : 'A message Inbox cannot show: open it in the network\'s app.'),
      subject: text(m.subject, 1000),
      media: file ? { type: text(file.mimeType, 120) || 'application/octet-stream', size: null, name: text(file.name, 300), ref: JSON.stringify([thread, id, 0]) } : null,
    },
  };
}

/** One comment under `top` on a post → { chat, message }, or null. */
export function commentRecord(c, top, post) {
  const id = ext(c.id);
  const thread = ext(top.id);
  if (!id || !thread) return null;
  const who = (x) => ({ externalId: ext(x.from?.id) || ext(x.from?.username) || ext(x.id), name: name(x.from?.name) || name(x.from?.username) });
  const own = !!c.from?.isOwner;
  const url = text(top.url || post.permalink, 2000);
  return {
    chat: { thread: `c.${thread}`, kind: 'public', peer: top.from?.isOwner ? null : who(top), title: `${who(top).name || 'Comment'}: ${top.message || ''}`.replace(/\s+/g, ' ').slice(0, 120), postRef: ext(post.id), url },
    message: { externalId: id, direction: own ? 'out' : 'in', from: own ? null : who(c), at: Date.parse(c.createdTime), kind: 'text', body: text(c.message, 65536) ?? '', replyTo: c === top ? null : thread },
  };
}

export function createTransport({ number, kind, store, poll, now = Date.now }) {
  const state = stateOf(store, number);
  const key = () => readKeys(number)?.key;
  let commentsAt = 0;

  const platform = (thread, value) => {
    if (value && state.get(`p:${thread}`) !== String(value)) state.set(`p:${thread}`, value);
  };

  /** Our own send read back under another id: the message Desk already has is the one. */
  const echo = (r) => !!store.view(SYSTEM).get(
    `SELECT 1 AS one FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id = ? AND chat.thread = ? AND message.direction = 'out' AND message.body = ?
     AND message.external_id <> ? AND abs(message.at - ?) < 600000 AND chat.number_id IN (SELECT id FROM seen)`,
    number, r.chat.thread, r.message.body, r.message.externalId, r.message.at,
  );

  async function conversation(c, since, emit) {
    const from = Number(state.get('connected'));
    const found = [];
    let cursor = null;
    for (let page = 0; page < MESSAGE_PAGES; page += 1) {
      const d = await call(key(), 'GET', `/conversations/${encodeURIComponent(c.id)}/messages`, { query: { sort: 'sent-desc', limit: 50, cursor } });
      const list = d?.data ?? [];
      for (const m of list) {
        const at = Date.parse(m.createdAt ?? m.sentAt);
        if (at >= from) {
          const r = messageRecord(c, m);
          if (r && !(m.sentVia === 'api' && r.message.body && echo(r))) found.push(r);
        }
      }
      cursor = d?.pagination?.nextCursor;
      const oldest = Date.parse(list.at(-1)?.createdAt ?? list.at(-1)?.sentAt);
      if (!cursor || !(oldest >= Math.max(from, since - 3_600_000))) break;
    }
    found.sort((a, b) => a.message.at - b.message.at);
    if (found.length) platform(found[0].chat.thread, c.platform);
    for (const r of found) await emit(r);
    return found.length;
  }

  async function conversations(emit) {
    const since = state.get('since');
    let cursor = state.get('cursor') || null;
    let found = 0;
    for (let page = 0; page < PAGES; page += 1) {
      const d = await call(key(), 'GET', '/conversations', { query: { updatedSince: since, limit: 100, cursor } });
      for (const c of d?.data ?? []) if (ext(c.id)) found += await conversation(c, Date.parse(since), emit);
      cursor = d?.pagination?.nextCursor;
      if (d?.pagination?.hasMore && cursor) continue;
      const next = d?.sync?.nextUpdatedSince;
      // An account that could not be read is asked again over the same time, for at most a day.
      const held = d?.meta?.accountsFailed > 0 && Date.parse(since) > now() - 86_400_000;
      if (next && !held) state.set('since', next);
      state.set('cursor', '');
      return found;
    }
    state.set('cursor', cursor);
    return found;
  }

  async function comments(emit) {
    const from = Number(state.get('connected'));
    const d = await call(key(), 'GET', '/comments/posts', { query: { limit: 50 } });
    const known = JSON.parse(state.get('counts') || '{}');
    const counts = {};
    let read = 0;
    let found = 0;
    for (const post of d?.data ?? []) {
      const k = `${post.accountId} ${post.id}`;
      counts[k] = known[k] ?? 0;
      if (post.commentCount === counts[k] || read >= POSTS_PER_LOOK) continue;
      read += 1;
      const records = [];
      let cursor = null;
      // Facebook lists the oldest first, so the newest of a busy post are on a later page.
      for (let page = 0; page < MESSAGE_PAGES; page += 1) {
        const got = await call(key(), 'GET', '/comments', { query: { accountId: post.accountId, postId: post.id, limit: 100, cursor } });
        for (const top of got?.data ?? []) {
          let replies = top.replies ?? [];
          if (top.repliesHasMore || top.replyCount > replies.length) {
            replies = (await call(key(), 'GET', '/comments', { query: { accountId: post.accountId, postId: post.id, parentCommentId: top.id, limit: 100 } }))?.data ?? replies;
          }
          for (const c of [top, ...replies]) {
            if (!(Date.parse(c.createdTime) >= from)) continue;
            const r = commentRecord(c, top, post);
            if (r) records.push(r);
          }
        }
        cursor = got?.pagination?.nextCursor;
        if (!cursor) break;
      }
      records.sort((a, b) => a.message.at - b.message.at);
      for (const r of records) {
        platform(r.chat.thread, post.platform);
        await emit(r);
      }
      found += records.length;
      counts[k] = post.commentCount;
    }
    state.set('counts', JSON.stringify(counts));
    return found;
  }

  async function attachmentForm(chat, m) {
    const bytes = fs.readFileSync(m.media.path);
    if (bytes.length > UPLOAD_MAX) throw new SendError('too-big', 'A file through Zernio is at most 4 MB.');
    const form = new FormData();
    form.set('conversationId', chat.thread.slice(3));
    if (m.body) form.set('message', m.body);
    form.set('attachment', new Blob([bytes], { type: m.media.type }), m.media.name || 'file');
    return form;
  }

  const net = {
    async self() {
      const list = await accounts(key());
      if (state.get('connected') === null) {
        state.set('connected', now());
        state.set('since', new Date(now()).toISOString());
      }
      state.set('accounts', JSON.stringify(list));
      return { externalId: idOfKey(key()), name: 'Zernio' };
    },
    async pull(emit) {
      let found = await conversations(emit);
      if (now() - commentsAt >= COMMENTS_EVERY_MS) {
        commentsAt = now();
        try {
          found += await comments(emit);
          state.set('commentsError', '');
        } catch (e) {
          // A plan without comments must not stop the direct messages.
          if (e instanceof SendError && (e.code === 'token' || e.code === 'pace')) throw e;
          state.set('commentsError', String(e.message).slice(0, 200));
        }
      }
      return found > 0;
    },
    async send(chat, m) {
      // The same for every try of one outbox row, so Zernio sends it once.
      const idempotencyKey = crypto.createHash('sha256').update(`${number} ${m.key}`).digest('hex');
      if (chat.kind === 'public') {
        if (m.media) throw new SendError('rejected', 'A reply to a comment is text only.');
        const to = m.replyTo || lastInbound(store, number, chat.thread) || chat.thread.slice(2);
        const d = await call(key(), 'POST', `/comments/${encodeURIComponent(to)}/replies`, { json: { text: m.body }, idempotencyKey });
        return { externalId: ext(d?.id) ?? idempotencyKey };
      }
      const sent = m.media
        ? await call(key(), 'POST', '/messages', { body: await attachmentForm(chat, m), idempotencyKey, timeoutMs: 120_000 })
        : await call(key(), 'POST', '/messages', { json: { conversationId: chat.thread.slice(3), message: m.body, ...(m.replyTo ? { replyTo: m.replyTo } : {}) }, idempotencyKey });
      return { externalId: ext(sent?.messageId) ?? idempotencyKey };
    },
    async media(ref, { maxBytes = FILE_MAX } = {}) {
      const [c, m, i] = JSON.parse(ref);
      const d = await call(key(), 'GET', `/conversations/${encodeURIComponent(c)}/messages/${encodeURIComponent(m)}/attachments/${Number(i)}`);
      let res;
      try {
        // The file's own address: never with the key.
        res = await request(String(d?.url), { bytes: true, maxBytes, timeoutMs: 120_000 });
      } catch (e) {
        throw netFailure(e, { safe: true });
      }
      if (res.status !== 200) throw new SendError('rejected', 'the file is no longer there');
      return { type: res.headers.get('content-type') || 'application/octet-stream', bytes: res.data };
    },
  };
  return polledTransport({ number, kind, poll, net, activeMs: 60_000, idleMs: 5 * 60_000, now });
}

/** What the store keeps of a key, to know the same one again. */
export const idOfKey = (key) => `zernio.${crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 20)}`;
