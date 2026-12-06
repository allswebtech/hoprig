// One computer's page when its host key changed (state hostkey): its Overview says so, with the computer's own
// sentence and a press that shows both prints there, never the offline steps ("It does not answer", "switched on").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', protocol: 'http:', hostname: '127.0.0.1', origin: 'http://127.0.0.1' };
globalThis.fetch = () => new Promise(() => {}); // nothing answers here
const pc = await import('../../web/pc.js');
const src = fs.readFileSync(new URL('../../web/pc.js', import.meta.url), 'utf8');

test('COMPUTERS-24 and COMPUTERS-25: a changed host key is named on Overview, with the press that shows both prints', () => {
  const sentence = 'Box 2 shows another host key than the one kept for it, so nothing is sent to it.';
  const t = texts(pc.hostKeyCard({ label: () => 'Box 2' }, 'box2', sentence)).join(' ');
  assert.match(t, /Box 2: Its host key changed/);
  assert.ok(t.includes(sentence), 'the computer\'s own sentence');
  assert.match(t, /Compare the host keys/);
  assert.doesNotMatch(t, /does not answer|switched on|runs on it/);
  assert.match(src, /if \(m\.status === 'hostkey'\) return hostKeyCard\(ctx, machine\.current, m\.error\);/, 'Overview picks it before the offline steps');
});

test('COMPUTERS-17, COMPUTERS-11 and COMPUTERS-12: Its host key and Move Hoprig only where they can work', () => {
  const powerBtn = (action, label) => label;
  const ctx = (m) => ({ entry: () => m, label: () => 'Box 2' });
  const on = { machine: 'box2', machineLabel: 'Box 2', status: 'online' };
  const acts = (info, root) => texts({ children: pc.advancedActs(ctx(on), 'box2', { powerBtn, powerMsg: 'msg', info, root }).filter(Boolean).flatMap((x) => (typeof x === 'string' ? [] : [x])) }).join(' ');
  assert.match(acts({ via: 'ssh', key: false }, true), /Move Hoprig to an ordinary user/, 'root on a computer added by SSH');
  assert.doesNotMatch(acts({ via: 'ssh', key: false }, false), /Move Hoprig/, 'not where it does not run as root');
  assert.doesNotMatch(acts({ via: 'link' }, true), /Move Hoprig/, 'not for a computer linked without SSH');
  assert.doesNotMatch(acts({ via: 'url' }, true), /Move Hoprig/, 'not for a computer paired by address');
  assert.doesNotMatch(acts(null, null), /Move Hoprig/, 'not before the page knows how it was added');
  // Its host key: a computer added with a key file, or one whose host key changed.
  assert.equal(pc.hostKeyShown({ via: 'ssh', key: true }, on), true);
  assert.equal(pc.hostKeyShown({ via: 'ssh', key: false }, on), false);
  assert.equal(pc.hostKeyShown({ via: 'link' }, on), false);
  assert.equal(pc.hostKeyShown({ via: 'ssh', key: false }, { ...on, status: 'hostkey' }), true);
  assert.equal(pc.hostKeyShown(null, on), false);
});

test('COMPUTERS-28: Health says what its time is (when its health was last read), and names a state that answered', async () => {
  const health = await import('../../web/health.js');
  const at = Date.now() - 7 * 3600_000;
  const off = health.unreachedWords({ state: 'offline', seenAt: at }, 'Box 2').head;
  assert.match(off, /^Box 2 does not answer now\. Its health was last read here on .+ \(7 h ago\)\.$/);
  assert.doesNotMatch(off, /not reached since/, 'the time is not when it last answered');
  assert.equal(health.unreachedWords({ state: 'offline', seenAt: null }, 'Box 2').head, 'Box 2 does not answer now. Its health was never read here.');
  // A computer that answered (a new host key, a Hoprig too old) is named by its state, as the Computers list names it.
  assert.equal(health.unreachedWords({ state: 'hostkey', seenAt: at }, 'Box 2').head, 'Box 2: Its host key changed.');
  assert.equal(health.unreachedWords({ state: 'too-old', seenAt: null }, 'Box 2').head, 'Box 2: Needs a Hoprig update.');
});

