// Computer → Health's first screen (web/health.js) in the page tests' stand-in DOM: ONE card with the status line, at
// most three problem rows with their class word, at most two buttons (Fix, Update) and three folds; Fix runs the
// by-itself fixes after a sheet that names the computer, then one sheet for the asks-once ones ("Fix these 2" / "Not
// now"); Update's sheet names the computer too. An older computer's answer without `repair` keeps today's rows. The
// answers are made by the real health module (src/machines/health.mjs) from made-up checks.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';
import { doctorPlan, localHealth, pickHealth } from '../../src/machines/health.mjs';

FakeElement.prototype.showModal = function showModal() {
  this.open = true;
};
FakeElement.prototype.close = function close() {
  this.open = false;
  if (this.listeners.close) this.listeners.close({ target: this });
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
// The stand-in DOM's class list adds only; Health shows and hides its buttons by class, so here it works whole.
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

const CHECKS = [
  { id: 'node', group: 'This computer', label: 'Node.js', status: 'ok', detail: '24.13.1' },
  { id: 'service', group: 'Dashboard', label: 'Background service', status: 'ok', detail: 'installed (systemd, starts with your login)' },
  { id: 'service-files', group: 'Dashboard', label: 'Service files', status: 'warn', detail: 'its files differ from this version', fix: 'hoprig service install' },
  { id: 'ownendpoint', group: 'Claude Code and providers', label: 'Claude Code address', status: 'warn', detail: 'ANTHROPIC_BASE_URL is set in its settings', fix: 'Providers' },
  { id: 'gateway-trouteai-copy', group: 'Claude Code and providers', label: 'TRouteAI copy', status: 'warn', detail: 'a global copy runs instead of the own one (1.1.11)', fix: 'hoprig addons install trouteai' },
  { id: 'clock', group: 'This computer', label: 'Clock', status: 'warn', detail: 'not in sync', fix: 'sudo timedatectl set-ntp true' },
  { id: 'reboot', group: 'This computer', label: 'Restart', status: 'warn', detail: 'a restart of the computer is needed', fix: 'Restart the computer when it suits you.' },
];
const parts = (checks) => ({ checks: async () => checks, plans: async () => ({}), snapshot: async () => ({ load: [0.2, 0.2, 0.2], cpus: 4, mem: { total: 8e9, available: 4e9 }, disks: [] }), versions: async () => ({ hoprig: '0.4.28', claude: '2.1.341', opencode: null }), listens: () => ({ host: '127.0.0.1', port: 7433 }) });
const NEW = await localHealth({ parts: parts(CHECKS) });
// An older Hoprig: the same lines as it sent them, with no `repair` and no `plan`.
const OLD = { ...pickHealth({ ...NEW, checks: CHECKS.map(({ ...c }) => c), plan: undefined }), computer: 'test-pc', line: true };
NEW.computer = 'test-pc';

const UPDATES = { mode: 'auto', notify: false, itemModes: {}, running: false, items: [
  { id: 'trouteai', title: 'TRouteAI', installed: '1.1.11', latest: '1.1.12', updateAvailable: true, action: 'update', used: true, auto: true },
  { id: 'hoprig', title: 'Hoprig', installed: '0.4.27', latest: '0.4.28', updateAvailable: true, action: 'update', used: true, auto: true },
  { id: 'claude', title: 'Claude Code', installed: '2.1.341', latest: '2.1.341', updateAvailable: false, action: null, used: true, auto: true },
] };

let answer = NEW;
let gwAnswer = { computer: 'test-pc', gateways: [], signedIn: [], linger: 'on' };
const calls = [];
globalThis.fetch = async (u, o = {}) => {
  const p = String(u).split('?')[0];
  const body = o.body ? JSON.parse(o.body) : undefined;
  calls.push({ method: o.method || 'GET', p, body });
  let a = { __status: 404, error: 'not here' };
  if (p === '/api/health') a = answer;
  else if (p === '/api/gatewayhost') a = gwAnswer;
  else if (p === '/api/updates') a = UPDATES;
  else if (p === '/api/doctor/fix') a = { results: body.ids.map((id) => ({ id, label: id, ok: true, said: 'done' })), restarting: false };
  else if (p === '/api/updates/run') a = { started: true, ids: ['trouteai', 'hoprig'], skipped: [] };
  else if (p === '/api/updates/log') a = { running: false, results: { trouteai: { ok: true, version: '1.1.12', at: Date.now() } }, lines: [] };
  const { __status, ...rest } = a;
  return { ok: !__status, status: __status || 200, json: async () => rest };
};

const { healthSection, healthTop, statusLine, CLASS_WORD } = await import('../../web/health.js');
const all = (n) => (n instanceof FakeElement ? [n, ...n.children.flatMap(all)] : []);
const text = (n) => texts(n).join(' ').replace(/\s+/g, ' ');
const cls = (n, c) => String(n.className || '').split(' ').includes(c);
const settle = async (until, n = 300) => {
  for (let i = 0; i < n && !until(); i++) await new Promise((r) => setTimeout(r, 5));
};
const press = (el) => el.listeners.click({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} });
/** What is on the first screen: everything outside a closed fold. */
const firstScreen = (root) => {
  const out = [];
  const walk = (n) => {
    if (!(n instanceof FakeElement) || cls(n, 'hidden')) return; // a hidden part is not on the screen
    out.push(n);
    if (n.tag === 'details') return; // a fold: only its summary counts, and it is one thing
    n.children.forEach(walk);
  };
  walk(root);
  return out;
};
const visible = (n) => !cls(n, 'hidden');
const dialog = () => document.body.children.filter((c) => c.tag === 'dialog' && c.open).pop() || null;
const buttonIn = (root, label) => all(root).find((e) => e.tag === 'button' && text(e).trim() === label) || null;

