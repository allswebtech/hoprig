import assert from 'node:assert/strict';
import test from 'node:test';
import { detectMachine } from '../../src/operator/detect/machine.mjs';

const GiB = 1024 ** 3;
const calm = { cpus: 4, load1: 2.0, memTotal: 16 * GiB, memAvailable: 6 * GiB, disks: [{ mount: '/', usedPct: 61 }], tmp: { usedPct: 12 } };

test('a calm machine gives nothing', () => {
  assert.deepEqual(detectMachine({ machine: calm }), []);
});

test('the temporary folder 80 % full is still below the 85 % line; 88 % is an item', () => {
  assert.deepEqual(detectMachine({ machine: { ...calm, tmp: { usedPct: 80 } } }), []);
  const [it] = detectMachine({ machine: { ...calm, tmp: { usedPct: 88 } } });
  assert.equal(it.subject, 'the temporary folder');
  assert.deepEqual(it.facts, ['the temporary folder is 88 % full', 'tests and builds fail when it fills up']);
  assert.equal(it.class, 'machine');
});

test('W1-4: the temporary folder on a disk that has its card already is one card, said on that card', () => {
  const items = detectMachine({ machine: { ...calm, disks: [{ mount: '/', usedPct: 92 }], tmp: { usedPct: 92, mount: '/' } } });
  assert.deepEqual(items.map((i) => i.subject), ['disk /'], 'one full disk, one card');
  assert.deepEqual(items[0].facts, ['disk / is 92 % full', 'the temporary folder is on it: tests and builds fail when it fills up']);
  const apart = detectMachine({ machine: { ...calm, disks: [{ mount: '/', usedPct: 92 }, { mount: '/tmp', usedPct: 90 }], tmp: { usedPct: 90, mount: '/tmp' } } });
  assert.deepEqual(apart.map((i) => i.subject), ['disk /', 'disk /tmp'], 'on its own full disk: that disk\'s card says it');
  assert.equal(apart[1].facts[1], 'the temporary folder is on it: tests and builds fail when it fills up');
  const unknown = detectMachine({ machine: { ...calm, disks: [{ mount: '/', usedPct: 92 }], tmp: { usedPct: 92 } } });
  assert.deepEqual(unknown.map((i) => i.subject), ['disk /', 'the temporary folder'], 'its disk not known: its own card, as before');
});

test('W1-4: the mount of a folder is the longest mount it lies under', async () => {
  const { mountOf } = await import('../../src/operator/detect/machine.mjs');
  assert.equal(mountOf('/home/me/tmp', ['/', '/home', '/data']), '/home');
  assert.equal(mountOf('/tmp', ['/', '/home']), '/');
  assert.equal(mountOf('/homework', ['/', '/home']), '/', 'a name that only starts the same is not under it');
  assert.equal(mountOf('/x', []), null);
  assert.equal(mountOf('C:\\Temp', ['C:\\']), 'C:\\', 'a Windows drive');
});

test('W1-5: a full disk opens the Task manager on Disks; load and memory keep the process list', () => {
  const items = detectMachine({ machine: { ...calm, load1: 6.4, memAvailable: 1.2 * GiB, disks: [{ mount: '/', usedPct: 92 }], tmp: { usedPct: 95 } } });
  const open = (subject) => items.find((i) => i.subject === subject).acts.find((a) => a.href).href;
  assert.equal(open('disk /'), '#/desktop/tasks?part=disks');
  assert.equal(open('the temporary folder'), '#/desktop/tasks?part=disks');
  assert.equal(open('load'), '#/desktop/tasks');
  assert.equal(open('memory'), '#/desktop/tasks');
  for (const subject of ['disk /', 'the temporary folder']) assert.equal(items.find((i) => i.subject === subject).acts.find((a) => a.href).label, 'Open Disks', 'the button says where it leads');
});

test('load above 1.5 per CPU, memory under 10 %, a disk at 85 %', () => {
  const items = detectMachine({ machine: { ...calm, load1: 6.4, memAvailable: 1.2 * GiB, disks: [{ mount: '/', usedPct: 85 }, { mount: '/data', usedPct: 50 }] } });
  assert.deepEqual(items.map((i) => i.subject), ['load', 'memory', 'disk /']);
  assert.equal(items[0].facts[0], 'load 6.4 on 4 CPUs (1.6 per CPU)');
  assert.equal(items[1].facts[0], '1.2 GB of 16.0 GB available (8 %)');
  assert.equal(items[0].acts[0].href, '#/desktop/tasks');
});

test('exactly 1.5 per CPU is not above it; no source gives nothing', () => {
  assert.deepEqual(detectMachine({ machine: { ...calm, load1: 6 } }), []);
  assert.deepEqual(detectMachine({ machine: null }), []);
  assert.deepEqual(detectMachine({}), []);
});

test('a moving load is the same item to the owner: put off once, it stays put off while it is high', () => {
  const a = detectMachine({ machine: { ...calm, load1: 6.4 } })[0];
  const b = detectMachine({ machine: { ...calm, load1: 8.8 } })[0];
  assert.equal(a.rev, b.rev);
});

test('the keeper note is one row: a version that was put back, or a start that did not work', () => {
  const back = detectMachine({ machine: { ...calm, keeper: { kind: 'rollback', text: 'Hoprig went back to 0.3.5 because 0.3.6 did not start.' } } });
  assert.equal(back.length, 1);
  assert.equal(back[0].facts[0], 'Hoprig went back to 0.3.5 because 0.3.6 did not start.');
  assert.equal(back[0].acts[0].href, '#/settings/updates');
  const gave = detectMachine({ machine: { ...calm, keeper: { kind: 'gaveup', text: 'Hoprig does not start. The keeper started it; it did not help.' } } });
  assert.equal(gave[0].acts[0].href, '#/computer/health');
  assert.deepEqual(detectMachine({ machine: { ...calm, keeper: null } }), []);
});
