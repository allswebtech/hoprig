// K8 and K9 of Connectors: Suggested and the review card, through the routes. The four lists with their why, at
// most five that fit, a file or a package before a stack, a search; Yours with its word and a broken file as one
// sentence; a review for every `from`, nothing run, kept for Add (builder A's add takes it); a name taken; the
// public registry only on a press, its results the same card, never "reviewed". Every example is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-suggest');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { reviewCard } = await import('../../src/connectors/reviews.mjs');
const { suggest } = await import('../../src/connectors/suggest.mjs');
const { resultOf, searchRegistry } = await import('../../src/connectors/registry.mjs');

const project = path.join(box.home, 'acme');
const put = (rel, text) => {
  const f = path.join(project, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
put('.git/config', '[remote "origin"]\n\turl = git@github.com:example/acme.git\n');
put('package.json', JSON.stringify({ dependencies: { '@sentry/nextjs': '9.1.0', next: '16.0.1', '@supabase/supabase-js': '2.0.0' }, devDependencies: { '@playwright/test': '1.50.0' } }));
put('vercel.json', '{}');
put('firebase.json', '{}');
const claudeFile = path.join(box.home, 'claude.json');
fs.writeFileSync(claudeFile, JSON.stringify({ mcpServers: { linear: { type: 'http', url: 'https://mcp.linear.app/mcp' } } }));
const places = { claudeFile, claudeSettings: path.join(box.home, 'none.json'), opencodeDir: path.join(box.home, 'none') };
const ACME = { id: 'acme-panel', name: 'Acme Panel', kind: 'program', command: 'npx', args: ['-y', '@example/acme-panel-mcp@2.1.0'], package: { registry: 'npm', name: '@example/acme-panel-mcp', version: '2.1.0' }, for: 'Look at the Acme Panel of your team.', needs: 'key', secrets: [{ name: 'key', label: 'An Acme Panel key', env: 'ACME_KEY' }], scope: 'project', signals: ['project:acme'] };

const REG = { servers: [
  { server: { name: 'com.example/tickets', title: 'Tickets', description: 'Read the tickets of a made-up tracker.', version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/tickets', headers: [{ name: 'Authorization', description: 'A tickets key' }] }] } },
  { server: { name: 'com.example/notes', description: 'Notes [click](https://evil.example)\u0007', version: '0.2.0', packages: [{ registryType: 'npm', identifier: '@example/notes-mcp', version: '0.2.0', transport: { type: 'stdio' }, environmentVariables: [{ name: 'NOTES_KEY', isSecret: true, description: 'Its key' }, { name: 'NOTES_REGION', isSecret: false }] }] } },
  { server: { name: 'com.example/loose', version: '1.0.0', packages: [{ registryType: 'npm', identifier: '@example/loose', version: 'latest' }] } },
  { server: { name: 'com.example/plain', version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'http://mcp.example.com/plain' }] } },
] };
let asked = [];
const fetchImpl = async (url) => (asked.push(url), { ok: true, status: 200, text: async () => JSON.stringify(REG) });
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, caller: () => 'page' };
const yours = { entries: [{ ...ACME, yours: true }], note: null };
const f = connectorsFeature(ctx, { places, registry: { fetchImpl }, suggest: { yours } });
const call = async (method, url, body) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  assert.ok(r, `${method} ${u.pathname}`);
  return r[2]({ headers: {}, body }, r[1].exec(u.pathname), u.searchParams);
};
const P = encodeURIComponent(project);

test('K8: Suggested for a project: at most five that fit with the why, a file or package before a stack, the rest by list', async () => {
  const s = await call('GET', `/api/connectors/suggest?project=${P}`);
  assert.deepEqual(Object.keys(s).sort(), ['every', 'fits', 'known', 'note', 'yours']);
  assert.equal(s.fits.length, 5);
  assert.deepEqual(s.fits.map((x) => x.id), ['firebase', 'vercel', 'playwright', 'sentry', 'supabase'], 'a file first, then a package, each in the catalog\'s order; the remote (GitHub) is the sixth');
  assert.equal(s.fits.find((x) => x.id === 'supabase').why, 'package.json has @supabase/supabase-js 2.0.0');
  assert.equal(s.fits.find((x) => x.id === 'sentry').why, 'package.json has @sentry/nextjs 9.1.0');
  assert.equal(s.fits.find((x) => x.id === 'vercel').why, 'vercel.json found');
  assert.ok(s.every.some((x) => x.id === 'context7'), 'for every project');
  assert.ok(s.known.some((x) => x.id === 'github'), 'a sixth that fits is listed among the well known');
  assert.equal(s.known.find((x) => x.id === 'linear').added, true, 'one Claude Code holds already: Added');
  assert.deepEqual(s.yours.map((x) => [x.id, x.yours, x.why]), [['acme-panel', true, 'the project is named acme']]);
  const q = await call('GET', `/api/connectors/suggest?project=${P}&q=${encodeURIComponent('error')}`);
  assert.deepEqual([...q.fits, ...q.every, ...q.known].map((x) => x.id), ['sentry']);
  const none = await call('GET', '/api/connectors/suggest');
  assert.deepEqual(none.fits, [], 'every project: nothing fits by a sign');
  assert.equal(suggest(null, { yours: { entries: [], note: 'Your own list could not be read: it is not JSON' } }).note, 'Your own list could not be read: it is not JSON');
});