test('the plan: one per fix, by class; an older answer has none, and a plan sent by another computer is made again', () => {
  assert.deepEqual(NEW.plan, { self: ['service-files'], ask: ['ownendpoint', 'gateway-trouteai-copy'], owner: ['clock', 'reboot'] });
  assert.equal(OLD.plan, null, 'no repair in its answer: no plan, today\'s rows');
  const lied = pickHealth({ ...NEW, plan: { self: ['node'], ask: [], owner: [] } });
  assert.deepEqual(lied.plan, NEW.plan, 'the hub makes the plan from the checks, never takes the one sent');
  assert.equal(doctorPlan([{ id: 'x', status: 'fail' }]), null);
});

test('the card\'s facts: status words, at most three rows each with its class word, Fix only when the doctor can fix', () => {
  assert.equal(statusLine({}), 'Everything works');
  assert.equal(statusLine({ ask: 1 }), '1 needs your yes');
  assert.equal(statusLine({ ask: 2, owner: 1 }), '2 need your yes · 1 only you can do');
  assert.equal(statusLine({ owner: 3 }), '3 only you can do');
  const t = healthTop(NEW);
  assert.equal(t.status, '2 need your yes · 2 only you can do');
  assert.equal(t.rows.length, 3);
  assert.equal(t.more, 2);
  assert.deepEqual(t.rows.map((r) => r.cls), ['ask', 'ask', 'owner']);
  assert.equal(t.fix, true);
  assert.equal(healthTop(OLD), null);
  const fine = healthTop({ ...NEW, plan: { self: [], ask: [], owner: [] } });
  assert.equal(fine.status, 'Everything works');
  assert.equal(fine.fix, false);
  assert.deepEqual(Object.values(CLASS_WORD), ['By itself', 'Needs your yes', 'Only you']);
});

test('the first screen: one card, three rows with their class word, Fix and Update only, three folds', async () => {
  answer = NEW;
  const el = healthSection({ label: () => 'test-pc' });
  await settle(() => /at the next quiet moment/.test(text(el)));
  const first = firstScreen(el);
  const cards = first.filter((n) => cls(n, 'card'));
  assert.equal(cards.length, 1, 'one card');
  const card = cards[0];
  assert.match(text(card), /2 need your yes · 2 only you can do/);
  const rows = all(card).filter((n) => cls(n, 'row'));
  assert.equal(rows.length, 3, 'at most three problem rows');
  assert.equal(text(rows[0]).trim(), 'Claude Code address Needs your yes', 'a row is its name and its class word');
  assert.equal(text(rows[2]).trim(), 'Clock Only you');
  assert.match(text(card), /2 more under All checks/);
  const buttons = first.filter((n) => (n.tag === 'button' || (n.tag === 'a' && cls(n, 'btn'))) && !cls(n, 'row') && visible(n) && !all(n).some((x) => x.tag === 'summary'));
  assert.deepEqual(buttons.map((b) => text(b).trim()), ['Fix', 'Update'], 'two buttons on the first screen');
  assert.match(text(card), /TRouteAI 1\.1\.12 · Hoprig 0\.4\.28 at the next quiet moment/);
  const folds = first.filter((n) => n.tag === 'details');
  assert.deepEqual(folds.map((f) => text(f.children[0]).trim()), [`All checks (${CHECKS.length})`, 'Load, memory and disks'], 'no gateway used there: no Gateways fold');
  assert.ok(!first.some((n) => n.tag === 'h2' && cls(n, 'group-head') && /Checks/.test(text(n))), 'no list of checks on the first screen');
});

