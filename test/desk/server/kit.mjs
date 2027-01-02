// A Desk server for the tests of test/desk/server/: a real store and sign-in file in a temporary folder, the fake
// transport for every number, stand-ins for the dashboard's local routes and for the parts the other modules
// plug in (the API way's checks, Meta's callback, the rules, Tia's draft). Listens on 127.0.0.1 on a port the system
// gives (the range 8472-8479 is not needed) and on a local socket in the test's folder (a named pipe on Windows).
// The calling test sets HOME and Hoprig's folders before it imports this file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fakeTransport } from '../fakes/transport.mjs';
import { callDesk, makeLocalKey } from '../../../src/desk/localapi.mjs';
import { startDesk } from '../../../src/desk/server.mjs';
import { openSignin } from '../../../src/desk/signin.mjs';
import { openStore } from '../../../src/desk/store.mjs';

export const ADDRESS = 'https://shop-desk.example.test';
export const TEAM = [{ id: 'p_ravi', name: 'Ravi Test', linked: true }, { id: 'p_sita', name: 'Sita Test', linked: false }];
// Values in the shape of a secret, written as joined strings (the public repository holds none).
export const API_TOKEN = ['EAAtest', 'TOKENVALUE', '0123456789'].join('');
export const APP_SECRET = ['appsecret', 'TESTVALUE', 'abcdef'].join('');
export const VERIFY_TOKEN = ['verify', 'test', 'value'].join('-');

/** A clock the test moves: c() is the time, c.t += ms moves it. */
export const clock = (t = Date.UTC(2026, 11, 21, 9)) => {
  const c = () => c.t;
  c.t = t;
  return c;
};

