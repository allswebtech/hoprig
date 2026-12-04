// The set-up tool of a chat (src/chat/setupdoor.mjs startMore) needs the dashboard's own address: where it is not known
// at a chat's start, the chat starts without the tool, and one line in the dashboard's log says so (no line in the chat).
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('setup-noaddress');
test.after(() => box.cleanup());
const { writeProfile } = await import('../../src/profiles.mjs');
const { setupDoor } = await import('../../src/chat/setupdoor.mjs');
writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });

test('Z1-7: no address known at the start: no tool, one line in the log, nothing in the chat', async (t) => {
  const ctx = { config: () => ({ sessionDefaults: {} }), caller: () => 'page' };
  const door = setupDoor({ chat: { forgetFolderKeys() {} }, ctx });
  const srv = http.createServer(async (req, res) => {
    if (await door.handle(req, res)) return;
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, id: 'm-own-1' }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
  const base = `http://127.0.0.1:${srv.address().port}`;
  await fetch(`${base}/api/chats/c1/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hello' }) }).then((r) => r.json());
  const pushed = [];
  const c = (id) => ({ id, profile: 'max', engine: { id: 'claude', capabilities: {} }, queue: { items: [], length: 0 }, on() {}, once() {}, off() {}, push: (e) => pushed.push(e), changed() {}, busy: () => false });
  const logged = [];
  t.mock.method(console, 'error', (s) => logged.push(String(s)));
  assert.equal(door.startMore(c('c1')), null, 'no tool without an address');
  assert.equal(door.startMore(c('c1')), null);
  assert.deepEqual(logged, ['chat set-up: the dashboard\'s own address is not known, so a chat starts without its set-up tool (say how to work, in the chat)']);
  assert.deepEqual(pushed, [], 'no line in the chat');
});