test('Gateways: only the gateways that computer uses; one it does not use has no row and no Install', async () => {
  const gw = (id, title, used) => ({ id, title, used, defined: false, manage: false, installed: false, running: false, port: 20017, service: { kind: 'none' } });
  const unused = gw('trouteai', 'TRouteAI', false);
  const folds = async (gateways) => {
    gwAnswer = { computer: 'test-pc', gateways, signedIn: [], linger: 'on' };
    answer = NEW;
    const el = healthSection({ label: () => 'test-pc' });
    await settle(() => calls.filter((c) => c.p === '/api/gatewayhost').length > 0 && !/Looking at its gateways/.test(text(el)));
    return { el, shown: firstScreen(el).filter((n) => n.tag === 'details').map((f) => text(f.children[0]).trim()) };
  };
  try {
    calls.length = 0;
    const none = await folds([unused]);
    const rows = (el) => (text(el).match(/Not installed · port 20017/g) || []).length;
    assert.ok(!none.shown.includes('Gateways'), 'a computer that uses no gateway of its own: no Gateways fold');
    assert.equal(rows(none.el), 0, 'no "TRouteAI · Not installed" row');
    assert.ok(!buttonIn(none.el, 'Install'), 'no Install');
    calls.length = 0;
    const one = await folds([unused, gw('relay', 'Relay', true)]);
    assert.ok(one.shown.includes('Gateways'), 'a gateway used there: its fold');
    assert.equal(rows(one.el), 1, 'the one not used there has no row');
    assert.match(text(one.el), /Relay/);
    calls.length = 0;
    const older = await folds([{ ...unused, used: undefined }]);
    assert.ok(older.shown.includes('Gateways'), 'an older Hoprig names no use: its gateways as before');
  } finally {
    gwAnswer = { computer: 'test-pc', gateways: [], signedIn: [], linger: 'on' };
  }
});

test('Fix: the by-itself fixes after a sheet that names the computer, then one sheet for the asks-once ones', async () => {
  answer = NEW;
  calls.length = 0;
  const el = healthSection({ label: () => 'test-pc' });
  await settle(() => !!buttonIn(el, 'Fix') && visible(buttonIn(el, 'Fix')));
  press(buttonIn(el, 'Fix'));
  await settle(() => !!dialog());
  assert.match(text(dialog()), /Fix on test-pc\?/);
  assert.match(text(dialog()), /Service files/);
  press(buttonIn(dialog(), 'Fix on test-pc'));
  await settle(() => calls.some((c) => c.p === '/api/doctor/fix'));
  assert.deepEqual(calls.find((c) => c.p === '/api/doctor/fix').body, { ids: ['service-files'], confirm: 'test-pc' });
  await settle(() => !!dialog() && /Fix these 2/.test(text(dialog())));
  const ask = dialog();
  assert.match(text(ask), /Fix on test-pc\?/, 'the asks-once sheet names the computer too');
  assert.match(text(ask), /Claude Code address/);
  assert.match(text(ask), /TRouteAI copy/);
  assert.ok(buttonIn(ask, 'Not now'), 'Not now');
  press(buttonIn(ask, 'Fix these 2'));
  await settle(() => calls.filter((c) => c.p === '/api/doctor/fix').length === 2);
  assert.deepEqual(calls.filter((c) => c.p === '/api/doctor/fix')[1].body, { ids: ['ownendpoint', 'gateway-own-copy:trouteai'], confirm: 'test-pc' });
  await settle(() => /Fixed: /.test(text(el)));
  assert.match(text(el), /Fixed: ownendpoint: done\./);
});

test('Update: its sheet names the computer and what changes, then the plan runs and its end is said', async () => {
  answer = NEW;
  calls.length = 0;
  const el = healthSection({ label: () => 'test-pc' });
  await settle(() => !!buttonIn(el, 'Update') && visible(buttonIn(el, 'Update')));
  press(buttonIn(el, 'Update'));
  await settle(() => !!dialog() && /Update test-pc\?/.test(text(dialog())));
  assert.match(text(dialog()), /TRouteAI 1\.1\.11 → 1\.1\.12 · Hoprig 0\.4\.27 → 0\.4\.28/);
  assert.match(text(dialog()), /restarts once/);
  press(buttonIn(dialog(), 'Update test-pc'));
  await settle(() => calls.some((c) => c.p === '/api/updates/run'));
  assert.deepEqual(calls.find((c) => c.p === '/api/updates/run').body, { id: 'all' });
  await settle(() => /Updated: TRouteAI 1\.1\.12\./.test(text(el)));
});

test('an older computer\'s answer without repair keeps today\'s rows: no card, the list of checks with its fixes', async () => {
  answer = OLD;
  const el = healthSection({ label: () => 'test-pc' });
  await settle(() => /Checks/.test(text(el)) && /Versions/.test(text(el)));
  const first = firstScreen(el);
  assert.equal(first.filter((n) => cls(n, 'card')).length, 0, 'no card');
  assert.equal(first.filter((n) => n.tag === 'details').length, 0, 'no folds');
  assert.match(text(el), /Runs as a service/);
  assert.ok(buttonIn(el, 'Refresh'), 'its Refresh as before');
  assert.match(text(el), /Clock/);
});
