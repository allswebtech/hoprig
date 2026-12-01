// A new sign-in of a provider picked by hand, on the stand-in Claude Code (fixtures/fake-claude.mjs) and the dashboard's
// own chat feature, Auto mode off: the rows of signin-handpicked.test.mjs that need the real chat machinery. Each start
// takes the token in the provider's file at that moment, as a real start does. Labels: Max.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const box = sandbox('signinlive');
test.after(() => box.cleanup());
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { readProfile, writeProfile } = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const R = await import('../../src/routerstate.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const tail = (n) => ['sk', 'ant', 'oat01', n.repeat(20)].join('-'); // a made-up sign-in token, built so that no source line looks like a key
const signIn = (n) => writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: tail(n) } });
const LINE = 'Max was signed in again: this chat starts again with the new sign-in.';
const PROMPT = 'Continue from where you stopped.';

const until = async (what, fn, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 30));
  }
  throw new Error(`timed out waiting for ${what}`);
};

// as: the account a chat on the Auto provider runs as (the router's address names it; run.mjs reads it into c.autoAs).
function dashboard(t, name, { as = null } = {}) {
  const proj = path.join(box.root, 'proj', name);
  fs.mkdirSync(proj, { recursive: true });
  saveConfig({ server: { roots: [path.dirname(proj)] } });
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  let tick = null;
  const ctx = { HttpError, config: () => loadConfig(), readJson: async (req) => req.body || {}, backend: { list: async () => [] }, caller: () => 'page', onTick: (fn) => { tick = fn; return () => { tick = null; }; } };
  const starts = []; // the tag of the token each start took
  const resolveEnv = async () => {
    const token = readProfile('sub').env.CLAUDE_CODE_OAUTH_TOKEN;
    starts.push(R.tokenTag(token));
    return { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token, ...(as ? { ANTHROPIC_BASE_URL: `http://127.0.0.1:9/as/${as}` } : {}) };
  };
  const f = chatFeature(ctx, { file: path.join(box.root, `${name}.json`), command: { command: process.execPath, args: [FAKE] }, idleMs: 60_000, resolveEnv });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await f.close();
  };
  t.after(close);
  f.start();
  const route = (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, r[1].exec(url), new URLSearchParams(), null);
  };
  const events = async (id) => (await route('GET', `/api/chats/${id}`)).events;
  const notices = async (id) => (await events(id)).filter((e) => e.kind === 'notice').map((e) => e.text);
  const send = (id, text) => route('POST', `/api/chats/${id}/send`, { body: { text } });
  return { f, starts, route, events, notices, send, close, tick: () => tick && tick([]), proj };
}

const ends = async (d, id) => (await d.events(id)).filter((e) => e.kind === 'turn-end').length;
const prompts = async (d, id) => (await d.events(id)).filter((e) => e.kind === 'user' && String(e.text).startsWith(PROMPT));
const ticks = async (d, n = 3) => {
  for (let i = 0; i < n; i++) {
    await d.tick();
    await new Promise((r) => setTimeout(r, 100));
  }
};

const skip = process.platform === 'win32' && 'POSIX stand-in';

test('live K1-S3 with a message: a shell runs, Max signed in again, the message comes first: one restart, the shell named in it', { skip, timeout: 90_000 }, async (t) => {
  signIn('a');
  A.setAutoSwitch({ enabled: false, order: ['sub'] });
  R.clearRefused('sub');
  A.clearLimited('sub');
  const d = dashboard(t, 's3');
  const c = await d.f.open({ dir: d.proj, profile: 'sub', text: 'bgsleep' });
  await until('the first turn', async () => (await d.events(c.id)).some((e) => e.kind === 'turn-end'));
  signIn('b');
  await d.send(c.id, 'hello');
  const msg = await until('the message', async () => (await d.events(c.id)).find((e) => e.kind === 'user' && /^hello/.test(e.text || '')));
  assert.match(msg.text, /^hello\n\nEnded by the new start: shell [A-Za-z0-9_-]+ \(run it again if it is still needed\)\.$/);
  await until('the second turn', async () => (await d.events(c.id)).filter((e) => e.kind === 'turn-end').length >= 2);
  assert.deepEqual(d.starts, [R.tokenTag(tail('a')), R.tokenTag(tail('b'))], 'one restart, with the new sign-in');
  const said = await d.notices(c.id);
  assert.ok(said.includes(LINE), said.join(' | '));
  assert.ok(said.some((x) => /^The new start ended 1 shell/.test(x)), said.join(' | '));
  assert.ok(!(await d.events(c.id)).some((e) => e.kind === 'user' && e.text === PROMPT), 'no continue prompt besides the message');
  for (let i = 0; i < 3; i++) await d.tick();
  assert.equal(d.starts.length, 2, 'no second restart');
});