test('COMPUTERS-9: Setup names the group of the operating system by what it is, never "This computer"', async () => {
  const setup = await import('../../web/pcsetup.js');
  const { GROUPS } = await import('../../src/pcsetup/status.mjs');
  assert.equal(setup.GROUP_TITLES.system, 'System');
  assert.equal(GROUPS.system, 'System', 'hoprig pc status uses the same word');
});

test('COMPUTERS-5 and COMPUTERS-29: Setup of a computer it could not check says it once, the rest hidden until it answers', async () => {
  const setup = await import('../../web/pcsetup.js');
  const { machine } = await import('../../web/lib.js');
  const why = 'Box 2 is offline or its dashboard is not running.';
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => ({ error: why, code: 'offline' }) });
  machine.set('box2');
  try {
    const el = setup.setupSection();
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 10));
    const shown = (n) => (n.style && n.style.display === 'none' ? [] : n.text !== undefined ? [n.text] : (n.children || []).flatMap(shown));
    const t = shown(el).join(' ');
    assert.equal(t.split('offline or its dashboard is not running').length - 1, 1, `said once: ${t}`);
    assert.doesNotMatch(t, /If it is another computer|Advanced: recipe for another computer|Git and GitHub/);
    assert.match(t, /Check again/);
  } finally {
    machine.set(null);
    globalThis.fetch = () => new Promise(() => {});
  }
});

test('COMPUTERS-7: Health shows a command only where there is one; a sentence stays a sentence', async () => {
  const health = await import('../../web/health.js');
  assert.deepEqual(health.typedFix({ fix: 'Restart the computer when it suits you.' }), { sentence: 'Restart the computer when it suits you.' });
  assert.deepEqual(health.typedFix({ fix: 'sudo apt update && sudo apt upgrade' }), { command: 'sudo apt update && sudo apt upgrade' });
  assert.deepEqual(health.typedFix({ fix: 'claude   (then type /login; or: claude auth login)', action: 'claude-login' }), { command: 'claude auth login' });
});

test('COMPUTERS-8: offline, the updates count is read from the file apt keeps, so Health and Setup say the same', async () => {
  const { updatesCheck } = await import('../../src/pcsetup/status.mjs');
  const F = '/var/lib/update-notifier/updates-available';
  const calls = [];
  const sys = { platform: 'linux', pm: 'apt', release: { PRETTY_NAME: 'Ubuntu 26.04.1 LTS' }, exists: (f) => [F, '/var/run/reboot-required', '/usr/lib/update-notifier/apt-check'].includes(f), read: (f) => (f === F ? '\n8 updates can be applied immediately.\nTo see these additional updates run: apt list --upgradable\n' : ''), run: async (argv) => (calls.push(argv.join(' ')), { ok: false, stdout: '', stderr: '' }), has: () => false };
  const c = await updatesCheck(sys, { offline: true });
  assert.match(c.detail, /8 updates waiting · a restart is pending/);
  assert.deepEqual(calls, [], 'offline still starts no program');
  const none = await updatesCheck({ ...sys, read: () => '\n0 updates can be applied immediately.\n', exists: (f) => f === F }, { offline: true });
  assert.match(none.detail, /up to date/);
});

test('COMPUTERS-10: Programs running leaves out the reading of the list itself', () => {
  const own = { pid: 1, name: 'ps', cpu: 700, rss: 5e6, args: 'ps -eo pid=,uid=,pcpu=,rss=,etimes=,comm=,args=' };
  const mac = { pid: 2, name: 'ps', cpu: 90, rss: 3e6, args: 'ps -axo pid=,args=' };
  const other = { pid: 3, name: 'ps', cpu: 1, rss: 1e6, args: 'ps aux' };
  const node = { pid: 4, name: 'node', cpu: 50, rss: 2e8, args: 'node server.js' };
  assert.deepEqual(pc.processList({ topCpu: [own, mac, other, node], topMem: [node] }).map((p) => p.pid), [4, 3]);
});

