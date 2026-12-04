// MACHINESREST-14: a computer restarted from its own Advanced → Power says "Restarting since <time>" on its Overview
// and in the list for a few minutes, in place of the steps for a computer that cannot be reached.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [] });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener() {}
  append(...nodes) {
    for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(String(n)));
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
}
globalThis.Node ??= FakeNode;
globalThis.document ??= { createElement: (t) => new FakeElement(t), createElementNS: (ns, t) => new FakeElement(t), createTextNode: (t) => new FakeText(t), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible' };
const kept = new Map();
globalThis.sessionStorage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };

const texts = (n) => (n instanceof FakeText ? [n.text] : (n.children || []).flatMap(texts));
const pc = await import('../../web/pc.js');
const { computerLine } = await import('../../web/computers.js');
const { clockAt } = await import('../../web/lib.js');
const src = fs.readFileSync(new URL('../../web/pc.js', import.meta.url), 'utf8');
const off = { machine: 'pcc', machineLabel: 'pcc', status: 'offline', error: 'pcc is offline or its dashboard is not running.' };

test('MACHINESREST-14: the list says Restarting since <time> for a few minutes after a restart pressed here', () => {
  assert.equal(computerLine(off, { platform: 'linux', claude: null }).first, 'Cannot be reached · open it to see what to check');
  const at = Date.now() - 60_000;
  pc.markRestart('pcc', at);
  const l = computerLine(off, { platform: 'linux', claude: null });
  assert.equal(l.first, `Restarting since ${clockAt(at)}`);
  assert.equal(l.claude, 'It shows again here once it is up.');
  assert.doesNotMatch(`${l.first} ${l.claude}`, /Cannot be reached|offline|not running/);
  // Another computer is not touched by it.
  assert.equal(computerLine({ ...off, machine: 'nas' }, null).first, 'Cannot be reached · open it to see what to check');
  // After a few minutes without an answer, the usual steps again.
  pc.markRestart('pcc', Date.now() - 11 * 60_000);
  assert.equal(computerLine(off, null).first, 'Cannot be reached · open it to see what to check');
});

test('MACHINESREST-14: once it answers, the mark is gone: a later outage is said as one', () => {
  pc.markRestart('pcc', Date.now());
  assert.equal(computerLine({ ...off, status: 'online', sessions: [] }, { platform: 'linux' }).first, 'Online · Linux · 0 sessions');
  assert.equal(pc.restartingSince('pcc'), null);
  assert.equal(computerLine(off, null).first, 'Cannot be reached · open it to see what to check');
});

test('MACHINESREST-14: the Overview card says it restarts, without the checks of a computer that cannot be reached', () => {
  const at = Date.now() - 30_000;
  const words = texts(pc.restartingCard('pcc', at)).join(' ');
  assert.match(words, new RegExp(`pcc is restarting`));
  assert.match(words, new RegExp(`Restarting since ${clockAt(at)}: it shows again here once it is up\\.`));
  assert.doesNotMatch(words, /cannot be reached|switched on|connected to the network/);
  // The Overview picks it before the offline steps, and a restart accepted there marks it.
  assert.match(src, /const since = restartingSince\(machine\.current\);\n\s*if \(since\) return restartingCard\(ctx\.label\(\), since\);/);
  assert.match(src, /if \(action === 'reboot' && machine\.current\) markRestart\(machine\.current\);/);
});
