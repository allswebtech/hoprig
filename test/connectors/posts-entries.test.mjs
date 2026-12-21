// Posting to social networks (HG14): three catalog entries, AllsWeb Social (the authors' own service, optional),
// Zernio (the person's own API key) and Buffer (a sign-in), each for one project, never in a list unless searched for.
// Several accounts of one vendor can be linked under names the person gives; from the second one on, the card says
// in one line that the vendor's terms do not allow more accounts to get around a plan limit. Each entry's address is
// tested against a stand-in that answers its own published tools/list (fixtures/tools-list).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-posts');
test.after(() => box.cleanup());
const C = await import('../../src/connectors/catalog.mjs');
const { suggest } = await import('../../src/connectors/suggest.mjs');
const A = await import('../../src/connectors/accounts.mjs');
const { testAddress } = await import('../../src/connectors/client.mjs');
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { getDef } = await import('../../src/connectors/store.mjs');

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'tools-list');
const fixture = (id) => JSON.parse(fs.readFileSync(path.join(FIX, `${id}.json`), 'utf8'));
const POSTS = ['allsweb', 'zernio', 'buffer'];
const by = (id) => C.loadCatalog().entries.find((e) => e.id === id);

test('the three posting entries: each on its vendor\'s own address, read on 20 Dec 2026', () => {
  const all = by('allsweb');
  assert.deepEqual([all.url, all.needs, all.authors, all.domains], ['https://www.allsweb.com/api/social/mcp', 'signin', true, ['allsweb.com']], 'its own resource, which asks only the social scopes');
  const z = by('zernio');
  assert.deepEqual([z.url, z.needs, z.domains], ['https://mcp.zernio.com/v2/mcp', 'key', ['zernio.com']]);
  assert.deepEqual(z.secrets.map((s) => [s.name, s.header, s.prefix, s.where]), [['key', 'Authorization', 'Bearer ', 'https://zernio.com/dashboard/api-keys']], 'the person\'s own API key, as a Bearer header');
  const b = by('buffer');
  assert.deepEqual([b.url, b.needs, b.secrets, b.domains], ['https://mcp.buffer.com/mcp', 'signin', [], ['buffer.com']]);
  assert.match(b.caution, /every organization and channel/, 'Buffer\'s own page: no per-organization scoping');
  for (const id of POSTS) {
    const e = by(id);
    assert.deepEqual([e.kind, e.scope, e.signals, e.several, e.shown, e.reviewed], ['address', 'project', [], true, 'search', '2026-12-20'], id);
    assert.match(e.for, /post/i, `${id}: found by a search for posts`);
    assert.equal(e.authors === true, id === 'allsweb', `${id}: only AllsWeb is the authors' own`);
  }
  // The rules of the two new fields.
  const one = (x) => C.validateCatalog({ version: 1, entries: [{ ...by('zernio'), ...x }] }, { shipped: true }).join('\n');
  assert.equal(one({}), '');
  assert.match(one({ several: 'yes' }), /several is true or left out/);
  assert.match(one({ shown: 'always' }), /shown is "search" or left out/);
});

test('never in a list for a project that does not post: only a search finds them', () => {
  const plain = path.join(box.root, 'plain');
  fs.mkdirSync(plain, { recursive: true });
  const yours = { entries: [], note: null };
  const s = suggest(plain, { yours });
  const listed = [...s.fits, ...s.every, ...s.known].map((x) => x.id);
  for (const id of POSTS) assert.ok(!listed.includes(id), `${id} is not listed without a search`);
  assert.ok(listed.includes('plesk'), 'other entries stay in Well known');
  assert.deepEqual(suggest(plain, { yours, q: 'post' }).known.map((x) => x.id), POSTS);
  assert.deepEqual(suggest(plain, { yours, q: 'zernio' }).known.map((x) => [x.id, x.several, x.authors === true]), [['zernio', true, false]]);
  assert.deepEqual(suggest(null, { yours, q: 'allsweb' }).known.map((x) => [x.id, x.authors]), [['allsweb', true]]);
});

