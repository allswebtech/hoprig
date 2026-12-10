// A failed request answers the same status on both ways into the dashboard (src/server/server.mjs statusOf): the
// page's own request and Tia's in-process one (dispatch). An address part that does not decode (URIError) is the
// caller's mistake, 400, never 500; dispatch answered 500 for it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

sandbox('dispatch-urierror');
const { statusOf } = await import('../../src/server/server.mjs');

test('a URIError is 400, a status of its own stays, the rest is 500', () => {
  let uri;
  try {
    decodeURIComponent('%E0%A4%A');
  } catch (e) {
    uri = e;
  }
  assert.ok(uri instanceof URIError);
  assert.equal(statusOf(uri), 400);
  assert.equal(statusOf(Object.assign(new Error('x'), { status: 409 })), 409);
  assert.equal(statusOf(new TypeError('x')), 500);
});

test('the in-process dispatch and the http server take their status from the one rule', () => {
  const text = fs.readFileSync(new URL('../../src/server/server.mjs', import.meta.url), 'utf8');
  const dispatch = text.slice(text.indexOf('function dispatch('), text.indexOf('const server = http.createServer('));
  const http = text.slice(text.indexOf('const server = http.createServer('), text.indexOf('server.requestTimeout'));
  for (const [name, part] of [['dispatch', dispatch], ['http', http]]) {
    assert.ok(part.length > 100, name);
    assert.match(part, /\.catch\(\(e\) => \{\s*(?:const )?status = statusOf\(e\);/, name);
  }
});
