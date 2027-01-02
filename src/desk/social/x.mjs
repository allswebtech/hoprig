// X, pay per use (docs.x.com/x-api/getting-started/pricing): mentions read and answered, and posts. Every call costs the
// owner money, so nothing runs without a monthly cap he typed: the worst price of a call is set aside before it is made
// and the call is not made when it would pass the cap. Money is counted in thousandths of a dollar.
import fs from 'node:fs';
import { SendError } from '../transport.mjs';
import { lastInbound, stateOf } from './account.mjs';
import { polledTransport } from './base.mjs';
import { netFailure, refusal, request } from './http.mjs';
import { authorize, authorized, REDIRECT, token } from './oauth.mjs';

const API = 'https://api.x.com/2';
const AUTH = 'https://x.com/i/oauth2/authorize';
export const SCOPES = 'tweet.read tweet.write users.read offline.access media.write';
export const TEXT_MAX = 280;
/** The prices of 2 Jan 2027, in thousandths of a dollar. */
export const PRICE = Object.freeze({ post: 15, linkPost: 200, readPost: 5, readUser: 10, media: 5 });
const PAGE = 10;
const PAGES = 5;

const client = (k) => (k.clientSecret ? { basic: `${encodeURIComponent(k.clientId)}:${encodeURIComponent(k.clientSecret)}` } : {});
const refresh = (k) => token(`${API}/oauth2/token`, { grant_type: 'refresh_token', refresh_token: k.refresh, client_id: k.clientId }, client(k));

const monthKey = (now) => `spend:${new Date(now).toISOString().slice(0, 7)}`;
/**
 * The month's money. `setting`/`setSetting`: the account's. take(mills) sets it aside or throws; back(mills) returns
 * what was not charged.
 */
export function ledger(setting, setSetting, now = Date.now) {
  const spent = () => Number(setting(monthKey(now())) || 0);
  const cap = () => Number(setting('capCents') || 0) * 10;
  return {
    spent,
    cap,
    take(mills) {
      if (spent() + mills > cap()) throw new SendError('rejected', cap() ? 'This month\'s money cap for X is reached.' : 'X is off: set a monthly money cap first.');
      setSetting(monthKey(now()), spent() + mills);
    },
    back(mills) {
      setSetting(monthKey(now()), Math.max(0, spent() - mills));
    },
  };
}

// X charges more for a post with a link, and makes links of bare domains too.
export const hasLink = (text) => /https?:\/\/|\b[a-z0-9-]+\.(com|in|org|net|io|ai|dev|app|co|me|info|xyz|ly|gg|tv)\b/i.test(text);
/** X's count: a link is 23, a wide character (CJK, emoji) is 2. */
export const weight = (text) => [...text.replace(/https?:\/\/\S+/g, 'x'.repeat(23))].reduce((n, c) => n + (c.codePointAt(0) > 0x10ff ? 2 : 1), 0);

async function call(number, path, { query, json, publishing = false } = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const post = json !== undefined;
  return authorized(number, refresh, async (access) => {
    try {
      return await request(url.href, { method: post ? 'POST' : 'GET', json, headers: { authorization: `Bearer ${access}` }, timeoutMs: path === '/media/upload' ? 120_000 : undefined });
    } catch (e) {
      throw netFailure(e, { safe: !post, publishing });
    }
  });
}
const fail = (res) => refusal(res, 'X', res.data?.detail ?? res.data?.title);

/** One write, paid for first; one that X refused is not charged. */
async function write(number, money, price, path, json, publishing) {
  money.take(price);
  let res;
  try {
    res = await call(number, path, { json, publishing });
  } catch (e) {
    // "No answer" may still have been done and charged.
    if (e instanceof SendError && e.code === 'pace') money.back(price);
    throw e;
  }
  if (res.status !== 200 && res.status !== 201) {
    if (res.status < 500) money.back(price);
    throw fail(res);
  }
  return res.data.data;
}

const tweet = (number, money, text, { replyTo, mediaIds, publishing } = {}) => {
  if (weight(text) > TEXT_MAX) throw new SendError('too-big', `An X post has at most ${TEXT_MAX} characters.`);
  return write(number, money, hasLink(text) ? PRICE.linkPost : PRICE.post, '/tweets', {
    text,
    ...(replyTo ? { reply: { in_reply_to_tweet_id: replyTo } } : {}),
    ...(mediaIds?.length ? { media: { media_ids: mediaIds } } : {}),
  }, publishing);
};

/** One mention → { chat, message }. */
export function toRecord(t, user) {
  const from = { externalId: t.author_id, name: (user ? `@${user.username}` : t.author_id).slice(0, 200) };
  const thread = t.conversation_id ?? t.id;
  return {
    chat: { thread, kind: 'public', peer: from, title: `${from.name}: ${t.text}`.replace(/\s+/g, ' ').slice(0, 120), postRef: thread, url: `https://x.com/i/status/${encodeURIComponent(thread)}` },
    message: { externalId: t.id, direction: 'in', from, at: Date.parse(t.created_at), kind: 'text', body: t.text, replyTo: t.referenced_tweets?.find((r) => r.type === 'replied_to')?.id ?? null },
  };
}

