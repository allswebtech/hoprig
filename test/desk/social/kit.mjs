// A made-up internet for the social networks: globalThis.fetch answers from a list of routes and records every call,
// so nothing leaves the computer. And a real store with one account of a channel, its transport and a hand-run poll.
import fs from 'node:fs';
import path from 'node:path';
import { writeKeys, stateOf } from '../../../src/desk/social/account.mjs';
import { openStore, SYSTEM } from '../../../src/desk/store.mjs';

export function internet() {
  const calls = [];
  const routes = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    let body = init.body ?? null;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = Object.fromEntries(new URLSearchParams(body));
      }
    }
    const call = { url: u, method: init.method, headers: init.headers ?? {}, body, signal: init.signal, query: Object.fromEntries(u.searchParams) };
    calls.push(call);
    const r = [...routes].reverse().find((x) => x.method === call.method && (typeof x.at === 'string' ? `${u.host}${u.pathname}` === x.at : x.at.test(`${u.host}${u.pathname}`)));
    if (!r) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    const out = await (typeof r.answer === 'function' ? r.answer(call) : r.answer);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return {
    calls,
    on(method, at, answer) {
      routes.push({ method, at, answer });
    },
    of: (part) => calls.filter((c) => c.url.href.includes(part)),
    restore() {
      globalThis.fetch = real;
    },
  };
}
export const status = (code, data = {}, headers = {}) => new Response(JSON.stringify(data), { status: code, headers });
/** A request that left and got no answer. */
export const lost = () => {
  throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
};

let made = 0;
/** → { store, number, state, events, stored(), start(createTransport), pull(), stopped, close() } */
export function account(tmp, kind, { keys = null, settings = {} } = {}) {
  made += 1;
  const dir = path.join(tmp, `a${made}`);
  fs.mkdirSync(dir, { recursive: true });
  const store = openStore(path.join(dir, 'desk.sqlite'));
  const number = store.addNumber({ kind, label: `${kind} test` });
  if (keys) writeKeys(number, keys);
  const state = stateOf(store, number);
  for (const [k, v] of Object.entries(settings)) state.set(k, v);
  const events = [];
  let job = null;
  const poll = {
    every: (run) => (job = run),
    kick() {},
    stop: () => (job = null),
  };
  const a = {
    store, number, state, events,
    async start(createTransport) {
      const t = createTransport({ number, kind, store, poll });
      await t.start(async (ev) => {
        events.push(ev);
        store.ingest(ev);
      });
      return t;
    },
    pull: () => job(),
    polling: () => !!job,
    messages: () => events.filter((e) => e.type === 'message'),
    rows: () => store.view(SYSTEM).all('SELECT message.external_id, message.direction, message.body, chat.thread, chat.kind AS chat_kind, chat.url FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id IN (SELECT id FROM seen) ORDER BY message.at'),
    job: (extra = {}) => ({ number, kind, text: 'Hello', media: [], at: null, key: 'k1', resume: null, ref: null, setting: state.get, setSetting: state.set, now: Date.now, ...extra }),
    close: () => store.close(),
  };
  return a;
}
