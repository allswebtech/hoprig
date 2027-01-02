// Comments on the owner's YouTube channel (YouTube Data API v3), read and answered. The sign-in is his own Google Cloud
// OAuth client (type Desktop app). Quota: a look costs 1 unit, a reply 50, of 10,000 a day.
import { SendError } from '../transport.mjs';
import { stateOf } from './account.mjs';
import { polledTransport } from './base.mjs';
import { netFailure, refusal, request } from './http.mjs';
import { authorize, authorized, REDIRECT, token } from './oauth.mjs';

const API = 'https://www.googleapis.com/youtube/v3';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';
export const TEXT_MAX = 10_000;

const client = (k) => ({ client_id: k.clientId, client_secret: k.clientSecret });
const refresh = (k) => token(TOKEN_URL, { ...client(k), grant_type: 'refresh_token', refresh_token: k.refresh });

function answer(res) {
  if (res.status === 200) return res.data;
  const reason = res.data?.error?.errors?.[0]?.reason;
  // The day's quota is used up: it frees at midnight Pacific time, so ask again in an hour.
  if (reason === 'quotaExceeded' || reason === 'rateLimitExceeded') throw new SendError('pace', 'YouTube\'s limit for today is used up.', { retryAt: Date.now() + 3_600_000 });
  throw refusal(res, 'YouTube', reason);
}

async function get(access, path, query) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
  try {
    return await request(url.href, { headers: { authorization: `Bearer ${access}` } });
  } catch (e) {
    throw netFailure(e, { safe: true });
  }
}
const read = async (number, path, query) => answer(await authorized(number, refresh, (access) => get(access, path, query)));

/** One comment → { chat, message }. `top`: the thread's first comment; `mine`: the channel's own id. */
export function toRecord(c, top, mine) {
  const s = c.snippet;
  const who = (x) => ({ externalId: x.authorChannelId?.value ?? x.authorDisplayName.replace(/[^\x21-\x7e]/g, '_').slice(0, 200), name: x.authorDisplayName.slice(0, 200) });
  const own = s.authorChannelId?.value === mine;
  const video = top.snippet.videoId;
  return {
    chat: {
      thread: top.id,
      kind: 'public',
      peer: who(top.snippet),
      title: `${top.snippet.authorDisplayName}: ${top.snippet.textDisplay}`.replace(/\s+/g, ' ').slice(0, 120),
      postRef: video ?? null,
      url: video ? `https://www.youtube.com/watch?v=${encodeURIComponent(video)}&lc=${encodeURIComponent(top.id)}` : null,
    },
    message: {
      externalId: c.id,
      direction: own ? 'out' : 'in',
      from: own ? null : who(s),
      at: Date.parse(s.publishedAt),
      kind: 'text',
      body: s.textDisplay ?? '',
      replyTo: s.parentId ?? null,
    },
  };
}

export function createTransport({ number, kind, store, poll }) {
  const state = stateOf(store, number);

  const net = {
    async self() {
      const me = (await read(number, '/channels', { part: 'snippet', mine: true })).items?.[0];
      if (!me) throw new SendError('token', 'This Google account has no YouTube channel.');
      if (state.get('since') === null) state.set('since', Date.now());
      return { externalId: me.id, name: me.snippet.title.slice(0, 200) };
    },
    async pull(emit) {
      const mine = state.get('me');
      const since = Number(state.get('since'));
      // The newest 50 threads of the channel: a new answer under an older one is not seen.
      const d = await read(number, '/commentThreads', { part: 'snippet,replies', allThreadsRelatedToChannelId: mine, order: 'time', maxResults: 50, textFormat: 'plainText' });
      const known = JSON.parse(state.get('counts') || '{}');
      const counts = {};
      const found = [];
      for (const thread of d.items ?? []) {
        const top = thread.snippet.topLevelComment;
        const total = thread.snippet.totalReplyCount ?? 0;
        counts[top.id] = total;
        let replies = thread.replies?.comments ?? [];
        // The list brings a few replies; the rest cost a call, made only when their number changed.
        if (total > replies.length && known[top.id] !== total) {
          replies = (await read(number, '/comments', { part: 'snippet', parentId: top.id, maxResults: 100, textFormat: 'plainText' })).items ?? [];
        }
        for (const c of [top, ...replies]) if (Date.parse(c.snippet.publishedAt) > since) found.push({ c, top });
      }
      found.sort((a, b) => Date.parse(a.c.snippet.publishedAt) - Date.parse(b.c.snippet.publishedAt));
      for (const { c, top } of found) {
        await emit(toRecord(c, top, mine));
        state.set('since', Date.parse(c.snippet.publishedAt));
      }
      state.set('counts', JSON.stringify(counts));
      return found.length > 0;
    },
    async send(chat, m) {
      if (m.media) throw new SendError('rejected', 'A YouTube reply is text only.');
      if (m.body.length > TEXT_MAX) throw new SendError('too-big', `A YouTube comment has at most ${TEXT_MAX} characters.`);
      // YouTube has one level of replies: every reply goes under the first comment.
      const res = await authorized(number, refresh, async (access) => {
        try {
          return await request(`${API}/comments?part=snippet`, { method: 'POST', headers: { authorization: `Bearer ${access}` }, json: { snippet: { parentId: chat.thread, textOriginal: m.body } } });
        } catch (e) {
          throw netFailure(e);
        }
      });
      return { externalId: answer(res).id };
    },
    async media() {
      throw new SendError('rejected', 'no media here');
    },
  };
  // 100 to 300 units a day of the 10,000.
  return polledTransport({ number, kind, poll, net, activeMs: 5 * 60_000, idleMs: 15 * 60_000 });
}

export function begin({ clientId, clientSecret }) {
  if (!clientId || !clientSecret) throw new SendError('rejected', 'Give the client ID and client secret.');
  return authorize(AUTH, { client_id: clientId, scope: SCOPE, access_type: 'offline', prompt: 'consent' });
}

export async function finish({ clientId, clientSecret }, code, verifier) {
  const d = await token(TOKEN_URL, { client_id: clientId, client_secret: clientSecret, grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT });
  if (!d.refresh_token) throw new SendError('token', 'Google gave no lasting sign-in. Sign in again.');
  const me = answer(await get(d.access_token, '/channels', { part: 'snippet', mine: true })).items?.[0];
  if (!me) throw new SendError('token', 'This Google account has no YouTube channel.');
  const keys = { clientId, clientSecret, access: d.access_token, refresh: d.refresh_token, until: Date.now() + Number(d.expires_in) * 1000 };
  return { externalId: me.id, name: me.snippet.title.slice(0, 200), keys, settings: { me: me.id } };
}