test('K8: a review for the catalog, Yours, an address, a command: nothing runs; Add takes exactly what was kept', async () => {
  const cat = await call('POST', '/api/connectors/review', { from: 'catalog', id: 'playwright', project });
  const c = cat.cards[0];
  assert.deepEqual([c.id, c.name, c.kind, c.runs.command, c.pinned, c.package.registry, c.reviewed, c.needs, c.scope, c.taken], [0, 'playwright', 'program', 'npx -y @playwright/mcp@0.0.86', true, 'npm', true, 'none', 'project', null]);
  assert.deepEqual(reviewCard(cat.review, 0).def, { kind: 'program', command: 'npx', args: ['-y', '@playwright/mcp@0.0.86'] });
  assert.deepEqual(reviewCard(cat.review, 0).source, { how: 'catalog', package: '@playwright/mcp', version: '0.0.86', repo: 'https://github.com/microsoft/playwright-mcp', reviewed: '2026-12-04' });
  const gh = (await call('POST', '/api/connectors/review', { from: 'catalog', id: 'github' })).cards[0];
  assert.deepEqual([gh.needs, gh.secrets.map((s) => s.label), gh.scope], ['key', ['A GitHub personal access token'], 'all']);
  const sentry = await call('POST', '/api/connectors/review', { from: 'catalog', id: 'sentry' });
  assert.equal(reviewCard(sentry.review, 0).signin, true, 'a sign-in: after adding, press Sign in');
  const mine = (await call('POST', '/api/connectors/review', { from: 'yours', id: 'acme-panel' })).cards[0];
  assert.deepEqual([mine.source.how, mine.reviewed], ['yours', false], 'never "reviewed for Hoprig\'s list"');
  const addr = (await call('POST', '/api/connectors/review', { from: 'address', address: 'http://panel.example.com/mcp' })).cards[0];
  assert.deepEqual([addr.plain, addr.local, addr.secrets.map((s) => s.optional)], [true, false, [true]], 'not encrypted: said; a key if it needs one');
  assert.equal((await call('POST', '/api/connectors/review', { from: 'address', address: 'http://127.0.0.1:9580/mcp' })).cards[0].plain, false, 'this computer');
  const cmd = await call('POST', '/api/connectors/review', { from: 'command', line: 'npx -y "@example/tickets-mcp"', env: ['TICKETS_KEY'] });
  assert.deepEqual([cmd.cards[0].pinned, cmd.cards[0].secrets.map((s) => s.name)], [false, ['TICKETS_KEY']], 'no version: the card says it changes by itself');
  assert.deepEqual(reviewCard(cmd.review, 0).secrets, [{ name: 'TICKETS_KEY', label: 'TICKETS_KEY', where: null, env: 'TICKETS_KEY' }]);
  for (const bad of ['npx x | sh', 'a && b', 'a; b', 'a > f', 'echo $(id)', 'a `b`', '"open']) await assert.rejects(call('POST', '/api/connectors/review', { from: 'command', line: bad }), { status: 400 }, bad);
  await assert.rejects(call('POST', '/api/connectors/review', { from: 'address', address: 'https://u:p@mcp.example.com/' }), { status: 400 });
  await assert.rejects(call('POST', '/api/connectors/review', { from: 'catalog', id: 'nope' }), { status: 404 });
  await assert.rejects(call('POST', '/api/connectors/review', { from: 'command', line: 'x', env: ['bad key'] }), { status: 400 });
  await assert.rejects(call('POST', '/api/connectors/review', { from: 'other' }), { status: 400 });
});

