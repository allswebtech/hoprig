// Lane portpick: the port a joined computer is promised on the hub (bound by the hub's sshd when its tunnel comes) and
// the port of a linked computer come from ranges of their own (OWN_PORTS.join, OWN_PORTS.link), never from one the
// system handed out and let go; a port another computer has is never given twice.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { OWN_PORTS } from '../../src/preview/port.mjs';

sandbox('machines-ownport');
const join = await import('../../src/machines/join.mjs');
const { freeLinkPort } = await import('../../src/machines/link.mjs');
const inRange = (p, [from, to]) => Number.isInteger(p) && p >= from && p <= to;

test('a joined computer is promised a port of the join range, a new one for each', async () => {
  const a = await join.acceptReserve({ name: 'box-a', label: 'Box A' });
  const b = await join.acceptReserve({ name: 'box-b', label: 'Box B' });
  assert.ok(a.ok && b.ok);
  assert.ok(inRange(a.port, OWN_PORTS.join), String(a.port));
  assert.ok(inRange(b.port, OWN_PORTS.join), String(b.port));
  assert.notEqual(a.port, b.port, 'a promised port is not given twice');
});

test('a linked computer gets a port of the link range that no other computer has', async () => {
  const [from, to] = OWN_PORTS.link;
  const taken = [];
  for (let p = from; p < to; p += 1) taken.push({ via: 'link', port: p });
  assert.equal(await freeLinkPort(taken), to, 'the only one left');
  await assert.rejects(() => freeLinkPort([...taken, { via: 'join', port: to }]), /no free port/);
});
