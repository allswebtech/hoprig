// The door of a mission session's tool (src/mission/boxtool.mjs toolDoor) refuses its token anywhere but on its own
// route, also in an address. Only a token is refused there: an address that merely holds the letters of its prefix (a
// terminal session named "hbt_shop", a search for those letters) is the dashboard's, and passes on to it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { boxTools, toolDoor } from '../../src/mission/boxtool.mjs';

const door = toolDoor(boxTools({ settings: () => ({ projects: {} }), box: () => null, on: () => false }));
const TOKEN = 'hbt_' + 'a'.repeat(43);

const answer = () => {
  const res = { status: null, body: null };
  res.writeHead = (status) => { res.status = status; };
  res.end = (b) => { res.body = b ? JSON.parse(b) : null; };
  return res;
};
const socket = () => {
  const s = { ended: null };
  s.end = (t) => { s.ended = t; };
  return s;
};

test('an address that only holds the letters hbt_ passes on to the dashboard', async () => {
  for (const url of ['/api/sessions/hbt_shop', '/api/chats/search?q=hbt_notes', '/api/editor/file?path=src%2Fhbt_parts.js']) {
    const res = answer();
    assert.equal(await door.handle({ method: 'GET', url, headers: {} }, res), false, url);
    assert.equal(res.status, null, url);
  }
  const s = socket();
  assert.equal(await door.upgrade({ url: '/ws/term?name=hbt_shop&cols=80&rows=24', headers: {} }, s), false);
  assert.equal(s.ended, null, 'the terminal of session hbt_shop opens');
});

test('a token in an address or a header is still refused on every other route and socket', async () => {
  const res = answer();
  assert.equal(await door.handle({ method: 'GET', url: `/api/sessions?t=${TOKEN}`, headers: {} }, res), true);
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'token-scope');
  const res2 = answer();
  assert.equal(await door.handle({ method: 'GET', url: '/api/sessions', headers: { authorization: `Bearer ${TOKEN}` } }, res2), true);
  assert.equal(res2.status, 403);
  const s = socket();
  assert.equal(await door.upgrade({ url: `/ws/term?name=shop&t=${TOKEN}`, headers: {} }, s), true);
  assert.match(s.ended, /^HTTP\/1\.1 403/);
});
