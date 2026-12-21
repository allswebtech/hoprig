// Telling cPanel from WHM from neither, what a token may do, a token made from one login, and the key folder the
// token is kept in (src/host/probe.mjs, token.mjs, links.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { probeAddress, probeToken, kindOfPage } from '../../src/host/probe.mjs';
import { makeToken, tokenKind, whmKind } from '../../src/host/token.mjs';
import { getLink, hostKeyDir, listLinks, nameFor, readKey, removeLink, saveLink } from '../../src/host/links.mjs';
import { TOKEN, startPanel } from './fakepanel.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-probe-')));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the front page and the port tell cPanel from WHM from neither', () => {
  assert.equal(kindOfPage({ body: '<title>WHM Login</title>' }, 443), 'whm');
  assert.equal(kindOfPage({ body: '<title>cPanel Login</title>' }, 443), 'cpanel');
  assert.equal(kindOfPage({ server: 'cpsrvd/11.140', body: '' }, 2087), 'whm');
  assert.equal(kindOfPage({ server: 'cpsrvd/11.140', body: '' }, 2083), 'cpanel');
  assert.equal(kindOfPage({ server: 'nginx', body: '<title>Welcome</title>' }, 443), 'neither');
});

test('the probe finds the panel, says neither for another server, and sends no key', async () => {
  const cp = await startPanel({ trusted: true });
  const whm = await startPanel({ panel: 'whm', user: 'root' });
  const other = http.createServer((q, s) => s.end('<title>Welcome</title>'));
  try {
    const a = await probeAddress({ host: '127.0.0.1', port: cp.port }, { ca: cp.ca });
    assert.equal(a.found[0].kind, 'cpanel');
    assert.equal(a.found[0].cert.trusted, true);
    const b = await probeAddress({ host: '127.0.0.1', port: whm.port });
    assert.equal(b.found[0].kind, 'whm');
    assert.equal(b.found[0].cert.trusted, false, 'self-signed: the probe says so');
    assert.equal(b.found[0].cert.fingerprint, whm.fingerprint);
    assert.ok([...cp.requests, ...whm.requests].every((r) => r.auth === null), 'no key went with the probe');
    await new Promise((r) => other.listen(0, '127.0.0.1', r));
    await assert.rejects(probeAddress({ host: '127.0.0.1', port: other.address().port }, { timeoutMs: 2000 }), (e) => ['not-https', 'line'].includes(e.code));
  } finally {
    await cp.close();
    await whm.close();
    other.close();
  }
});

test('a cPanel token\'s kind: by its name, by being the only one, or by all of them agreeing', () => {
  const ro = { name: 'a', readonly: 1, has_full_access: 1, features: [], expires_at: 100 };
  const full = { name: 'b', readonly: 0, has_full_access: 1, features: [] };
  const lim = { name: 'c', has_full_access: 0, features: ['filemanager'] };
  assert.equal(tokenKind([ro, full], 'a').kind, 'read-only');
  assert.equal(tokenKind([ro, full], 'a').expires, 100);
  assert.equal(tokenKind([full]).kind, 'full');
  assert.deepEqual(tokenKind([lim]).features, ['filemanager']);
  assert.equal(tokenKind([ro, { ...ro, name: 'd' }]).kind, 'read-only');
  assert.equal(tokenKind([ro, full]).kind, 'unknown');
  assert.equal(tokenKind([full], 'not-there').kind, 'unknown', 'a name not in the list is not guessed from the others');
  assert.equal(whmKind([{ all: 1, 'list-accts': 1 }], null).kind, 'full');
  assert.deepEqual(whmKind([{ all: 0, 'list-accts': 1, 'acct-summary': 1 }], null).features, ['acct-summary', 'list-accts']);
  assert.equal(whmKind(null, { t: { acls: { 'list-accts': 1 }, expires_at: 5 } }, 't').expires, 5);
});

