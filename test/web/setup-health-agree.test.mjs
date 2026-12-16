// C1 of the round of 16 Dec 2026 (walk F33, R-13): one answer per problem. Setup offered pnpm with a Fix that installs
// it after one yes, while Health named the same line "Only you": the doctor's classifier (src/setup/fixes.mjs repairOf)
// gives every kit line with a fix line the class "owner". One rule (src/machines/health.mjs) now decides the class of
// a line Setup's Fix installs, for both tabs: "Needs your yes". Health's Fix sends those lines to Setup's Fix
// (POST /api/pcsetup/fix), only after the one sheet's yes; nothing is sent before it. The demo's own lines are used.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

FakeElement.prototype.showModal = function showModal() {
  this.open = true;
};
FakeElement.prototype.close = function close() {
  this.open = false;
  if (this.listeners.close) this.listeners.close({ target: this });
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const make = document.createElement.bind(document);
document.createElement = (tag) => {
  const e = make(tag);
  const has = (c) => e.className.split(' ').includes(c);
  const add = (c) => { if (!has(c)) e.className = `${e.className} ${c}`.trim(); };
  const remove = (c) => { e.className = e.className.split(' ').filter((x) => x && x !== c).join(' '); };
  e.classList = { add, remove, contains: has, toggle: (c, force) => { const on = force === undefined ? !has(c) : !!force; (on ? add : remove)(c); return on; } };
  return e;
};
globalThis.location = { hash: '#/computer/health', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', replace() {} };

const { DEMO_CHECKS, DEMO_HEALTH } = await import('../../src/demo/index.mjs');
const { localHealth } = await import('../../src/machines/health.mjs');
const { pcsetupFeature } = await import('../../src/pcsetup/feature.mjs');

// Setup's answer as its route gives it, with the demo's lines and a stand-in for the install (nothing is installed).
const installs = [];
const sctx = { readJson: async (req) => req.body || {}, backend: { list: async () => [] }, deck: { launcher: () => ['node', 'hoprig'], terminal: async () => {} } };
const sys = { platform: 'linux', pm: 'apt', root: false, user: 'dev', arch: 'x64', tmp: '/tmp', home: '/nowhere', env: { PATH: '/usr/bin' }, release: { PRETTY_NAME: 'Linux' }, // seal: made-up facts, no program starts
  has: () => false, exists: () => false, list: () => [], which: () => null, run: async () => ({ ok: false, stdout: '', stderr: '' }) };
const setupRoutes = pcsetupFeature(sctx, { computer: () => 'test-pc', sys, status: async () => DEMO_CHECKS, projectsDir: () => '/nowhere', sudoNeedsPassword: async () => false,
  runPcSetup: async (o) => {
    installs.push(o.kits);
    return { ok: true, missing: [], changed: false };
  } }).routes;
const route = async (method, p, body) => {
  const u = new URL(p, 'http://x');
  for (const [m, re, fn] of setupRoutes) if (m === method && re.exec(u.pathname)) return fn(Object.assign(Readable.from([]), { body, headers: {} }), null, u.searchParams);
  throw new Error(`no route ${method} ${p}`);
};
const SETUP = await route('GET', '/api/pcsetup/status');
const HEALTH = { ...(await localHealth({ parts: { checks: async () => DEMO_HEALTH, plans: async () => ({}), snapshot: async () => ({ load: [0.1, 0.1, 0.1], cpus: 4, mem: { total: 8e9, available: 4e9 }, disks: [] }), versions: async () => ({ hoprig: '0.4.36', claude: '2.1.348', opencode: null }), listens: () => ({ host: '127.0.0.1', port: 7433 }) } })), computer: 'test-pc' };

const healthClass = (id) => ['self', 'ask', 'owner'].find((k) => HEALTH.plan[k].includes(id)) || null;

let healthAnswer = HEALTH;
const calls = [];
globalThis.fetch = async (u, o = {}) => {
  const p = String(u).split('?')[0];
  const body = o.body ? JSON.parse(o.body) : undefined;
  calls.push({ method: o.method || 'GET', p, body });
  let a = { __status: 404, error: 'not here' };
  if (p === '/api/health') a = healthAnswer;
  else if (p === '/api/pcsetup/status') a = SETUP;
  else if (p === '/api/gatewayhost') a = { computer: 'test-pc', gateways: [], signedIn: [], linger: 'on' };
  else if (p === '/api/updates') a = { mode: 'auto', items: [], running: false };
  else if (p === '/api/pcsetup/fix') a = await route('POST', p, body);
  else if (p === '/api/pcsetup/job') a = { running: false, result: { ok: true }, lines: ['installed (stand-in)'] };
  else if (p === '/api/doctor/fix') a = { results: body.ids.map((id) => ({ id, label: id, ok: true, said: 'done' })) };
  const { __status, ...rest } = a;
  return { ok: !__status, status: __status || 200, json: async () => rest };
};

const { healthSection } = await import('../../web/health.js');
const { setupSection } = await import('../../web/pcsetup.js');
const all = (n) => (n instanceof FakeElement ? [n, ...n.children.flatMap(all)] : []);
const text = (n) => texts(n).join(' ').replace(/\s+/g, ' ');
const cls = (n, c) => String(n.className || '').split(' ').includes(c);
const settle = async (until, n = 600) => {
  for (let i = 0; i < n && !until(); i++) await new Promise((r) => setTimeout(r, 10));
};
const press = (el) => el.listeners.click({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} });
const dialog = () => document.body.children.filter((c) => c.tag === 'dialog' && c.open).pop() || null;
const buttonIn = (root, label) => all(root).find((e) => e.tag === 'button' && text(e).trim() === label) || null;
const rowOf = (root, label) => all(root).find((e) => cls(e, 'row') && all(e).some((x) => cls(x, 'row-title') && text(x).trim().startsWith(label))) || null;

test('C1: every demo line that is not fine has the same class on Setup and Health; pnpm needs your yes on both', () => {
  const bad = SETUP.checks.filter((c) => c.status === 'fail' || c.status === 'warn');
  assert.ok(bad.length >= 2, 'the demo has lines to fix');
  for (const c of bad) assert.equal(c.fixClass || null, healthClass(c.id), `${c.label}: Setup says ${c.fixClass}, Health ${healthClass(c.id)}`);
  assert.equal(SETUP.checks.find((c) => c.id === 'node.pnpm').fixClass, 'ask');
  assert.equal(healthClass('node.pnpm'), 'ask', 'Setup installs it after one yes: Health names it so too');
  assert.ok(!HEALTH.plan.owner.includes('node.pnpm'));
  assert.equal(SETUP.checks.find((c) => c.id === 'basics.git').fixClass, undefined, 'a fine line has no class');
});

test('C1: the pages say the same word for pnpm: Setup and Health both "Needs your yes"', async () => {
  const setup = setupSection();
  await settle(() => /things to fix/.test(text(setup)));
  assert.match(text(rowOf(setup, 'pnpm')), /Needs your yes/, 'Setup');
  healthAnswer = HEALTH;
  const health = healthSection({ label: () => 'test-pc' });
  await settle(() => /need your yes/.test(text(health)));
  assert.equal(text(rowOf(health, 'pnpm')).trim(), 'pnpm Needs your yes', 'Health');
  assert.match(text(rowOf(setup, 'uv')), /Needs your yes/, 'the old uv too, on Setup');
  assert.equal(text(rowOf(health, 'uv')).trim(), 'uv Needs your yes', 'and on Health');
  assert.doesNotMatch(text(health), /Only you/);
});

test('C1: Fix asks first; Not now sends nothing; the yes sends each line to Setup\'s Fix, which installs its kit', async () => {
  healthAnswer = HEALTH;
  calls.length = 0;
  installs.length = 0;
  const el = healthSection({ label: () => 'test-pc' });
  await settle(() => !!buttonIn(el, 'Fix') && !cls(buttonIn(el, 'Fix'), 'hidden'));
  const sends = () => calls.filter((c) => c.method === 'POST' && (c.p === '/api/pcsetup/fix' || c.p === '/api/doctor/fix'));
  press(buttonIn(el, 'Fix'));
  await settle(() => !!dialog() && /Fix these 2/.test(text(dialog())));
  assert.match(text(dialog()), /These need your yes\. Nothing else is changed\./);
  assert.match(text(dialog()), /pnpm/);
  assert.match(text(dialog()), /It runs on test-pc/, 'what it runs is said before the yes');
  assert.equal(sends().length, 0, 'nothing is sent before the yes');
  press(buttonIn(dialog(), 'Not now'));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sends().length, 0, 'Not now: nothing is sent');
  assert.deepEqual(installs, []);
  press(buttonIn(el, 'Fix'));
  await settle(() => !!dialog() && /Fix these 2/.test(text(dialog())));
  press(buttonIn(dialog(), 'Fix these 2'));
  await settle(() => installs.length === 2 && /The fix ended on test-pc/.test(text(el)), 1200);
  assert.deepEqual(sends().map((c) => [c.p, c.body]), [
    ['/api/pcsetup/fix', { id: 'node.pnpm', confirm: 'test-pc' }],
    ['/api/pcsetup/fix', { id: 'python.uv', confirm: 'test-pc' }],
  ], 'each line to Setup\'s Fix, one after the other; none to the doctor, which has no fix for them');
  assert.deepEqual(installs, [['node'], ['python']], 'Setup\'s Fix installs the kit of each line');
  assert.match(text(el), /The fix ended on test-pc\. installed \(stand-in\)/);
});