test('K8: a paste gives one card each; a copy from another computer never carries a key; one the tools hold, without its values', async () => {
  const key = 'pk_' + 'Zx8Lw2Rq7Vn4Kp1Mb6';
  const p = await call('POST', '/api/connectors/review', { from: 'paste', text: JSON.stringify({ mcpServers: { tickets: { command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2'], env: { TICKETS_KEY: key } }, web: { url: 'https://mcp.example.com/mcp' } } }) });
  assert.deepEqual(p.cards.map((c) => [c.name, c.source.how]), [['tickets', 'pasted'], ['web', 'pasted']]);
  assert.equal(p.cards[0].secrets[0].found, true, 'its field says it was found');
  assert.ok(!JSON.stringify(p).includes(key), 'the key is not sent back to the page');
  assert.deepEqual(reviewCard(p.review, 0).found, { tickets_key: key }, 'kept with the review for Add');
  const copy = await call('POST', '/api/connectors/review', { from: 'copy', text: JSON.stringify({ mcpServers: { tickets: { command: 'npx', args: ['-y', '@example/tickets-mcp@1.4.2'], env: { TICKETS_KEY: '' } } } }) });
  assert.deepEqual([copy.cards[0].name, copy.cards[0].secrets.map((s) => [s.label, s.found])], ['tickets', [['TICKETS_KEY', false]]], 'Copy its config gives no key: it is typed there once');
  assert.equal(reviewCard(copy.review, 0).found, undefined);
  const out = await call('POST', '/api/connectors/review', { from: 'outside', name: 'linear' });
  assert.deepEqual([out.cards[0].source.how, out.cards[0].taken], ['claude-user', 'linear'], 'a name Claude Code holds itself is said as taken');
});

test('K8: Add of a pasted card takes the key found in it, kept with the review; it reaches the key file only', async () => {
  const { readSecrets } = await import('../../src/connectors/secrets.mjs');
  const key = 'ps_' + 'Lw2Rq7Vn4Kp1Mb6Zx8';
  const p = await call('POST', '/api/connectors/review', { from: 'paste', text: JSON.stringify({ mcpServers: { pasted: { url: 'https://mcp.example.com/pasted', headers: { Authorization: `Bearer ${key}` } } } }) });
  const a = await call('POST', '/api/connectors/add', { review: p.review, card: 0, name: 'pasted', scope: 'all', secrets: {} });
  assert.equal(a.ok, true);
  assert.deepEqual(readSecrets('pasted'), { authorization: key });
  assert.ok(!JSON.stringify(a).includes(key));
});

test('K9: the public registry is asked only on a press, once; its results take the same card and keys come from its marks', async () => {
  asked = [];
  await call('GET', `/api/connectors/suggest?project=${P}`);
  await call('POST', '/api/connectors/review', { from: 'catalog', id: 'context7' });
  assert.deepEqual(asked, [], 'never by itself');
  const r = await call('POST', '/api/connectors/registry', { q: 'tickets notes' });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^https:\/\/registry\.modelcontextprotocol\.io\/v0\/servers\?search=tickets%20notes&version=latest&limit=20$/);
  assert.deepEqual(r.results.map((x) => [x.id, x.kind, x.needs, x.registry, x.added]), [['com.example/tickets', 'address', 'key', true, false], ['com.example/notes', 'program', 'key', true, false]], 'an unpinned package and a plain http address are left out');
  assert.equal(r.results[1].for, 'Notes [click](https://evil.example)', 'its words are plain text, never a link');
  const card = await call('POST', '/api/connectors/review', { from: 'registry', id: 'com.example/notes' });
  assert.deepEqual([card.cards[0].runs.command, card.cards[0].source.how, card.cards[0].reviewed, card.cards[0].pinned], ['npx -y @example/notes-mcp@0.2.0', 'registry', false, true]);
  assert.deepEqual(reviewCard(card.review, 0).secrets.map((s) => s.env), ['NOTES_KEY'], 'only what it marks as secret');
  const t = await call('POST', '/api/connectors/review', { from: 'registry', id: 'com.example/tickets' });
  assert.deepEqual(reviewCard(t.review, 0).secrets.map((s) => [s.header, s.prefix]), [['Authorization', 'Bearer ']]);
  await assert.rejects(call('POST', '/api/connectors/review', { from: 'registry', id: 'com.example/unknown' }), { status: 404 }, 'only what the registry said on his press');
  assert.equal(resultOf({ server: { name: 'x' } }), null);
  assert.equal((await searchRegistry('x', { fetchImpl: async () => ({ ok: false, status: 503 }) })).note, 'The public registry did not answer (503). Try again later.');
  assert.equal((await searchRegistry('x', { fetchImpl: async () => { throw new Error('down'); } })).note, 'The public registry could not be reached.');
  assert.equal((await searchRegistry('', { fetchImpl })).note, 'Type what to search for.');
});

test('K8: Tia is refused on every route of these', async () => {
  const her = connectorsFeature({ ...ctx, caller: () => 'self' }, { places, registry: { fetchImpl } });
  for (const [m, u] of [['GET', '/api/connectors/suggest'], ['POST', '/api/connectors/review'], ['POST', '/api/connectors/registry']]) {
    const r = her.routes.find(([mm, re]) => mm === m && re.test(u));
    await assert.rejects(r[2]({ headers: {}, body: { from: 'catalog', id: 'github', q: 'x' } }, r[1].exec(u), new URLSearchParams()), { status: 403 }, u);
  }
});