test('COMPUTERS-35: Push my other branches names the command above only when the report shows one', async () => {
  const { pushWords } = await import('../../web/leave.js');
  const def = { kind: 'branch', what: '2 commits on main, the default branch, are on no git server', command: 'git -C ~/w push origin main' };
  const plain = { kind: 'noserver', what: 'it has no git server, so all of it exists only here', command: "git -C ~/w remote add origin '<address>'" };
  assert.match(pushWords({ items: [def, plain] }), /It never pushes a default branch \(such as main\): that stays your own step, with the command shown above\.$/);
  assert.match(pushWords({ items: [plain] }), /It never pushes a default branch \(such as main\): that stays your own step\.$/);
  assert.match(pushWords(null), /that stays your own step\.$/, 'before a look nothing is shown above');
});

// Save as recipe: a recipe the server could not make is said, and no file is saved. The error's toast is an element,
// which is truthy: taken for the recipe, it was saved as a file of "{}" with "Saved as …" beside the error.
test('Save as recipe: a recipe that could not be read is said, and no file is saved', async () => {
  const setup = await import('../../web/pcsetup.js');
  const { FakeElement, byClass } = await import('../chat/fakedom.mjs');
  const proto = FakeElement.prototype;
  proto.showModal ??= function showModal() {
    this.open = true;
  };
  proto.close ??= function close() {
    this.open = false;
    this.listeners.close?.();
  };
  // A browser's element is "{}" to JSON.stringify (its fields are on its prototype); the stand-in's knows its parent.
  proto.toJSON ??= function toJSON() {
    return {};
  };
  const saved = [];
  proto.click ??= function click() {
    saved.push(this.attrs.download);
  };
  const urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  URL.createObjectURL = () => 'blob:recipe';
  URL.revokeObjectURL = () => {};
  let recipe = { status: 200, body: { hoprigRecipe: 1, kits: ['node'] } };
  globalThis.fetch = async (u) => {
    if (String(u).split('?')[0] === '/api/pcsetup/recipe') return { ok: recipe.status === 200, status: recipe.status, json: async () => recipe.body };
    return new Promise(() => {}); // the rest of Setup waits
  };
  const tick = () => new Promise((r) => setTimeout(r, 10));
  const tap = (b) => b.listeners.click({ preventDefault() {}, stopImmediatePropagation() {} });
  const named = (n, words) => byClass(n, 'btn').find((x) => texts(x).join('').trim() === words);
  const el = setup.setupSection();
  const press = async () => {
    tap(named(el, 'Save as recipe'));
    await tick();
    tap(named(document.body.children.find((n) => n.tag === 'dialog'), 'Without e-mail'));
    for (let i = 0; i < 5; i++) await tick();
  };
  const said = () => texts(document.body).join(' ');
  try {
    await press();
    assert.deepEqual(saved, ['hoprig-recipe.json'], 'a recipe that was read is saved');
    const savedLines = said().split('Saved as hoprig-recipe.json').length;
    assert.ok(savedLines > 1, 'and said so');
    recipe = { status: 500, body: { error: 'The recipe could not be made' } };
    await press();
    assert.match(said(), /The recipe could not be made/);
    assert.deepEqual(saved, ['hoprig-recipe.json'], 'nothing more is saved');
    assert.equal(said().split('Saved as hoprig-recipe.json').length, savedLines, 'no second "Saved as"');
  } finally {
    URL.createObjectURL = urls.create;
    URL.revokeObjectURL = urls.revoke;
    globalThis.fetch = () => new Promise(() => {});
  }
});
