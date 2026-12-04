// A go-live in Work → Activity (src/work/history.mjs): one the owner pressed is his ("You"), never "Automation"; one
// that went live by itself says so. The put-together's name stays as he typed it.
import assert from 'node:assert/strict';
import test from 'node:test';

const { mergeHistory } = await import('../../src/work/history.mjs');
const at = new Date(Date.now() - 60_000).toISOString();

test('GOLIVE-2: a go-live he pressed reads as his, with the name as typed; one by itself says so', () => {
  const lines = mergeHistory({ automation: [
    { time: at, automation: 'go-live-press', session: '', did: 'wed1: live since 18:39', outcome: 'ok' },
    { time: at, automation: 'go-live-press', session: '', did: 'bad1: not live: the update failed', outcome: 'failed' },
    { time: at, automation: 'go-live', session: '', did: 'fri1: live since 18:40, by itself', outcome: 'ok' },
  ] });
  const own = lines.find((l) => l.text.startsWith('wed1'));
  assert.equal(own.text, 'wed1: live since 18:39', 'the name as typed');
  assert.equal(own.who, 'owner');
  assert.equal(own.kind, 'run');
  assert.equal(own.detail, 'Go live');
  const bad = lines.find((l) => l.text.startsWith('bad1'));
  assert.equal(bad.kind, 'error');
  assert.equal(bad.who, 'owner');
  const auto = lines.find((l) => l.text.startsWith('fri1'));
  assert.equal(auto.kind, 'automation');
  assert.equal(auto.who, null);
  assert.match(auto.text, /by itself/);
});
