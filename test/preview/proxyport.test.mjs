// PREVIEW-16: a local preview's own port (src/preview/proxy.mjs local(id)) is kept with the preview's records
// (src/preview/store.mjs localPort) and taken again after a restart of the dashboard when it is free, so a preview tab
// opened before the restart still reaches Hoprig after a reload.
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-proxyport');
test.after(() => box.cleanup());
const { PreviewProxy } = await import('../../src/preview/proxy.mjs');
const { store } = await import('../../src/preview/store.mjs');

const keep = { get: (id) => store.localPort(id), set: (id, port) => store.setLocalPort(id, port) };

test('PREVIEW-16: after a restart the local port of a preview is the same, when it is free', async () => {
  const a = new PreviewProxy({ keep });
  const q = await a.local('p1');
  await a.close();
  assert.equal(store.localPort('p1'), q, 'kept in the state folder');
  const b = new PreviewProxy({ keep });
  assert.equal(await b.local('p1'), q, 'the same address after the restart');
  await b.close();
});

test('PREVIEW-16: a kept port that another program holds now: a new one, kept instead', async () => {
  const a = new PreviewProxy({ keep });
  const q = await a.local('p2');
  await a.close();
  const holder = net.createServer().listen(q, '127.0.0.1');
  await new Promise((r) => holder.once('listening', r));
  const b = new PreviewProxy({ keep });
  const q2 = await b.local('p2');
  assert.notEqual(q2, q);
  assert.equal(store.localPort('p2'), q2);
  await b.close();
  holder.close();
});