test('live K1-S4 a 401 end: the message went into the old process during a turn; at its end the chat starts again and carries on', { skip, timeout: 90_000 }, async (t) => {
  signIn('c');
  A.setAutoSwitch({ enabled: false, order: ['sub'] });
  R.clearRefused('sub');
  A.clearLimited('sub');
  const d = dashboard(t, 's4');
  const c = await d.f.open({ dir: d.proj, profile: 'sub', text: 'slow 1500' });
  await until('the turn runs', async () => (await d.events(c.id)).some((e) => e.kind === 'user'));
  signIn('d');
  await d.send(c.id, 'revoked'); // a turn runs: queued in the process that holds the old sign-in, which refuses it
  await until('the continue prompt', async () => (await d.events(c.id)).some((e) => e.kind === 'user' && e.text === PROMPT));
  await until('its turn', async () => (await d.events(c.id)).filter((e) => e.kind === 'turn-end').length >= 3);
  assert.deepEqual(d.starts, [R.tokenTag(tail('c')), R.tokenTag(tail('d'))]);
  assert.ok((await d.notices(c.id)).includes(LINE));
  assert.equal(R.refusedOf('sub'), null, 'the provider is not refused');
  for (let i = 0; i < 3; i++) await d.tick();
  assert.equal(d.starts.length, 2, 'no second restart');
});

test('live K1-S5 and N2: refused with the same token, the new sign-in written later: the look carries on by itself', { skip, timeout: 90_000 }, async (t) => {
  signIn('e');
  A.setAutoSwitch({ enabled: false, order: ['sub'] });
  R.clearRefused('sub');
  A.clearLimited('sub');
  const d = dashboard(t, 's5');
  const c = await d.f.open({ dir: d.proj, profile: 'sub', text: 'revoked' });
  await until('the refused turn', async () => (await d.events(c.id)).some((e) => e.kind === 'turn-end'));
  assert.ok(R.refusedOf('sub'), 'truly signed out: noted');
  await d.tick();
  assert.equal(d.starts.length, 1, 'nothing new: nothing starts');
  signIn('f');
  await d.tick();
  await until('the continue prompt', async () => (await d.events(c.id)).some((e) => e.kind === 'user' && e.text === PROMPT));
  await until('its turn', async () => (await d.events(c.id)).filter((e) => e.kind === 'turn-end').length >= 2);
  assert.deepEqual(d.starts, [R.tokenTag(tail('e')), R.tokenTag(tail('f'))]);
  assert.ok((await d.notices(c.id)).includes(LINE));
  for (let i = 0; i < 3; i++) await d.tick();
  assert.equal(d.starts.length, 2, 'no second restart');
});

test('live N1: restarted, and the new sign-in is refused too: no second restart', { skip, timeout: 90_000 }, async (t) => {
  signIn('g');
  A.setAutoSwitch({ enabled: false, order: ['sub'] });
  R.clearRefused('sub');
  A.clearLimited('sub');
  const d = dashboard(t, 'n1');
  const c = await d.f.open({ dir: d.proj, profile: 'sub', text: 'hello' });
  await until('the first turn', async () => (await d.events(c.id)).some((e) => e.kind === 'turn-end'));
  signIn('h');
  await d.send(c.id, 'revoked'); // idle: the old process ends first, the new one refuses as well
  await until('the refused turn', async () => (await d.events(c.id)).filter((e) => e.kind === 'turn-end').length >= 2);
  for (let i = 0; i < 3; i++) await d.tick();
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(d.starts, [R.tokenTag(tail('g')), R.tokenTag(tail('h'))], 'one restart only');
  assert.ok(R.refusedOf('sub'), 'the plain mark of a refused sign-in');
  assert.ok(!(await d.events(c.id)).some((e) => e.kind === 'user' && e.text === PROMPT), 'nothing carried on');
});

test('live G2: a chat on the Auto provider, Auto mode switched off, its account signed in again: the message starts a new process', { skip, timeout: 90_000 }, async (t) => {
  signIn('i');
  A.setAutoSwitch({ enabled: true, order: ['sub'] });
  R.clearRefused('sub');
  A.clearLimited('sub');
  const d = dashboard(t, 'g2', { as: 'sub' });
  const c = await d.f.open({ dir: d.proj, profile: 'auto', text: 'hello' });
  await until('the first turn', async () => (await ends(d, c.id)) >= 1);
  A.setAutoSwitch({ enabled: false }); // Auto mode off: the chat stays on the Auto provider
  signIn('j');
  const v = await d.route('GET', `/api/chats/${c.id}`);
  assert.deepEqual([v.profile.name, v.autoAs, A.getAutoSwitch().enabled, R.fileTag('sub')], ['auto', 'Max', false, R.tokenTag(tail('j'))], 'on Auto, runs as Max, Auto mode off, another token in the file');
  await d.send(c.id, 'revoked'); // what the process with the old sign-in answers once its token is revoked
  await until('the second turn', async () => (await ends(d, c.id)) >= 2);
  await ticks(d);
  assert.deepEqual(d.starts, [R.tokenTag(tail('i')), R.tokenTag(tail('j'))], 'the message started a process with the new sign-in');
});

