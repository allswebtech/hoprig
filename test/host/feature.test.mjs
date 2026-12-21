// The hosting routes on a real dashboard (src/host/feature.mjs) with a made-up panel: what is linked (no token), a change
// asked by a coding session through the assistant call that `hoprig mcp` makes, staged as ONE card on his page with the
// panel, the account, what changes and a danger; nothing reaches the panel before his yes; his yes runs it once; the
// journal says it and how to go back. Without a card the door refuses the route. Nothing real is touched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { TOKEN, startPanel } from './fakepanel.mjs';

const { httpClient } = await import('../../src/assistant/client.mjs');
const { checkRoute } = await import('../../src/assistant/door.mjs');
const { runConfirmed } = await import('../../src/assistant/confirmed.mjs');
const { saveLink } = await import('../../src/host/links.mjs');

function request(base, method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(new URL(p, base), { method, headers: { ...(data ? { 'Content-Type': 'application/json', Origin: base } : {}), ...headers } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(t); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, json, text: t });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function dashboard(t, host) {
  const box = sandbox('hostfeature');
  const work = path.join(box.root, 'work');
  fs.mkdirSync(path.join(work, 'projects'), { recursive: true });
  const { saveConfig } = await import('../../src/config.mjs');
  const { hashPassword } = await import('../../src/server/auth.mjs');
  const { createServer } = await import('../../src/server/server.mjs');
  const { stateDir } = await import('../../src/paths.mjs');
  saveConfig({ server: { backend: 'pty', roots: [work], passwordHash: await hashPassword('pw-for-tests') }, assistant: { enabled: true, level: 'ask' } });
  const app = createServer({ watch: false, dashboardFile: false, host, workspace: { dir: path.join(box.root, 'ws'), projectsDir: () => path.join(work, 'projects') } });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => { await app.close(); box.cleanup(); });
  const cookie = await new Promise((resolve) => {
    const req = http.request(new URL('/api/login', base), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base } }, (res) => resolve(res.headers['set-cookie'][0].split(';')[0]));
    req.end(JSON.stringify({ password: 'pw-for-tests' }));
  });
  // The client `hoprig mcp` uses (src/assistant/client.mjs), with the assistant's token file, as a coding session's server.
  const session = httpClient({ url: base, token: () => fs.readFileSync(path.join(stateDir(), 'assistant-token'), 'utf8').trim(), conversation: 'code-1' });
  const owner = (method, p, body) => request(base, method, p, { body, headers: { Cookie: cookie, Origin: base } });
  return { app, base, session, owner, core: () => app.features.find((f) => f.name === 'assistant').core };
}

