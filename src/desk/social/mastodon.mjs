// Mastodon with an access token of the account's own server (docs.joinmastodon.org): mentions as public threads,
// mentions with "direct" visibility as direct chats, replies, and posts.
import fs from 'node:fs';
import { SendError } from '../transport.mjs';
import { lastInbound, readKeys, stateOf } from './account.mjs';
import { polledTransport } from './base.mjs';
import { FILE_MAX, netFailure, outsideUrl, refusal, request } from './http.mjs';

export const TEXT_MAX = 500;
const PAGES = 5;
const ID = /^[A-Za-z0-9]{1,64}$/;

async function call(keys, path, { query, json, body, headers = {}, safe, publishing = false, ok = [200] } = {}) {
  if (!keys) throw new SendError('token', 'Sign in to Mastodon again.');
  const url = new URL(path, keys.server);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const post = json !== undefined || body !== undefined;
  let res;
  try {
    res = await request(url.href, { method: post ? 'POST' : 'GET', json, body, headers: { authorization: `Bearer ${keys.token}`, ...headers }, timeoutMs: body === undefined ? undefined : 120_000 });
  } catch (e) {
    throw netFailure(e, { safe: safe ?? !post, publishing });
  }
  if (!ok.includes(res.status)) throw refusal(res, 'Mastodon', res.data?.error);
  return res;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Every tag out, until none is left (one pass may leave one behind). */
function untagged(html) {
  let text = html;
  for (let was = null; was !== text;) {
    was = text;
    text = text.replace(/<[^>]*>/g, '');
  }
  return text;
}

/** A status's HTML as plain text. */
export const plain = (html) => untagged(String(html ?? '')
  .replace(/<\/p>\s*<p[^>]*>/g, '\n\n')
  .replace(/<br\s*\/?>/g, '\n'))
  .replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (all, e) => {
    if (e[0] !== '#') return ENTITIES[e] ?? all;
    const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  })
  .trim();

const kindOf = (t) => (t === 'image' ? 'image' : t === 'video' || t === 'gifv' ? 'video' : t === 'audio' ? 'audio' : 'document');
const TYPES = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', document: 'application/octet-stream' };

/** A mention's status → { chat, message }. `root`: the first status of its conversation. */
export function toRecord(status, account, root) {
  const from = { externalId: account.id, name: (account.display_name || account.acct).slice(0, 200) };
  const direct = status.visibility === 'direct';
  const a = status.media_attachments?.[0];
  const kind = a ? kindOf(a.type) : 'text';
  const text = [status.spoiler_text, plain(status.content)].filter(Boolean).join('\n');
  return {
    chat: direct
      ? { thread: `dm:${account.id}`, kind: 'direct', peer: from }
      : { thread: root.id, kind: 'public', peer: from, title: `@${account.acct}: ${plain(root.content).slice(0, 80)}`.replace(/\s+/g, ' '), postRef: root.id, url: String(root.url || '').slice(0, 2000) || null },
    message: {
      externalId: status.id,
      direction: 'in',
      from,
      at: Date.parse(status.created_at),
      kind,
      body: text || null,
      media: a?.url && a.url.length <= 2000 ? { type: TYPES[kind], name: null, ref: a.url } : null,
      replyTo: status.in_reply_to_id ?? null,
    },
  };
}

