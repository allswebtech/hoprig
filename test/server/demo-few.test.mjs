// The public pictures show the demo with four providers only (HOPRIG_DEMO_FEW=1, set by the picture scripts): one
// page of six Claude plans would read as switching between accounts. Without it the demo keeps every state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

test('demo: HOPRIG_DEMO_FEW=1 leaves Claude Max, Team plan, Work key and Claude Pro only', { timeout: 120_000, skip: process.platform === 'win32' && 'the demo sessions run through a POSIX shell' }, async () => {
  sandbox('demo-few');
  process.env.HOPRIG_DEMO_FEW = '1';
  const { main } = await import('../../src/demo/index.mjs');
  const hooks = { onReady: (i) => (hooks.info = i) };
  try {
    assert.equal(await main(['--no-open', '--quiet'], hooks), null);
    const { url, link } = hooks.info;
    const token = link.split('#link=')[1];
    const first = await fetch(`${url}/api/login/link`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify({ token }) });
    assert.equal(first.status, 200);
    const auth = { Cookie: first.headers.get('set-cookie').split(';')[0], Origin: url };
    const state = await (await fetch(`${url}/api/state`, { headers: auth })).json();
    assert.deepEqual(state.profiles.filter((p) => p.name !== 'auto').map((p) => p.label).sort(), ['Claude Max', 'Claude Pro', 'Team plan', 'Work key']);
  } finally {
    delete process.env.HOPRIG_DEMO_FEW;
    await hooks.stop?.();
  }
});
