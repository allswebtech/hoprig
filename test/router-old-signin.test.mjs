// A refusal counts only for the token that was refused. A subscription's process sends the token it started with; once
// the provider was signed in again, a 401 to the old token is that process's, not the provider's: nothing is marked.
// A good answer with the current token clears both the refusal and the router's 'auth' pause, never a real limit.
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { sandbox } from './server/helpers.mjs';

const box = sandbox('router-old-signin');
const NEW = 'made-up-new-signin-for-max';
const OLD = 'made-up-old-signin-for-max';
let answerFor = () => 200;
const keyAsked = [];
const up = http.createServer((req, res) => {
  req.resume();
  if (req.headers['x-api-key']) keyAsked.push(req.headers['x-api-key']);
  req.on('end', () => {
    const status = req.headers['x-api-key'] ? 200 : answerFor(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(status === 200 ? { id: 'msg_1' } : { type: 'error', error: { type: 'authentication_error', message: 'invalid' } }));
  });
});
const uPort = await new Promise((r) => up.listen(0, '127.0.0.1', () => r(up.address().port)));
process.env.HOPRIG_ANTHROPIC_URL = `http://127.0.0.1:${uPort}`;

const P = await import('../src/profiles.mjs');
const A = await import('../src/autoswitch.mjs');
const R = await import('../src/router.mjs');
const S = await import('../src/routerstate.mjs');

P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: NEW } });
A.setAutoSwitch({ enabled: true, order: ['sub'] });
const key = 'k'.repeat(48);
const lines = [];
const router = R.createRouter({ key, log: (l) => lines.push(l) });
const rPort = await new Promise((r) => router.listen(0, '127.0.0.1', () => r(router.address().port)));
test.after(() => {
  router.close(); up.close(); router.closeAllConnections(); up.closeAllConnections();
  box.cleanup();
});
const ask = (token) => fetch(`http://127.0.0.1:${rPort}/${key}/as/sub/v1/messages`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${token}`, 'x-claude-code-session-id': 'aaaaaaaa-0000-4000-8000-000000000001' },
  body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
}).then(async (r) => (await r.text(), r.status));
const fresh = () => { S.clearRefused('sub'); A.clearLimited('sub'); lines.length = 0; };

test('a 401 to an older token than the one in the file marks nothing, and the log line says old sign-in', async () => {
  fresh();
  answerFor = (t) => (t === NEW ? 200 : 401);
  assert.equal(await ask(OLD), 401);
  assert.equal(S.refusedOf('sub'), null, 'no refusal of the provider');
  assert.equal(A.limitedProfiles().sub, undefined, 'no ten-minute pause');
  assert.equal(A.unavailableProfiles().sub, undefined, 'every chooser may still use it');
  assert.match(lines.join('\n'), /sub:401 old sign-in/);
  assert.equal(await ask(NEW), 200, 'a process started with the new token works');
});

test('a 401 to the current token is the provider refused; a new token in its file ends both marks', async () => {
  fresh();
  answerFor = () => 401;
  await ask(NEW);
  assert.ok(S.refusedOf('sub'), 'refused');
  assert.equal(A.unavailableProfiles().sub.reason, 'auth');
  assert.equal(S.refusedOf('sub').tag, S.tokenTag(NEW), 'the record names the token by a short hash');
  assert.ok(!JSON.stringify(S.refusedAll()).includes(NEW) && !JSON.stringify(A.limitedProfiles()).includes(NEW), 'never the token itself');
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: `${NEW}-again` } });
  assert.equal(S.refusedOf('sub'), null, 'the refusal was of the token before');
  assert.equal(S.stillRefused('sub'), null);
  assert.equal(A.limitedProfiles().sub, undefined, 'the auth pause was of the token before too');
  assert.equal(A.unavailableProfiles().sub, undefined);
  P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: NEW } });
});

test('a good answer with the current token clears the refusal and the auth pause, never a real limit', async () => {
  fresh();
  answerFor = () => 401;
  await ask(NEW);
  assert.equal(A.limitedProfiles().sub.reason, 'auth');
  answerFor = () => 200;
  assert.equal(await ask(NEW), 200);
  assert.equal(S.refusedOf('sub'), null);
  assert.equal(A.limitedProfiles().sub, undefined, 'the auth pause goes with a good answer, not only with a read');
  A.markLimited('sub', { until: Date.now() + 3600_000, reason: 'chat', text: 'limit' });
  assert.equal(await ask(NEW), 200);
  assert.equal(A.limitedProfiles().sub.reason, 'chat', 'a real limit stays');
  A.clearLimited('sub');
});

test('an old sign-in refused: the refusal goes back to that process as it is, the next provider is never asked', async () => {
  fresh();
  P.writeProfile('key', { label: 'Key', env: { ANTHROPIC_API_KEY: 'made-up-key-for-the-next-provider' } });
  A.setAutoSwitch({ enabled: true, order: ['sub', 'key'], payPerUse: true });
  try {
    answerFor = (t) => (t === NEW ? 200 : 401);
    keyAsked.length = 0;
    assert.equal(await ask(OLD), 401, 'the refusal itself goes back');
    assert.equal(keyAsked.length, 0, 'the next provider was not asked');
    assert.doesNotMatch(lines.join('\n'), /key:/);
    // The same refusal for the current sign-in is the provider refused: then the next one is asked.
    fresh();
    answerFor = () => 401;
    assert.equal(await ask(NEW), 200, 'answered by the next provider');
    assert.equal(keyAsked.length, 1);
  } finally {
    A.setAutoSwitch({ enabled: true, order: ['sub'], payPerUse: false });
    S.clearRefused('sub'); A.clearLimited('sub');
    P.deleteProfile('key');
  }
});
