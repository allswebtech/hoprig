// A start of work on one model and a limit of another model (review 3, must-fix 1): a limit of one model and an App chat on Auto. The way back (src/chat/automove.mjs backTo, and
// "Go back now" in chat/feature.mjs) asks with the chat's model (autoMove { model }), so an Opus chat is sent back to a
// provider that is only at its Fable limit. The start it ends the process for (chat/run.mjs open -> assistant/engine.mjs
// providerEnv -> launch.mjs autoProfile -> autoIdentityFor) counts every mark, so it runs as the next provider again:
// the Opus work is moved off a provider that is free for it, the chat says "Back on ..." that did not happen, and the
// next look does the same again. Each test is written so that the mend makes it pass: the start is asked with the
// chat's model the way autoMove is ({ model }).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { sandbox } from './server/helpers.mjs';

// The words Claude Code printed on 16 Dec 2026 (the plan itself was at 50 % of its week, "allowed").
const FABLE = "You've hit your Fable limit · resets Dec 18, 4:30am (Asia/Kolkata). Switch to another model to continue.";
const ok = async () => ({ loggedIn: true });
const label = (n) => ({ sub: 'Max', sub2: 'Max 2', key: 'Kimi' }[n] || n);

async function setup(t) {
  const box = sandbox('review3-mlimit');
  t.after(() => box.cleanup());
  const { writeProfile } = await import('../src/profiles.mjs');
  const A = await import('../src/autoswitch.mjs');
  const M = await import('../src/chat/automove.mjs');
  const L = await import('../src/chat/providerlimit.mjs');
  const S = await import('../src/routerstate.mjs');
  const launch = await import('../src/launch.mjs');
  writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-2' } });
  writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-1' } });
  writeProfile('key', { label: 'Kimi', env: { ANTHROPIC_BASE_URL: 'https://api.example.com/anthropic', ANTHROPIC_AUTH_TOKEN: 'test-value' } });
  A.setAutoSwitch({ enabled: true, order: ['sub2', 'sub', 'key'], mode: 'order', returnToPreferred: true });
  for (const n of ['sub2', 'sub']) S.saveProfileUsage(n, { at: Date.now(), fiveHour: { pct: 10, resetsAt: Date.now() + 2 * 3600_000 }, week: { pct: 50, resetsAt: Date.now() + 40 * 3600_000 } });
  A.markLimited('sub2', { until: Date.now() + 40 * 3600_000, reason: 'chat', text: FABLE });
  return { A, M, L, launch };
}

// An App chat on Auto at rest between turns, its process running as `autoAs`.
function autoChat(autoAs, extra = {}) {
  const c = new EventEmitter();
  Object.assign(c, {
    profile: 'auto', autoAs, engine: { id: 'claude' }, limits: {}, model: null, liveModel: null, session: {}, turn: null,
    queue: [], pending: new Map(), pushed: [], stops: 0, busy: () => false,
    push(ev) { this.pushed.push(ev); },
    stop() { this.stops += 1; this.session = null; },
    setProfile(name) { this.profile = name; },
  }, extra);
  return c;
}
const backLines = (c) => c.pushed.filter((e) => /^Back on /.test(String(e.text || ''))).map((e) => e.text);

test('an Opus chat on Auto starts on the first provider of the order while that one is at its Fable limit only', async (t) => {
  const { A, L, launch } = await setup(t);
  assert.equal('sub2' in A.unavailableProfiles(Date.now(), 'claude-opus-4-8'), false, 'Max 2 is free for Opus (the mark is Fable only)');
  const c = autoChat(null, { model: 'claude-opus-4-8' });
  const id = await launch.autoIdentityFor({ loginStatus: ok, model: L.chatModel(c) });
  assert.equal(id && id.name, 'sub2', `the start of Opus work runs as ${id && id.name}, off Max 2, which is free for Opus`);
});

test('the way back of an Opus chat on Auto goes where the start then runs, and says it once', async (t) => {
  const { L, M, launch } = await setup(t);
  // The chat runs as what its start gave (today Max: the start counts the Fable mark).
  const first = await launch.autoIdentityFor({ loginStatus: ok, model: 'claude-opus-4-8' });
  const c = autoChat(first.name, { liveModel: 'claude-opus-4-8' });
  const o = { auto: 'auto', label };
  for (let turn = 0; turn < 2; turn++) {
    const went = M.backTo(c, o);
    if (!went) break;
    // The start its stop was for (chat/run.mjs open, with the chat's move line `autoTo` as `prefer`).
    const id = await launch.autoIdentityFor({ loginStatus: ok, model: L.chatModel(c), ...(c.autoTo ? { prefer: c.autoTo } : {}) });
    c.autoTo = null;
    assert.equal(id.name, 'sub2', `"${backLines(c).at(-1)}" was said, and the start ran as ${id.name}`);
    c.autoAs = id.name;
    c.session = {};
  }
  assert.ok(backLines(c).length <= 1, `the way back was said ${backLines(c).length} times: ${backLines(c).join(' | ')}`);
});