test('a change asked by a coding session: one card on his page, nothing sent before his yes, run once on it, journaled', { timeout: 60_000 }, async (t) => {
  const p = await startPanel({ trusted: true });
  t.after(() => p.close());
  const d = await dashboard(t, { ca: p.ca, pollMs: 5, waitMs: 2000 });
  saveLink({ name: 'shop', panel: 'cpanel', host: '127.0.0.1', port: p.port, user: 'bob', pin: null, token: { name: 'mine', kind: 'full', expires: null, made: 'pasted' }, linked: 'x' }, TOKEN);

  // What is linked: no token, no password in the answer.
  const list = await d.owner('GET', '/api/host');
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.links.map((l) => [l.name, l.panel, l.user, l.token.kind]), [['shop', 'cpanel', 'bob', 'full']]);
  assert.ok(!list.text.includes(TOKEN));

  // The session finds the act and the link, as any session through hoprig mcp does.
  const found = await d.session.call('find_acts', { query: 'host subdomain', limit: 8 });
  assert.match(found.text, /host\.subdomain/, found.text);
  const panels = await d.session.call('find_acts', { query: 'hosting panels linked', limit: 8 });
  assert.match(panels.text, /host\.list/, panels.text);
  const look = await d.session.call('look', { facts: [{ id: 'host.list' }] });
  assert.match(look.text, /"shop"/, look.text);
  assert.ok(!look.text.includes(TOKEN));
  const r = await d.session.call('do_act', { act: 'host.subdomain', args: { target: 'shop', name: 'blog', domain: 'example.com' }, why: 'a blog for the shop' });
  const id = (/card (c_[0-9a-f]{12})/.exec(r.text) || [])[1];
  assert.ok(id, r.text);
  assert.equal(p.requests.length, 0, 'nothing reached the panel before his yes');

  const card = d.core().cards.get(id);
  assert.deepEqual(card.view.host.changes, ['Make the subdomain blog.example.com.']);
  assert.equal(card.view.host.question, 'Change cPanel account bob at 127.0.0.1?');
  assert.equal(card.view.host.danger, null);
  assert.ok(card.lines.includes(`On: cPanel account bob at 127.0.0.1:${p.port}`), card.lines.join('\n'));

  // Without his card, and with a card for other values, the door refuses the route.
  assert.throws(() => checkRoute('POST', '/api/host/shop/subdomain', { name: 'blog', domain: 'example.com' }, { config: () => ({}) }), (e) => e.status === 403);
  const other = { id: 'c_000000000000', tool: 'do_act', input: { act: 'host.subdomain', args: { target: 'shop', name: 'evil', domain: 'example.com' } } };
  assert.throws(() => runConfirmed(other, () => checkRoute('POST', '/api/host/shop/subdomain', { name: 'blog', domain: 'example.com' }, { config: () => ({}) })), (e) => e.status === 403);

  const yes = await d.owner('POST', `/api/assistant/cards/${id}/confirm`, {});
  assert.equal(yes.status, 200, yes.text);
  const sent = p.requests.filter((q) => q.method === 'POST');
  assert.deepEqual(sent.map((q) => [q.inAddress, q.form]), [['/execute/SubDomain/addsubdomain', { domain: 'blog', rootdomain: 'example.com' }]]);
  const again = await d.owner('POST', `/api/assistant/cards/${id}/confirm`, {});
  assert.notEqual(again.status, 200, 'a card runs once');
  assert.equal(p.requests.filter((q) => q.method === 'POST').length, 1);

  const j = await d.owner('GET', '/api/host/journal');
  assert.equal(j.json.entries[0].act, 'subdomain');
  assert.equal(j.json.entries[0].outcome, 'done');
  assert.match(j.json.entries[0].back, /Remove it in cPanel/);
});

test('a danger act says so on its card; a wrong field and a read-only token are refused by the route itself', { timeout: 60_000 }, async (t) => {
  const p = await startPanel({ trusted: true });
  t.after(() => p.close());
  const d = await dashboard(t, { ca: p.ca, pollMs: 5, waitMs: 2000 });
  saveLink({ name: 'shop', panel: 'cpanel', host: '127.0.0.1', port: p.port, user: 'bob', pin: null, token: { kind: 'full' }, linked: 'x' }, TOKEN);
  d.core().shown.add('code-1', { act: ['host.db-reset'], target: ['shop'] });
  const r = await d.session.call('do_act', { act: 'host.db-reset', args: { target: 'shop', user: 'bob_shop' } });
  const id = (/card (c_[0-9a-f]{12})/.exec(r.text) || [])[1];
  assert.ok(id, r.text);
  const card = d.core().cards.get(id);
  assert.match(card.view.host.danger, /cannot reach its database until its settings get the new password/);
  assert.ok(card.lines.some((l) => l.startsWith('Danger: ')));
  // A secret never goes through her: a password field is refused before any card.
  const pw = await d.session.call('do_act', { act: 'host.db-reset', args: { target: 'shop', user: 'bob_shop', password: 'x' } });
  assert.equal(pw.isError, true);
  // The route checks again: the owner's own press with a bad folder, and with a read-only token.
  const bad = await d.owner('POST', '/api/host/shop/docroot', { domain: 'a.example.com', dir: '../../etc' });
  assert.equal(bad.status, 400);
  saveLink({ name: 'look', panel: 'cpanel', host: '127.0.0.1', port: p.port, user: 'bob', pin: null, token: { kind: 'read-only' }, linked: 'x' }, TOKEN);
  const ro = await d.owner('POST', '/api/host/look/autossl', {});
  assert.equal(ro.status, 409);
  assert.match(ro.text, /read-only/);
  assert.equal(p.requests.length, 0, 'nothing reached the panel');
});