test('a token\'s probe proves the panel and reads the account; a wrong token is refused with the next step', async () => {
  const p = await startPanel({ trusted: true, answers: { 'token-list': [{ name: 'hoprig-x', readonly: 1, has_full_access: 1, features: [] }] } });
  const link = { panel: 'cpanel', user: 'bob', host: '127.0.0.1', port: p.port };
  try {
    const r = await probeToken(link, TOKEN, { ca: p.ca });
    assert.equal(r.panel, 'cpanel');
    assert.equal(r.account.domain, 'example.com');
    assert.equal(r.token.kind, 'read-only');
    assert.equal(r.webapps, true);
    await assert.rejects(probeToken(link, `${TOKEN}X`, { ca: p.ca }), (e) => e.code === 'token-refused' && /Manage API Tokens/.test(e.message) && !e.message.includes(TOKEN));
  } finally {
    await p.close();
  }
  const w = await startPanel({ panel: 'whm', user: 'root', trusted: true });
  try {
    const r = await probeToken({ panel: 'whm', user: 'root', host: '127.0.0.1', port: w.port }, TOKEN, { ca: w.ca });
    assert.equal(r.version, '11.88.0.9999');
    assert.equal(r.token.kind, 'limited');
  } finally {
    await w.close();
  }
});

test('a token made from one login is read-only, ends after 90 days, and the password goes only to that call', async () => {
  const pw = ['pass', 'word-1'].join('');
  const p = await startPanel({ trusted: true, password: pw });
  const link = { panel: 'cpanel', user: 'bob', host: '127.0.0.1', port: p.port };
  try {
    const now = Date.UTC(2026, 11, 20);
    const t = await makeToken(link, pw, { now, ca: p.ca });
    assert.equal(t.kind, 'read-only');
    assert.equal(t.token, 'example-sensitive-value', 'the spec\'s answer, as the made-up panel gives it');
    assert.match(t.name, /^hoprig-20261220-[0-9a-f]{6}$/);
    const q = p.requests.at(-1);
    assert.equal(q.path, '/execute/Tokens/create_full_access');
    assert.deepEqual({ readonly: q.query.readonly, expires_at: q.query.expires_at }, { readonly: '1', expires_at: String(now / 1000 + 90 * 86400) });
    assert.equal(p.requests.length, 1);
    await assert.rejects(makeToken(link, 'wrong', { ca: p.ca }), (e) => e.code === 'login-refused' && /two-factor/.test(e.message) && !e.message.includes('wrong'));
    await assert.rejects(makeToken({ ...link, panel: 'whm' }, pw), /cPanel only/);
  } finally {
    await p.close();
  }
});

test('the key folder: the token in its own file of mode 600, the list without it; removing takes both', () => {
  assert.equal(nameFor('CP.Example.com'), 'cp-example-com');
  assert.equal(nameFor('--'), 'panel');
  assert.equal(nameFor('203.0.113.9'), '203-0-113-9');
  const link = { name: 'cp-example-com', panel: 'cpanel', host: 'cp.example.com', port: 2083, user: 'bob', pin: null, token: { kind: 'read-only' } };
  saveLink(link, TOKEN);
  assert.equal(hostKeyDir(), path.join(tmp, 'config', 'host'));
  assert.equal(readKey('cp-example-com'), TOKEN);
  assert.deepEqual(getLink('cp-example-com'), link);
  assert.ok(!fs.readFileSync(path.join(hostKeyDir(), 'links.json'), 'utf8').includes(TOKEN), 'the list holds no token');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(hostKeyDir(), 'cp-example-com.env')).mode & 0o777, 0o600);
  saveLink({ ...link, user: 'carol' }, TOKEN);
  assert.equal(listLinks().length, 1, 'the same name replaces');
  assert.throws(() => saveLink({ ...link, name: 'x' }, 'a\nb'), /one line/);
  assert.equal(removeLink('cp-example-com'), true);
  assert.equal(readKey('cp-example-com'), null);
  assert.deepEqual(listLinks(), []);
  assert.throws(() => readKey('../x') ?? saveLink({ ...link, name: '../x' }, TOKEN), /a link name/);
});
