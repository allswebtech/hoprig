// The door of "say how to work, in the chat" (src/chat/setupdoor.mjs) takes a call only in a turn of the owner's own
// messages. Claude Code may take a message queued while the owner's turn runs into that same turn (src/chat/hear.mjs:
// turn.took): a message of Tia's or of a schedule taken so must not let the model change the set-up.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('setup-took');
test.after(() => box.cleanup());
const { writeProfile } = await import('../../src/profiles.mjs');
const { setupDoor } = await import('../../src/chat/setupdoor.mjs');
const { SAY } = await import('../../src/chat/setup.mjs');
writeProfile('max', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat-test-abcdefghij' } });

test('a turn that took a message of Tia refuses the call; one that took only his own messages takes it', async (t) => {
  const ctx = { config: () => ({ sessionDefaults: {} }), caller: () => 'page' };
  const door = setupDoor({ chat: { forgetFolderKeys() {} }, ctx });
  let n = 0;
  // The owner's page sends into chat c1: the send route answers with the id of his message.
  const srv = http.createServer(async (req, res) => {
    if (await door.handle(req, res)) return;
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, id: `m-own-${++n}` }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
  const base = `http://127.0.0.1:${srv.address().port}`;
  door.setAddress(base);
  const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then((r) => r.json());
  await post('/api/chats/c1/send', { text: 'hello' }); // m-own-1
  await post('/api/chats/c1/send', { text: 'and this' }); // m-own-2
  const c = { id: 'c1', profile: 'max', model: 'opus', permissionMode: 'manual', engine: { id: 'claude', capabilities: {} }, queue: { items: [], length: 0 }, on() {}, once() {}, off() {}, push() {}, changed() {}, busy: () => true };
  const more = door.startMore(c);
  assert.ok(more, 'his chat gets the tool');
  const token = fs.readFileSync(path.join(box.state, 'setup-servers', 'c1.token'), 'utf8').trim();
  const call = () => post('/api/chat-setup', {}, { Authorization: `Bearer ${token}` });
  // His turn that took his own second message: a read is answered.
  c.turn = { messageId: 'm-own-1', took: ['m-own-2'] };
  assert.equal((await call()).isError, false);
  // His turn that took a message of Tia (send_to_chat), queued while it ran: refused, whatever the model asks.
  c.turn = { messageId: 'm-own-1', took: ['m-own-2', 'm-tia-1'] };
  assert.deepEqual(await call(), { isError: true, text: SAY.OWNER });
});
