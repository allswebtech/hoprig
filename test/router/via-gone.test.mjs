// The trust rule when the provider a chat runs as is gone (src/router.mjs, the /via/ address): a chat on a sign-in
// "max" with helpers on a gateway "gate", the Auto order holding gate. The owner removes max while the chat's process
// lives; its next request still carries max's own sign-in. The router answers 503 and sends nothing on: never Auto's
// pick in place of the identity, which would pass max's authorization to gate's address.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('via-gone');
const { claudeSse } = await import('../standin/claude-sse.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { createRouter } = await import('../../src/router.mjs');
const { setAutoSwitch } = await import('../../src/autoswitch.mjs');

const SIGNIN = 'sk-' + 'ant-oat-test-maxsignin-0123';
const G = await claudeSse({ name: 'G', keys: { G: 'standin-g-key-0123456789', M: SIGNIN }, answer: () => ({ text: 'on G' }) });
writeProfile('gate', { label: 'Gate', env: { ANTHROPIC_BASE_URL: G.url, ANTHROPIC_API_KEY: 'standin-g-key-0123456789' } });
writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: SIGNIN } });
setAutoSwitch({ enabled: true, order: ['gate'] });
const routerKey = 'k'.repeat(48);
const router = createRouter({ key: routerKey, version: 'test' });
await new Promise((r) => router.listen(0, '127.0.0.1', r));
test.after(async () => {
  router.close();
  router.closeAllConnections?.();
  await G.close();
  box.cleanup();
});

test('via-gone: the provider a chat runs as is removed: 503, and gate gets no request and no sign-in of max', async () => {
  const id = crypto.randomBytes(16).toString('hex');
  fs.mkdirSync(path.join(box.state, 'routes'), { recursive: true });
  fs.writeFileSync(path.join(box.state, 'routes', `${id}.json`), JSON.stringify({ v: 1, chat: 'c1', lead: 'max', pinned: true, helpers: { provider: 'gate', models: { 'glm-4.6': 'coder' } }, fall: [] }));
  fs.rmSync(path.join(box.profiles, 'max.env'), { force: true }); // the owner removes max on Providers
  const sid = crypto.randomUUID();
  for (const agent of [null, 'a845659fc57249597']) {
    const r = await fetch(`http://127.0.0.1:${router.address().port}/${routerKey}/via/${id}/as/max/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${SIGNIN}`, 'anthropic-version': '2023-06-01', 'x-claude-code-session-id': sid, ...(agent ? { 'x-claude-code-agent-id': agent } : {}) },
      body: JSON.stringify({ model: agent ? 'glm-4.6' : 'claude-opus-5-5', stream: true, max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(r.status, 503, agent ? 'a helper' : 'the lead');
    assert.equal(JSON.parse(await r.text()).error.message, 'The provider this chat runs as is not on this computer any more.');
  }
  assert.deepEqual(G.log, [], 'gate got no request, so no authorization of max');
});
