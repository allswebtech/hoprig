// Panels as connectors (HG6): an entry whose host the person gives (his own panel), and the three entries for hosting
// panels. The shape holds to the catalog's rules: https only, the vendor's own site for the source and the docs, and an
// address checked before a card is made. The SixPanel entry is marked as the authors' own, fits only a project with a
// sixpanel.json, and is never one for every project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-panel');
test.after(() => box.cleanup());
const C = await import('../../src/connectors/catalog.mjs');
const { suggest } = await import('../../src/connectors/suggest.mjs');

const ENTRY = { id: 'own-panel', name: 'Own Panel', kind: 'address', host: 'yours', path: '/mcp', for: 'Deploy to the panel on your own server.', source: 'https://github.com/example/own-panel', docs: 'https://github.com/example/own-panel/docs', domains: ['github.com/example'], needs: 'code', secrets: [], scope: 'project', signals: ['has:panel.json'], reviewed: '2026-12-20' };
const one = (e, o = { shipped: true }) => C.validateCatalog({ version: 1, entries: [{ ...ENTRY, ...e }] }, o).join('\n');

test('an address whose host he gives: a path and no url; the source and the docs still on the vendor\'s own site', () => {
  assert.equal(one({}), '');
  assert.match(one({ url: 'https://panel.example.com/mcp' }), /host you give has "host": "yours" and a path/);
  assert.match(one({ path: 'mcp' }), /and a path/);
  assert.match(one({ path: '/mcp?x=1' }), /and a path/);
  assert.match(one({ host: 'mine' }), /and a path/);
  assert.match(one({ source: 'https://elsewhere.example.org/panel' }), /source is not on the vendor's own site/);
  assert.match(one({ docs: 'http://github.com/example/own-panel' }), /docs is an https address/);
  // A code is traded at the address he gives, so only such an entry may ask for one, and it names no key of its own.
  assert.match(one({ host: undefined, path: undefined, url: 'https://mcp.example.com/' }), /code is traded at the address you give/);
  assert.match(one({ secrets: [{ name: 'key', label: 'A key', header: 'Authorization', prefix: 'Bearer ' }] }), /no secrets/);
  assert.match(one({ needs: 'codes' }), /needs is "none", "key", "signin" or "code"/);
  assert.match(one({ authors: 'yes' }), /authors is true/);
  assert.match(one({ panel: 'cpanel' }), /panel is one Hoprig reads/);
});

test('the address he types: https only, a host name or an IP, nothing after ? or #; the entry\'s own path', () => {
  const e = { path: '/mcp' };
  assert.deepEqual(C.addressFor(e, 'panel.example.com'), { url: 'https://panel.example.com/mcp' });
  assert.deepEqual(C.addressFor(e, ' https://Panel.Example.com:8443 '), { url: 'https://panel.example.com:8443/mcp' });
  assert.deepEqual(C.addressFor(e, 'https://panel.example.com/mcp'), { url: 'https://panel.example.com/mcp' }, 'the whole address of its connector');
  assert.deepEqual(C.addressFor(e, 'https://203.0.113.7'), { url: 'https://203.0.113.7/mcp' });
  for (const [typed, said] of [['', /Type the address/], ['http://panel.example.com', /starts with https/], ['ftp://panel.example.com', /starts with https/],
    ['https://me:pw@panel.example.com', /no user name or password/], ['https://panel.example.com/?t=1', /after a \?/], ['panel example.com', /one word/],
    ['https://-bad-.example.com', /host name cannot be right/], ['https://panel_x.example.com', /host name cannot be right|not an address/], ['x'.repeat(301), /one word/]]) {
    const r = C.addressFor(e, typed);
    assert.equal(r.url, undefined, typed);
    assert.match(r.error, said, typed);
  }
});

test('the hosting entries: SixPanel as the authors\' own with a code, Plesk with a key, Hostinger with a sign-in', () => {
  const cat = C.loadCatalog();
  const by = (id) => cat.entries.find((e) => e.id === id);
  const six = by('sixpanel');
  assert.deepEqual([six.kind, six.host, six.path, six.needs, six.scope, six.authors, six.panel], ['address', 'yours', '/mcp', 'code', 'project', true, 'sixpanel']);
  assert.deepEqual(six.signals, ['has:sixpanel.json']);
  assert.deepEqual(six.secrets, []);
  const plesk = by('plesk');
  assert.equal(plesk.url, 'https://mcp.webpros.com/api/mcp', 'the address on Plesk\'s own page (WebPros Dashboard, read on 20 Dec 2026)');
  assert.deepEqual(plesk.secrets.map((s) => [s.header, s.prefix]), [['Authorization', 'Bearer ']]);
  assert.equal(by('hostinger').url, 'https://mcp.hostinger.com');
  assert.equal(by('hostinger').needs, 'signin', 'its hosted server takes only a sign-in');
  for (const e of [six, plesk, by('hostinger')]) {
    assert.equal(e.scope, 'project', `${e.id}: never one for every project`);
    assert.ok(e.signals.length <= 1, e.id);
  }
});

test('Suggested: SixPanel fits only where a sixpanel.json is; Plesk and Hostinger are found by search only', () => {
  const site = path.join(box.root, 'site');
  fs.mkdirSync(path.join(site, 'code', 'web'), { recursive: true });
  fs.writeFileSync(path.join(site, 'code', 'web', 'sixpanel.json'), '{"version":1}');
  const plain = path.join(box.root, 'plain');
  fs.mkdirSync(plain, { recursive: true });
  const yours = { entries: [], note: null };
  const fits = suggest(site, { yours }).fits;
  assert.deepEqual(fits.map((x) => [x.id, x.why]), [['sixpanel', 'code/web/sixpanel.json found']]);
  assert.equal(fits[0].authors, true, 'the row says it is the authors\' own');
  assert.equal(fits[0].needs, 'code');
  assert.equal(fits[0].host, 'yours');
  const none = suggest(plain, { yours });
  assert.deepEqual(none.fits, []);
  for (const id of ['sixpanel', 'plesk', 'hostinger']) assert.ok(!none.every.some((x) => x.id === id), `${id} is not for every project`);
  assert.deepEqual(suggest(plain, { yours, q: 'plesk' }).known.map((x) => x.id), ['plesk']);
  assert.deepEqual(suggest(plain, { yours, q: 'hostinger' }).known.map((x) => x.id), ['hostinger']);
});
