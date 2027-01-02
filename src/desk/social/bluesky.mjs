// Bluesky with an app password (docs.bsky.app): mentions, replies and quotes of the account's posts as public threads,
// direct messages (only with an app password that allows them), replies, and posts. Nothing needs a public address.
import fs from 'node:fs';
import { SendError } from '../transport.mjs';
import { lastInbound, readKeys, stateOf, writeKeys } from './account.mjs';
import { polledTransport } from './base.mjs';
import { netFailure, outsideUrl, refusal, request } from './http.mjs';

export const SERVER = 'https://bsky.social';
export const TEXT_MAX = 300;
export const DM_MAX = 1000;
export const IMAGE_MAX = 2_000_000;
const CHAT_PROXY = { 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat' };
const PAGES = 5;

const graphemes = (t) => [...new Intl.Segmenter().segment(t)].length;

async function call(server, method, { token, query, json, body, headers = {}, publishing = false } = {}) {
  const url = new URL(`/xrpc/${method}`, server);
  for (const [k, v] of Object.entries(query ?? {})) for (const x of [].concat(v ?? [])) url.searchParams.append(k, String(x));
  const post = json !== undefined || body !== undefined;
  try {
    return await request(url.href, { method: post || method === 'com.atproto.server.refreshSession' ? 'POST' : 'GET', json, body, headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  } catch (e) {
    throw netFailure(e, { safe: !post, publishing });
  }
}
const expired = (res) => res.status === 401 || res.data?.error === 'ExpiredToken' || res.data?.error === 'InvalidToken';
const fail = (res) => refusal(res, 'Bluesky', res.data?.message);

/** A new session from the app password → the keys to keep. */
async function signIn({ server, handle, password }) {
  const res = await call(server, 'com.atproto.server.createSession', { json: { identifier: handle, password } });
  if (res.status !== 200) {
    if (res.status === 429) throw fail(res);
    throw new SendError('token', 'Bluesky did not take this name and app password.');
  }
  const d = res.data;
  // The account's own server (its PDS) when the sign-in names it.
  const pds = outsideUrl(d.didDoc?.service?.find((s) => s.id === '#atproto_pds')?.serviceEndpoint)?.origin;
  return { server, pds: pds ?? server, handle: d.handle, did: d.did, password, access: d.accessJwt, refresh: d.refreshJwt };
}

// One refresh at a time per account: the transport and a post share its sign-in.
const refreshing = new Map();
async function renew(number, old) {
  let p = refreshing.get(number);
  if (!p) {
    p = (async () => {
      const now = readKeys(number);
      if (now && now.access !== old) return now;
      const res = await call(now.pds, 'com.atproto.server.refreshSession', { token: now.refresh });
      const keys = res.status === 200 ? { ...now, access: res.data.accessJwt, refresh: res.data.refreshJwt } : await signIn(now);
      writeKeys(number, keys);
      return keys;
    })().finally(() => refreshing.delete(number));
    refreshing.set(number, p);
  }
  return p;
}

/** A call as the account; an ended session is renewed once. → the data */
async function as(number, method, options = {}) {
  let keys = readKeys(number);
  if (!keys) throw new SendError('token', 'Sign in to Bluesky again.');
  let res = await call(keys.pds, method, { ...options, token: keys.access });
  if (expired(res)) {
    keys = await renew(number, keys.access);
    res = await call(keys.pds, method, { ...options, token: keys.access });
  }
  if (res.status !== 200) throw fail(res);
  return res.data;
}

// A record is named by its address and content id; both are needed to answer it, so both are its id here.
const ref = (id) => {
  const [uri, cid] = String(id).split('|');
  if (!uri?.startsWith('at://') || !cid) throw new SendError('rejected', 'not a Bluesky post');
  return { uri, cid };
};
const pair = (r) => `${r.uri}|${r.cid}`;
export const postUrl = (uri) => {
  const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([A-Za-z0-9._~-]+)$/.exec(uri);
  return m ? `https://bsky.app/profile/${m[1]}/post/${m[2]}` : null;
};

/** Links and hashtags as facets (byte offsets): without them Bluesky shows plain text. */
export function facetsOf(text) {
  const out = [];
  const at = (i) => Buffer.byteLength(text.slice(0, i));
  const add = (start, word, feature) => out.push({ index: { byteStart: at(start), byteEnd: at(start + word.length) }, features: [feature] });
  for (const m of text.matchAll(/https?:\/\/[^\s]+/g)) {
    const word = m[0].replace(/[.,;:!?)\]]+$/, '');
    add(m.index, word, { $type: 'app.bsky.richtext.facet#link', uri: word });
  }
  for (const m of text.matchAll(/(?<=^|\s)#(?!\d+(?:\s|$))[^\s#.,;:!?()[\]]{1,64}/g)) add(m.index, m[0], { $type: 'app.bsky.richtext.facet#tag', tag: m[0].slice(1) });
  return out;
}

async function createPost(number, text, { reply, embed, publishing = false } = {}) {
  if (graphemes(text) > TEXT_MAX || Buffer.byteLength(text) > 3000) throw new SendError('too-big', `A Bluesky post has at most ${TEXT_MAX} characters.`);
  const facets = facetsOf(text);
  const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), ...(facets.length ? { facets } : {}), ...(reply ? { reply } : {}), ...(embed ? { embed } : {}) };
  return as(number, 'com.atproto.repo.createRecord', { json: { repo: readKeys(number)?.did, collection: 'app.bsky.feed.post', record }, publishing });
}

const person = (a) => ({ externalId: a.did, name: (a.displayName || a.handle || '').slice(0, 200) || null });

/** One notification → { chat, message }. */
export function toRecord(n) {
  const root = n.record?.reply?.root ?? { uri: n.uri, cid: n.cid };
  const parent = n.record?.reply?.parent;
  const from = person(n.author);
  const text = String(n.record?.text ?? '');
  return {
    chat: { thread: pair(root), kind: 'public', peer: from, title: `@${n.author.handle}: ${text.slice(0, 80)}`.replace(/\s+/g, ' '), postRef: root.uri, url: postUrl(root.uri) },
    message: { externalId: pair(n), direction: 'in', from, at: Date.parse(n.indexedAt), kind: 'text', body: text || (n.record?.embed ? '[picture or link]' : null), replyTo: parent ? pair(parent) : null },
  };
}

export function createTransport({ number, kind, store, poll }) {
  const state = stateOf(store, number);

  async function mentions(emit) {
    const since = Number(state.get('since') || 0);
    const fresh = [];
    let cursor;
    for (let page = 0; page < PAGES; page += 1) {
      const d = await as(number, 'app.bsky.notification.listNotifications', { query: { reasons: ['mention', 'reply', 'quote'], limit: 50, cursor } });
      const newer = d.notifications.filter((n) => Date.parse(n.indexedAt) > since);
      fresh.push(...newer);
      cursor = d.cursor;
      if (!cursor || newer.length < d.notifications.length) break;
    }
    fresh.sort((a, b) => Date.parse(a.indexedAt) - Date.parse(b.indexedAt));
    for (const n of fresh) {
      if (['mention', 'reply', 'quote'].includes(n.reason) && n.author.did !== readKeys(number)?.did) await emit(toRecord(n));
      state.set('since', Date.parse(n.indexedAt));
    }
    return fresh.length > 0;
  }

  async function messages(emit) {
    if (state.get('dm') === 'off') return false;
    let convos;
    try {
      ({ convos } = await as(number, 'chat.bsky.convo.listConvos', { query: { limit: 50 }, headers: CHAT_PROXY }));
    } catch (e) {
      // An app password without "direct messages" is refused here only: mentions and posts go on.
      if (e instanceof SendError && e.code === 'rejected' && / \((400|403)\)/.test(e.message)) {
        state.set('dm', 'off');
        return false;
      }
      throw e;
    }
    const since = Number(state.get('dmSince') || 0);
    const mine = readKeys(number)?.did;
    const found = [];
    for (const c of convos) {
      if (c.kind?.$type?.endsWith('#groupConvo') || !(Date.parse(c.lastMessage?.sentAt) > since)) continue;
      const other = c.members.find((m) => m.did !== mine);
      if (!other) continue;
      const d = await as(number, 'chat.bsky.convo.getMessages', { query: { convoId: c.id, limit: 50 }, headers: CHAT_PROXY });
      for (const m of d.messages) if (m.text !== undefined && Date.parse(m.sentAt) > since) found.push({ c, other, m, at: Date.parse(m.sentAt) });
    }
    found.sort((a, b) => a.at - b.at);
    for (const { c, other, m, at } of found) {
      const peer = person(other);
      const own = m.sender?.did === mine;
      await emit({
        chat: { thread: `dm:${c.id}`, kind: 'direct', peer },
        message: { externalId: m.id, direction: own ? 'out' : 'in', from: own ? null : peer, at, kind: 'text', body: m.text },
      });
      state.set('dmSince', at);
    }
    return found.length > 0;
  }

  const net = {
    async self() {
      const d = await as(number, 'com.atproto.server.getSession');
      // The first look starts now: what was there before the account was connected is not brought in.
      for (const key of ['since', 'dmSince']) if (state.get(key) === null) state.set(key, Date.now());
      return { externalId: d.did, name: `@${d.handle}` };
    },
    async pull(emit) {
      const a = await mentions(emit);
      const b = await messages(emit);
      return a || b;
    },
    async send(chat, m) {
      if (m.media) throw new SendError('rejected', 'A Bluesky reply from Inbox is text only.');
      if (chat.thread.startsWith('dm:')) {
        if (graphemes(m.body) > DM_MAX) throw new SendError('too-big', `A Bluesky message has at most ${DM_MAX} characters.`);
        const d = await as(number, 'chat.bsky.convo.sendMessage', { json: { convoId: chat.thread.slice(3), message: { text: m.body } }, headers: CHAT_PROXY });
        return { externalId: d.id };
      }
      const parent = ref(m.replyTo ?? lastInbound(store, number, chat.thread) ?? chat.thread);
      const d = await createPost(number, m.body, { reply: { root: ref(chat.thread), parent } });
      return { externalId: pair(d) };
    },
    async media() {
      throw new SendError('rejected', 'no media here');
    },
  };
  return polledTransport({ number, kind, poll, net, activeMs: 60_000, idleMs: 5 * 60_000 });
}

/** The check of a name and app password → { externalId, name, keys }. */
export async function connect({ handle, token, server = SERVER }) {
  const origin = outsideUrl(server)?.origin;
  if (!origin || !handle) throw new SendError('rejected', 'Give the Bluesky name and an app password.');
  const keys = await signIn({ server: origin, handle: handle.replace(/^@/, ''), password: token });
  return { externalId: keys.did, name: `@${keys.handle}`, keys };
}

export default {
  limits: { network: 'bluesky', textMax: TEXT_MAX, mediaMax: 4, types: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'], maxBytes: IMAGE_MAX },
  schedules: false,
  async publish(job) {
    const images = [];
    for (const m of job.media ?? []) {
      const bytes = fs.readFileSync(m.path);
      if (bytes.length > IMAGE_MAX) throw new SendError('too-big', 'A Bluesky picture is at most 2 MB.');
      const d = await as(job.number, 'com.atproto.repo.uploadBlob', { body: bytes, headers: { 'content-type': m.type } });
      images.push({ alt: '', image: d.blob });
    }
    if (images.length > 4) throw new SendError('rejected', 'A Bluesky post has at most 4 pictures.');
    const d = await createPost(job.number, job.text, { embed: images.length ? { $type: 'app.bsky.embed.images', images } : null, publishing: true });
    return { externalId: pair(d), url: postUrl(d.uri) };
  },
};