test('a terminal session names its model in its arguments: --model x or --model=x, the last one counts', async () => {
  const { modelOf } = await import('../src/launch.mjs');
  assert.equal(modelOf(['--model', 'opus', '-c']), 'opus');
  assert.equal(modelOf(['--model=claude-fable-5-2']), 'claude-fable-5-2');
  assert.equal(modelOf(['--model', 'sonnet', '--model', 'opus']), 'opus');
  assert.equal(modelOf(['-c']), '');
  assert.equal(modelOf(['--model']), '');
  assert.equal(modelOf(undefined), '');
});

test('the default provider of a start that names its model: a provider at the limit of another model only is not passed over', async () => {
  const { chooseDefaultWhy, fasterThanAuto } = await import('../src/defaultprovider.mjs');
  const fable = { until: Date.now() + 3600_000, reason: 'chat', model: 'fable' };
  const profiles = [
    { name: 'sub2', kind: 'login', signedIn: true, limited: fable },
    { name: 'sub', kind: 'login', signedIn: true },
  ];
  const auto = { enabled: false, order: ['sub2', 'sub'] };
  assert.equal(chooseDefaultWhy({ profiles, auto, model: 'claude-opus-4-8' }).name, 'sub2');
  assert.equal(chooseDefaultWhy({ profiles, auto, model: 'fable' }).name, 'sub');
  assert.equal(chooseDefaultWhy({ profiles, auto }).name, 'sub', 'no model named: every limit counts, as before');
  assert.equal(chooseDefaultWhy({ profiles: [{ ...profiles[0], limited: { ...fable, model: undefined } }, profiles[1]], auto, model: 'opus' }).name, 'sub', 'a limit of the whole provider holds every model');
  // Auto runs Opus work as sub2 (its Fable mark does not hold Opus): sub2 is slow, so the faster sub is named. With no
  // model Auto runs as sub, which is not slow: nothing.
  const slow = [{ ...profiles[0], speed: { verdict: 'slow' } }, profiles[1]];
  assert.equal(fasterThanAuto(slow, { order: ['sub2', 'sub'] }, 'opus')?.name, 'sub');
  assert.equal(fasterThanAuto(slow, { order: ['sub2', 'sub'] }), null);
});

test('the limit card: work stopped at its own Fable limit may go on to a provider at its Opus limit, not to one at its Fable limit', async () => {
  class FakeNode {}
  class FakeElement extends FakeNode {
    constructor(t) { super(); Object.assign(this, { tag: t, className: '', dataset: {}, style: {}, attrs: {}, children: [] }); }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener() {}
    append(...n) { this.children.push(...n); }
    replaceChildren(...n) { this.children = n; }
  }
  globalThis.Node ??= FakeNode;
  globalThis.document ??= { createElement: (x) => new FakeElement(x), createElementNS: (ns, x) => new FakeElement(x), createTextNode: (x) => ({ text: x }), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };
  const { waysOn } = await import('../web/lib.js');
  const at = (model) => ({ until: Date.now() + 3600_000, reason: 'chat', model });
  const ps = [
    { name: 'a', label: 'A', kind: 'subscription', signedIn: true, limited: at('opus') },
    { name: 'b', label: 'B', kind: 'subscription', signedIn: true, limited: at('fable') },
    { name: 'c', label: 'C', kind: 'subscription', signedIn: true, limited: { until: Date.now() + 3600_000, reason: 'chat' } },
  ];
  assert.deepEqual(waysOn(ps, undefined, 'fable').map((p) => p.name), ['a']);
  assert.deepEqual(waysOn(ps).map((p) => p.name), [], 'family not known: any limit is no way on');
});

test('an App chat on Auto starts with its model handed to the provider pick; a chat on a named provider hands none', { skip: process.platform === 'win32' && 'the stand-in is POSIX' }, async (t) => {
  const box = sandbox('mlimit-start-chat');
  t.after(() => box.cleanup());
  const path = await import('node:path');
  const crypto = await import('node:crypto');
  const { fileURLToPath } = await import('node:url');
  const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'chat', 'fixtures', 'fake-claude.mjs');
  const { Chat } = await import('../src/chat/chat.mjs');
  for (const [profile, model, want] of [['auto', 'claude-opus-4-8', 'claude-opus-4-8'], ['p', 'claude-opus-4-8', undefined]]) {
    const picks = [];
    const c = new Chat({
      id: crypto.randomUUID(), cwd: box.root, profile, model,
      command: { command: process.execPath, args: [FAKE] }, engineOpts: { version: '2.1.326' },
      resolveEnv: async (name, base, pick) => (picks.push(pick), { ...process.env }),
    });
    try {
      const done = new Promise((r) => c.once('turn', r));
      await c.send('hello');
      await done;
      assert.equal(picks.length, 1);
      assert.equal(picks[0] && picks[0].model, want, `${profile}: the pick ${JSON.stringify(picks[0])}`);
    } finally {
      await c.stopAndWait();
    }
  }
});
