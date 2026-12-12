// Every entry of the main menu is a command: its first word is a word of the dispatch in bin/hoprig.mjs (read from the
// file, as test/skill/helpwalk.test.mjs reads it) or a provider of the facts, for every state that changes a command,
// and no entry names a word Hoprig starts itself. After a look or a setting the menu comes back; after a session, a
// chat or a program that keeps the terminal it does not.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchedCommands } from '../../src/helptext.mjs';
import { screenOf } from '../../src/mainmenu/entries.mjs';

const BASE = {
  folder: '~/shop', sessionNamed: false, enter: 'alpha', sessions: 3, last: '2 h ago', dashboard: 'open', service: true,
  autoOn: false, publicOn: false, opencode: true, update: null, all: ['alpha', 'beta'],
  providers: [{ name: 'auto', label: 'alpha → beta', state: 'auto' }, { name: 'alpha', label: 'A', state: 'work' }, { name: 'beta', label: 'B', state: 'limit' }],
};
const NOT_FOR_A_PERSON = ['hook', 'router', 'router-url', 'keep', '__service-restart', '__own-skill', 'run', 'codex', 'mcp'];
const words = new Set([...dispatchedCommands(), 'help']);

/** Every entry of every screen reachable from the top, with the screen it is on. */
function walk(f) {
  const out = [];
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const e of screenOf(f, name).items) {
      if (e.go) visit(e.go);
      else out.push({ screen: name, ...e });
    }
  };
  visit('top');
  return out;
}

const STATES = [];
for (const dashboard of ['open', 'phone', 'service', 'terminal']) {
  for (const autoOn of [false, true]) for (const publicOn of [false, true]) STATES.push({ ...BASE, dashboard, autoOn, publicOn });
}
STATES.push({ ...BASE, flags: ['--model', 'x'] }, { ...BASE, flags: ['-c'], sessionNamed: true }, { ...BASE, providers: [], enter: null, all: [] });

test('every entry of every screen runs a word of the dispatch or a provider, never a word Hoprig starts itself', () => {
  assert.ok(words.has('doctor') && words.has('link'), 'the dispatch was read');
  for (const f of STATES) {
    const providers = f.providers.map((p) => p.name);
    for (const e of walk(f)) {
      assert.ok(Array.isArray(e.argv) && e.argv.length, `${e.screen} ${e.key}: a command`);
      const [first] = e.argv;
      assert.ok(words.has(first) || providers.includes(first), `${e.screen} ${e.key}: "${first}" is a command or a provider`);
      for (const w of e.argv) assert.ok(!NOT_FOR_A_PERSON.includes(w), `${e.screen} ${e.key}: ${e.argv.join(' ')}`);
    }
  }
});

test('each entry runs the command of the design', () => {
  const at = (f, screen, key) => screenOf(f, screen).items.find((i) => i.key === key);
  const cmd = (f, screen, key) => at(f, screen, key).argv.join(' ');
  assert.equal(cmd(BASE, 'top', '1'), 'auto');
  assert.equal(cmd(BASE, 'top', '2'), 'alpha');
  assert.equal(cmd(BASE, 'top', 'c'), 'alpha -c');
  assert.equal(cmd(BASE, 'top', 'r'), 'alpha --resume');
  assert.deepEqual(['open', 'phone', 'service', 'terminal'].map((d) => cmd({ ...BASE, dashboard: d }, 'top', 'd')), ['link --open', 'link', 'service start', 'serve']);
  assert.equal(cmd(BASE, 'top', 'h'), 'doctor');
  assert.equal(cmd(BASE, 'top', 'u'), 'update');
  assert.deepEqual(['1', '2', '3', '4'].map((k) => (at(BASE, 'providers', k).argv || [at(BASE, 'providers', k).go]).join(' ')), ['add', 'profiles usage', 'auto on', 'remove']);
  assert.equal(cmd({ ...BASE, autoOn: true }, 'providers', '3'), 'auto off');
  assert.deepEqual(screenOf(BASE, 'remove').items.map((i) => i.argv.join(' ')), ['rm alpha', 'rm beta']);
  assert.deepEqual(screenOf(BASE, 'more').items.map((i) => i.argv.join(' ')), ['chat', 'opencode', 'tasks', 'sync', 'service restart', 'public on', 'setup', 'help']);
  assert.equal(cmd({ ...BASE, publicOn: true }, 'more', '6'), 'public off');
  // A flag first: the flags go on after the provider, as typed.
  assert.equal(cmd({ ...BASE, flags: ['--model', 'x'] }, 'top', '2'), 'alpha --model x');
  assert.equal(cmd({ ...BASE, flags: ['--model', 'x'] }, 'top', 'c'), 'alpha --model x -c');
});

test('after a look or a setting the menu comes back; after a session, a chat or a program that keeps the terminal it does not', () => {
  const back = [];
  const ends = [];
  for (const f of STATES) for (const e of walk(f)) (e.again ? back : ends).push(e.argv.join(' '));
  const providers = new Set(BASE.providers.map((p) => p.name));
  for (const c of new Set(ends)) {
    assert.ok(providers.has(c.split(' ')[0]) || ['chat', 'opencode', 'serve', 'setup', 'help'].includes(c), `ends: ${c}`);
  }
  for (const c of ['doctor', 'update', 'add', 'profiles usage', 'auto on', 'auto off', 'rm alpha', 'link --open', 'link', 'service start', 'tasks', 'sync', 'public on', 'public off', 'service restart']) {
    assert.ok(back.includes(c), `comes back: ${c}`);
  }
});