test('live K3-S3 with a message: a chat on the Auto provider, Auto mode on, a shell runs, its account signed in again: one restart before the message', { skip, timeout: 90_000 }, async (t) => {
  signIn('p');
  A.setAutoSwitch({ enabled: true, order: ['sub'] });
  R.clearRefused('sub');
  A.clearLimited('sub');
  const d = dashboard(t, 'k3s3', { as: 'sub' });
  const c = await d.f.open({ dir: d.proj, profile: 'auto', text: 'bgsleep' });
  await until('the first turn', async () => (await ends(d, c.id)) >= 1);
  const v = await d.route('GET', `/api/chats/${c.id}`);
  assert.deepEqual([v.profile.name, v.autoAs], ['auto', 'Max'], 'on Auto, runs as Max');
  signIn('q');
  await d.send(c.id, 'hello'); // before any look
  const msg = await until('the message', async () => (await d.events(c.id)).find((e) => e.kind === 'user' && /^hello/.test(e.text || '')));
  assert.match(msg.text, /^hello\n\nEnded by the new start: shell [A-Za-z0-9_-]+ \(run it again if it is still needed\)\.$/);
  await until('the second turn', async () => (await ends(d, c.id)) >= 2);
  assert.deepEqual(d.starts, [R.tokenTag(tail('p')), R.tokenTag(tail('q'))], 'one restart, with the new sign-in');
  const said = await d.notices(c.id);
  assert.ok(said.includes(LINE), said.join(' | '));
  assert.ok(said.some((x) => /^The new start ended 1 shell/.test(x)), said.join(' | '));
  assert.equal((await d.route('GET', `/api/chats/${c.id}`)).profile.name, 'auto', 'still on the Auto provider');
  assert.equal((await prompts(d, c.id)).length, 0, 'no continue prompt besides the message');
  await ticks(d);
  assert.equal(d.starts.length, 2, 'no second restart');
});

test('live G1: cut by the limit, the dashboard restarts, then the new sign-in: the chat carries on by itself', { skip, timeout: 90_000 }, async (t) => {
  signIn('k');
  A.setAutoSwitch({ enabled: false, order: ['sub'] });
  R.clearRefused('sub');
  A.clearLimited('sub');
  const d1 = dashboard(t, 'g1');
  const c = await d1.f.open({ dir: d1.proj, profile: 'sub', text: 'limit5h' });
  await until('the cut turn', async () => (await ends(d1, c.id)) >= 1);
  assert.equal((await d1.route('GET', `/api/chats/${c.id}`)).lastEnd, 'limit', 'the last turn was cut by the limit');
  await d1.close(); // the dashboard stops…
  const d2 = dashboard(t, 'g1'); // …and starts again on the same chats file
  const v = await d2.route('GET', `/api/chats/${c.id}`);
  assert.deepEqual([v.profile.name, v.running], ['sub', false], 'open again, no process');
  signIn('l');
  A.clearLimited('sub'); // as a sign-in does
  await d2.tick();
  await until('the continue prompt', async () => (await prompts(d2, c.id)).length >= 1);
  await until('its turn', async () => (await ends(d2, c.id)) >= 2);
  assert.deepEqual(d2.starts, [R.tokenTag(tail('l'))]);
  assert.ok((await d2.notices(c.id)).includes(LINE));
  await ticks(d2);
  assert.equal(d2.starts.length, 1, 'no second restart');
  assert.equal((await prompts(d2, c.id)).length, 1, 'one prompt');
});

test('live S2 after an earlier restart: an idle chat ends at the next new sign-in and the names of the first restart are not sent again', { skip, timeout: 90_000 }, async (t) => {
  signIn('m');
  A.setAutoSwitch({ enabled: false, order: ['sub'] });
  R.clearRefused('sub');
  A.clearLimited('sub');
  const d = dashboard(t, 'stale');
  const c = await d.f.open({ dir: d.proj, profile: 'sub', text: 'bgsleep' });
  await until('the first turn', async () => (await ends(d, c.id)) >= 1);
  signIn('n');
  await d.tick(); // S3 at the look: the shell is ended and named, the chat carries on
  await until('the continue prompt', async () => (await prompts(d, c.id)).length >= 1);
  await until('its turn', async () => (await ends(d, c.id)) >= 2);
  await d.send(c.id, 'hello'); // the person goes on: a turn that answers
  await until('his turn', async () => (await ends(d, c.id)) >= 3);
  const v = await d.route('GET', `/api/chats/${c.id}`);
  assert.deepEqual([v.running, v.working, v.turn, v.lastEnd], [true, false, false, 'ok'], 'an idle process whose last turn answered');
  signIn('o'); // a second new sign-in, later
  await d.tick();
  await until('the process ended', async () => (await d.route('GET', `/api/chats/${c.id}`)).running === false || d.starts.length > 2);
  await new Promise((r) => setTimeout(r, 500));
  await ticks(d);
  assert.deepEqual([d.starts.length, (await prompts(d, c.id)).length], [2, 1], 'the idle process ended, nothing was sent by itself');
});