export function createTransport({ number, kind, store, poll }) {
  const state = stateOf(store, number);
  const keys = () => readKeys(number);
  const mentions = (query) => call(keys(), '/api/v1/notifications', { query: { 'types[]': 'mention', ...query } }).then((r) => r.data);

  const net = {
    async self() {
      const me = (await call(keys(), '/api/v1/accounts/verify_credentials')).data;
      // The first look starts at the newest mention there is: older ones are not brought in.
      if (state.get('since') === null) state.set('since', (await mentions({ limit: 1 }))[0]?.id ?? '0');
      return { externalId: me.id, name: `@${me.acct}@${new URL(keys().server).hostname}` };
    },
    async pull(emit) {
      let found = false;
      for (let page = 0; page < PAGES; page += 1) {
        // min_id gives the page right after it, newest first.
        const list = await mentions({ min_id: state.get('since'), limit: 40 });
        for (const n of list.reverse()) {
          const s = n.status;
          if (s) {
            let root = s;
            if (s.visibility !== 'direct' && s.in_reply_to_id && ID.test(s.id)) {
              try {
                root = (await call(keys(), `/api/v1/statuses/${s.id}/context`)).data.ancestors[0] ?? s;
              } catch (e) {
                // Gone or hidden since: the mention stands as its own thread and must not stop the ones behind it.
                if (e.code !== 'rejected') throw e;
              }
            }
            await emit(toRecord(s, n.account, root));
          }
          state.set('since', n.id);
          found = true;
        }
        if (list.length < 40) break;
      }
      return found;
    },
    async send(chat, m) {
      if (m.media) throw new SendError('rejected', 'A Mastodon reply from Inbox is text only.');
      const direct = chat.thread.startsWith('dm:');
      const target = m.replyTo ?? lastInbound(store, number, chat.thread) ?? (direct ? null : chat.thread);
      if (!target || !ID.test(target)) throw new SendError('rejected', 'nothing to answer');
      const to = (await call(keys(), `/api/v1/statuses/${target}`)).data;
      // Mastodon tells the other person only when the text names him.
      const mention = `@${to.account.acct}`;
      const text = to.account.id === state.get('me') || m.body.includes(mention) ? m.body : `${mention} ${m.body}`;
      const res = await call(keys(), '/api/v1/statuses', {
        json: { status: text, in_reply_to_id: target, visibility: direct ? 'direct' : to.visibility },
        headers: { 'idempotency-key': m.key },
        safe: true,
      });
      return { externalId: res.data.id };
    },
    async media(ref, { maxBytes = FILE_MAX } = {}) {
      let res;
      try {
        // A public file of the server: no token goes with it.
        res = await request(ref, { bytes: true, maxBytes, timeoutMs: 120_000 });
      } catch (e) {
        throw netFailure(e, { safe: true });
      }
      if (res.status !== 200) throw new SendError('rejected', 'Mastodon no longer has this file');
      return { type: res.headers.get('content-type') || 'application/octet-stream', bytes: res.data };
    },
  };
  return polledTransport({ number, kind, poll, net, activeMs: 60_000, idleMs: 5 * 60_000 });
}

/** The check of a server and token → { externalId, name, keys, settings }. */
export async function connect({ server, token }) {
  const origin = outsideUrl(/^https?:\/\//.test(server ?? '') ? server : `https://${server}`)?.origin;
  if (!origin || !/^[\x21-\x7e]{10,500}$/.test(token ?? '')) throw new SendError('rejected', 'Give the server\'s address and an access token.');
  const keys = { server: origin, token };
  const me = (await call(keys, '/api/v1/accounts/verify_credentials')).data;
  const instance = (await call(keys, '/api/v2/instance')).data;
  return {
    externalId: me.id,
    name: `@${me.acct}@${new URL(origin).hostname}`,
    keys,
    settings: { me: me.id, textMax: instance?.configuration?.statuses?.max_characters ?? TEXT_MAX },
  };
}

export default {
  limits: (account) => ({ network: 'mastodon', textMax: Number(account.setting('textMax')) || TEXT_MAX, mediaMax: 4, types: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4'], maxBytes: 16 * 1024 * 1024 }),
  schedules: false,
  async publish(job) {
    const keys = readKeys(job.number);
    let ids = job.resume?.ids;
    let pending = job.resume?.pending;
    if (!ids) {
      ids = [];
      pending = [];
      for (const m of job.media ?? []) {
        const form = new FormData();
        form.set('file', new Blob([fs.readFileSync(m.path)], { type: m.type }), m.name || 'file');
        const res = await call(keys, '/api/v2/media', { body: form, safe: true, ok: [200, 202] });
        ids.push(res.data.id);
        if (res.status === 202) pending.push(res.data.id);
      }
    }
    // A video is made ready by the server first; the post waits for it.
    const still = [];
    for (const id of pending) {
      const res = await call(keys, `/api/v1/media/${id}`, { ok: [200, 206] });
      if (res.status === 206) still.push(id);
    }
    if (still.length) return { state: 'wait', afterMs: 5000, resume: { ids, pending: still } };
    // The key makes a repeat within an hour give the same post; after that it could post twice, so 'maybe' stays.
    const res = await call(keys, '/api/v1/statuses', { json: { status: job.text, ...(ids.length ? { media_ids: ids } : {}) }, headers: { 'idempotency-key': job.key }, publishing: true });
    return { externalId: res.data.id, url: res.data.url ?? null };
  },
};