let made = 0;
/** → { running, desk, store, signin, key, fakes, calls, logs, call, owner(), member(id), settle(), close() } */
export async function kit(tmp, { now = clock(), address = { url: ADDRESS, kind: 'custom' }, team = TEAM, features = [] } = {}) {
  made += 1;
  const dir = path.join(tmp, `k${made}`);
  fs.mkdirSync(dir, { recursive: true });
  const web = path.join(dir, 'web');
  fs.mkdirSync(web);
  for (const [f, t] of [['index.html', '<!doctype html><title>Desk</title>'], ['desk.js', '// desk'], ['desk.css', '/* desk */']]) fs.writeFileSync(path.join(web, f), t);
  const store = openStore(path.join(dir, 'desk.sqlite'));
  const signin = openSignin(path.join(dir, 'signin.sqlite'), { now });
  const key = makeLocalKey(path.join(dir, 'local.key'));
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\hoprig-desk-test-${crypto.randomBytes(6).toString('hex')}` : path.join(dir, 'd.sock');
  const fakes = new Map();
  const calls = [];
  const logs = [];
  const parts = {
    makeTransport: ({ number, kind }) => {
      const t = fakeTransport({ number, kind, linked: kind === 'api', clock: now });
      fakes.set(number, t);
      return t;
    },
    dashboard: async (route, body) => {
      calls.push({ route, body });
      if (route === 'GET /api/desk/address') {
        if (address.down) throw new Error('the dashboard did not answer'); // a test sets it: the dashboard restarts
        return { ...address }; // a copy, as over the wire: a later change is not seen until asked again
      }
      if (route === 'GET /api/desk/people') return { people: team };
      if (route === 'POST /api/desk/tell') return { state: 'unlinked' };
      if (route === 'POST /api/desk/task') return { id: 'w_task1' };
      throw new Error(`no stand-in for ${route}`);
    },
    api: {
      connect: async ({ label, desk }) => {
        const id = desk.store.addNumber({ kind: 'api', label, at: now() });
        await desk.attach(id, 'api');
        return { number: id, verifyToken: VERIFY_TOKEN };
      },
      renew: async ({ number, desk }) => {
        calls.push({ route: 'api.renew', number });
        await desk.detach(number);
        await desk.attach(number, 'api');
        return { number };
      },
      hookInfo: () => ({ verifyToken: VERIFY_TOKEN, proven: null }),
      tokenEnds: () => null,
    },
    hook: {
      handshake: ({ query, res }) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(String(query['hub.challenge'] || ''));
      },
      receive: ({ req, res }) => {
        req.resume();
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
      },
    },
    rules: Object.fromEntries(['list', 'add', 'edit', 'approve', 'switch', 'mode', 'remove', 'accept', 'dismiss'].map((n) => [n, (ctx) => {
      calls.push({ route: `rules.${n}`, by: ctx.viewer.id });
      if (n === 'list') return { rules: [], proposals: [] };
      if (['remove', 'dismiss'].includes(n)) return { ok: true };
      return { rule: { id: 'r_test0001', name: 'x', state: 'draft', on: false, version: 1, when: { kind: 'words', words: [] }, toWhom: 'new', numbers: [], text: null, file: null, assign: null, stage: null, mode: 'ask', picksUnchanged: 0, proposed: false, approvedAt: null, textHash: null } };
    }])),
    draft: () => ({ card: null, resting: false }),
    computer: () => 'test-computer',
  };
  const running = await startDesk({ store, signin, key, port: 0, socket, parts, web, now, log: (l) => logs.push(l), outboxTick: 0, features });
  const { desk } = running;

  /** One request to the public listener. → { status, headers, text, json } */
  const call = (method, p, { cookie = null, body, raw = null, headers = {} } = {}) => new Promise((resolve, reject) => {
    const data = raw !== null ? Buffer.from(raw) : body === undefined ? null : Buffer.from(JSON.stringify(body));
    const h = { host: 'shop-desk.example.test', ...(cookie ? { cookie } : {}), ...(data && raw === null ? { 'content-type': 'application/json' } : {}), ...(data ? { 'content-length': data.length } : {}), ...headers };
    const req = http.request({ host: '127.0.0.1', port: running.port, method, path: p, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(data ?? undefined);
  });
  const cookieFrom = (r) => {
    const c = [].concat(r.headers['set-cookie'] || [])[0] || '';
    return c.split(';')[0];
  };
  const owner = async () => {
    const { ticket } = await callDesk('POST /local/ticket', {}, { key, socket });
    const r = await call('POST', '/api/signin', { body: { token: ticket, label: 'Owner phone' } });
    if (r.status !== 200) throw new Error(`owner sign-in: ${r.status}`);
    return cookieFrom(r);
  };
  /** A person of the team added to Desk by the owner and signed in by his one-use link. → { cookie, link } */
  const member = async (id, ownerCookie) => {
    const add = await call('POST', `/api/people/${id}/add`, { cookie: ownerCookie, body: {} });
    if (add.status !== 200) throw new Error(`add: ${add.status}`);
    const l = await call('POST', `/api/people/${id}/link`, { cookie: ownerCookie, body: {} });
    const token = l.json.link.split('#signin=')[1];
    const r = await call('POST', '/api/signin', { body: { token } });
    if (r.status !== 200) throw new Error(`member sign-in: ${r.status}`);
    return { cookie: cookieFrom(r), token };
  };
  const settle = async () => {
    for (let i = 0; i < 3; i += 1) await desk.outbox.kick();
  };
  return {
    running, desk, store, signin, key, socket, fakes, calls, logs, call, owner, member, settle, now, dir,
    async close() {
      await running.close();
      store.close();
      signin.close();
    },
  };
}

/** A value of a shape that passes its checker, the smallest one (optional fields left out). */
export function sample(shape, records) {
  if (typeof shape === 'string') {
    if (shape.endsWith('?')) return undefined;
    const [w, a] = shape.split(/:(.*)/s);
    switch (w) {
      case 'string': case 'text': case 'ext': return 'x';
      case 'id': return 'x_none0000';
      case 'phone': return '919990099999';
      case 'int': case 'ms': return 0;
      case 'bool': return false;
      case 'enum': return a.split('|')[0];
      case 'any': return null;
      default: return sample(records[w], records);
    }
  }
  if (Array.isArray(shape)) return [];
  const o = {};
  for (const [k, s] of Object.entries(shape)) {
    const v = sample(s, records);
    if (v !== undefined) o[k] = v;
  }
  return o;
}