export function createTransport({ number, kind, store, poll }) {
  const state = stateOf(store, number);
  const money = ledger(state.get, state.set);

  const net = {
    async self() {
      // From the sign-in, so a restart costs nothing.
      if (state.get('since') === null && state.get('from') === null) state.set('from', new Date().toISOString().slice(0, 19) + 'Z');
      return { externalId: state.get('me'), name: state.get('name') };
    },
    async pull(emit) {
      const since = state.get('since');
      const found = [];
      const users = new Map();
      // A reading the cap, the page limit or a fault cut short goes on where it stopped: `since` moves only at its end.
      const more = JSON.parse(state.get('more') || 'null');
      let next = more?.next;
      let cut = null;
      let stale = false;
      for (let page = 0; page < PAGES; page += 1) {
        const most = PAGE * (PRICE.readPost + PRICE.readUser);
        // Over the cap the reading stops, quietly: the Social accounts page says it.
        if (money.spent() + most > money.cap()) break;
        money.take(most);
        let res;
        try {
          res = await call(number, `/users/${state.get('me')}/mentions`, {
            query: { max_results: PAGE, since_id: since, start_time: since ? null : state.get('from'), pagination_token: next, 'tweet.fields': 'created_at,conversation_id,referenced_tweets,author_id', expansions: 'author_id', 'user.fields': 'username' },
          });
        } catch (e) {
          money.back(most);
          cut = e;
          break;
        }
        if (res.status !== 200) {
          money.back(most);
          // A page token X no longer takes: the next look starts again from `since`.
          stale = res.status === 400 && !!more;
          cut = fail(res);
          break;
        }
        const posts = res.data.data ?? [];
        const people = res.data.includes?.users ?? [];
        money.back(most - posts.length * PRICE.readPost - people.length * PRICE.readUser);
        for (const u of people) users.set(u.id, u);
        found.push(...posts);
        next = res.data.meta?.next_token;
        if (!next) break;
      }
      // Newest first as they come.
      const top = more?.top ?? found[0]?.id;
      const whole = !more && !next;
      for (const t of found.reverse()) {
        if (t.author_id !== state.get('me')) await emit(toRecord(t, users.get(t.author_id)));
        if (whole) state.set('since', t.id);
      }
      if (!next && top) state.set('since', top);
      if (more || next) state.set('more', JSON.stringify(next && !stale ? { next, top } : null));
      if (cut) throw cut;
      return found.length > 0;
    },
    async send(chat, m) {
      if (m.media) throw new SendError('rejected', 'An X reply from Inbox is text only.');
      const d = await tweet(number, money, m.body, { replyTo: m.replyTo ?? lastInbound(store, number, chat.thread) ?? chat.thread });
      return { externalId: d.id };
    },
    async media() {
      throw new SendError('rejected', 'no media here');
    },
  };
  return polledTransport({ number, kind, poll, net, activeMs: 5 * 60_000, idleMs: 30 * 60_000 });
}

const capOf = (capCents) => {
  if (!Number.isSafeInteger(capCents) || capCents < 1 || capCents > 1_000_000) throw new SendError('rejected', 'Set a monthly money cap: X charges for every call.');
  return capCents;
};

export function begin({ clientId, capCents }) {
  capOf(capCents);
  if (!clientId) throw new SendError('rejected', 'Give the client ID.');
  return authorize(AUTH, { client_id: clientId, scope: SCOPES });
}

export async function finish({ clientId, clientSecret, capCents }, code, verifier) {
  const d = await token(`${API}/oauth2/token`, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT, client_id: clientId }, client({ clientId, clientSecret }));
  let res;
  try {
    res = await request(`${API}/users/me`, { headers: { authorization: `Bearer ${d.access_token}` } });
  } catch (e) {
    throw netFailure(e, { safe: true });
  }
  if (res.status !== 200) throw fail(res);
  const me = res.data.data;
  const keys = { clientId, ...(clientSecret ? { clientSecret } : {}), access: d.access_token, refresh: d.refresh_token, until: Date.now() + Number(d.expires_in) * 1000 };
  return { externalId: me.id, name: `@${me.username}`, keys, settings: { me: me.id, name: `@${me.username}`, capCents: capOf(capCents) } };
}

export default {
  limits: { network: 'twitter', textMax: TEXT_MAX, length: weight, mediaMax: 4, types: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 5 * 1024 * 1024 },
  schedules: false,
  async publish(job) {
    const money = ledger(job.setting, job.setSetting);
    const mediaIds = [];
    for (const m of job.media ?? []) {
      const d = await write(job.number, money, PRICE.media, '/media/upload', { media: fs.readFileSync(m.path).toString('base64'), media_category: 'tweet_image' }, false);
      mediaIds.push(d.id);
    }
    const d = await tweet(job.number, money, job.text, { mediaIds, publishing: true });
    return { externalId: d.id, url: `https://x.com/i/status/${d.id}` };
  },
};