test('a second account of the same vendor: the next free name and the terms line; the first link has neither', () => {
  const z = by('zernio');
  const def = (name, url = z.url) => ({ name, kind: 'address', url });
  const free = () => null;
  assert.equal(A.linkOf(z, [], free), null, 'the first link: the entry\'s own name, no line');
  assert.equal(A.linkOf(by('github'), [def('github', 'https://api.githubcopilot.com/mcp/')], free), null, 'an entry linked once only');
  assert.deepEqual(A.linkOf(z, [def('zernio')], free), { name: 'zernio-2', terms: A.TERMS('Zernio') });
  assert.match(A.TERMS('Zernio'), /^Zernio's terms do not allow using more accounts to get around a plan limit/);
  // Any address on the vendor's own site counts, whatever it was named; a name in use is skipped.
  const taken = (n) => (['zernio-2', 'zernio-3'].includes(n) ? 'claude' : null);
  assert.deepEqual(A.linkOf(z, [def('brand-a'), def('other', 'https://mcp.buffer.com/mcp')], taken), { name: 'zernio-4', terms: A.TERMS('Zernio') });
  assert.equal(A.linkOf(z, [{ name: 'x', kind: 'program', command: 'zernio' }], free), null, 'a program is not the hosted server');
});

test('Review and Add: two Zernio accounts under his own names, the second with the terms line, keys apart', async () => {
  const proj = path.join(box.home, 'shop');
  fs.mkdirSync(proj, { recursive: true });
  const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {} };
  const f = connectorsFeature(ctx, {});
  const call = (method, url, body) => {
    const u = new URL(url, 'http://x');
    const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
    return r[2]({ headers: {}, body }, r[1].exec(u.pathname), u.searchParams);
  };
  const first = await call('POST', '/api/connectors/review', { from: 'catalog', id: 'zernio', project: proj });
  assert.deepEqual([first.cards[0].name, first.cards[0].terms, first.cards[0].several], ['zernio', undefined, true]);
  await call('POST', '/api/connectors/add', { review: first.review, card: 0, name: 'brand-a', scope: { project: proj }, secrets: { key: 'zk-' + 'first-account-1' } });
  assert.equal(getDef('brand-a').title, 'Zernio (brand-a)', 'the list tells two accounts apart by the name he gave');
  const second = await call('POST', '/api/connectors/review', { from: 'catalog', id: 'zernio', project: proj });
  assert.deepEqual([second.cards[0].name, second.cards[0].terms], ['zernio-2', A.TERMS('Zernio')]);
  await call('POST', '/api/connectors/add', { review: second.review, card: 0, name: 'zernio', scope: { project: proj }, secrets: { key: 'zk-' + 'second-account-2' } });
  assert.equal(getDef('zernio').title, 'Zernio', 'the entry\'s own name keeps its plain title');
  const { readSecrets } = await import('../../src/connectors/secrets.mjs');
  assert.deepEqual([readSecrets('brand-a').key, readSecrets('zernio').key], ['zk-' + 'first-account-1', 'zk-' + 'second-account-2'], 'each account its own key file');
  const s = await call('GET', `/api/connectors/suggest?project=${encodeURIComponent(proj)}&q=zernio`);
  assert.deepEqual(s.known.map((x) => [x.id, x.added, x.several]), [['zernio', true, true]], 'added, and another can still be added');
});

test('each entry\'s address against a stand-in of its own published tools/list: Test lists exactly those tools', async () => {
  for (const id of POSTS) {
    const fx = fixture(id);
    const e = by(id);
    assert.equal(fx.server, e.url, `${id}: the fixture is of the entry's own address`);
    assert.equal(fx.read, '2026-12-20');
    const names = fx.result.tools.map((t) => t.name);
    assert.equal(new Set(names).size, names.length, `${id}: each name once`);
    for (const t of fx.result.tools) {
      assert.match(t.name, /^[a-z][a-z0-9_]{1,63}$/, `${id}: ${t.name}`);
      assert.ok(typeof t.description === 'string' && t.description.length > 10, `${id}: ${t.name} says what it does`);
      assert.equal(t.inputSchema.type, 'object', `${id}: ${t.name}`);
      for (const r of t.inputSchema.required || []) assert.ok(r in t.inputSchema.properties, `${id}: ${t.name} requires ${r}, which it has`);
    }
    const fetchImpl = async (url, init) => {
      assert.equal(url, e.url);
      const m = JSON.parse(init.body);
      if (!init.headers.Authorization && !init.headers.authorization) return new Response('', { status: 401, headers: { 'www-authenticate': `Bearer resource_metadata="${new URL(e.url).origin}/.well-known/oauth-protected-resource"` } });
      if (m.id === undefined) return new Response(null, { status: 202 });
      const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: id, version: '1' } } : fx.result;
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const signedIn = await testAddress({ name: id, kind: 'address', url: e.url, transport: 'http', headers: { Authorization: 'Bearer ' + 'stand-in-sign-in' } }, { fetchImpl });
    assert.equal(signedIn.state, 'works', id);
    assert.deepEqual(signedIn.names.map((n) => n.name), names, id);
    assert.equal(signedIn.tools, names.length, id);
    const bare = await testAddress({ name: id, kind: 'address', url: e.url, transport: 'http', headers: {} }, { fetchImpl });
    assert.equal(bare.state, 'signin', `${id}: without a key or a sign-in it asks for one`);
  }
  assert.deepEqual(POSTS.map((id) => fixture(id).result.tools.length), [12, 31, 20], 'AllsWeb 12, Zernio 26 pinned and 5 of its own, Buffer 20');
});
