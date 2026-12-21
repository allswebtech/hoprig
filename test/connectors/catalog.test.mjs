// K8 of Connectors: the catalog as data, from two sources. The shipped one holds to its rules (https only, a program
// pinned to an exact version, the address, source and docs on the vendor's own site, a reviewed day); the person's
// own list ("Yours", a made-up Acme Panel) is read from the AI brain or the config folder, never written, and a
// broken one is one sentence, never a throw.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-catalog');
test.after(() => box.cleanup());
const C = await import('../../src/connectors/catalog.mjs');

const ACME = { id: 'acme-panel', name: 'Acme Panel', kind: 'program', command: 'npx', args: ['-y', '@example/acme-panel-mcp@2.1.0'], package: { registry: 'npm', name: '@example/acme-panel-mcp', version: '2.1.0' }, for: 'Look at the Acme Panel of your team.', needs: 'key', secrets: [{ name: 'key', label: 'An Acme Panel key', env: 'ACME_KEY' }], scope: 'project', signals: ['project:acme', 'remote:git.example.com'] };

test('K8: the shipped catalog is whole: eighteen entries, each pinned, each on its vendor\'s own site', () => {
  const cat = C.loadCatalog();
  assert.deepEqual(C.validateCatalog(cat, { shipped: true }), []);
  assert.deepEqual(cat.entries.map((e) => e.id), ['github', 'playwright', 'context7', 'sentry', 'supabase', 'firebase', 'dart', 'figma', 'vercel', 'cloudflare', 'stripe', 'linear', 'sixpanel', 'plesk', 'hostinger', 'allsweb', 'zernio', 'buffer']);
  for (const e of cat.entries) {
    if (e.kind === 'address' && e.host !== 'yours') assert.match(e.url, /^https:\/\//, e.id);
    if (e.package) assert.ok(e.args.includes(`${e.package.name}@${e.package.version}`), e.id);
    assert.ok(!JSON.stringify(e.args || []).includes('@latest'), `${e.id}: never the newest by itself`);
  }
});

test('K8: the rules catch each kind of wrong entry', () => {
  const one = (e, o) => C.validateCatalog({ version: 1, entries: [{ ...ACME, ...e }] }, o).join('\n');
  assert.equal(one({}), '');
  assert.match(one({ args: ['-y', '@example/acme-panel-mcp@latest'], package: { registry: 'npm', name: '@example/acme-panel-mcp', version: 'latest' } }), /exact version/);
  assert.match(one({ args: ['-y', '@example/acme-panel-mcp@2.2.0'] }), /takes exactly the package's version/);
  assert.match(one({ kind: 'address', url: 'http://panel.example.com/mcp', command: undefined, args: undefined, package: undefined, secrets: [] , needs: 'none'}), /https address/);
  assert.equal(one({ kind: 'address', url: 'http://127.0.0.1:9000/mcp', command: undefined, args: undefined, package: undefined, secrets: [], needs: 'none' }), '', 'one\'s own list may name a program on this computer\'s own address');
  assert.match(one({ signals: ['artifact:apk'] }), /not one Hoprig reads/);
  assert.match(one({ id: 'Acme' }), /id is a-z/);
  assert.match(one({ needs: 'key', secrets: [] }), /names one secret/);
  assert.match(one({}, { shipped: true }), /source is an https address/);
  assert.match(one({ source: 'https://github.com/example/acme', docs: 'https://acme.example.com/docs', domains: ['acme.example.com'], reviewed: '2026-12-04' }, { shipped: true }), /source is not on the vendor's own site/);
  assert.deepEqual(C.validateCatalog(null), ['the list needs "version": 1 and an "entries" array']);
  for (const s of ['remote:github.com', 'has:supabase/config.toml', 'project:acme', 'npm:@sentry/nextjs', 'stack:web-ui', 'always']) assert.ok(C.validConnectorSignal(s), s);
  for (const s of ['has:../x', 'remote:', 'file:docker', 'npm:', 'nope']) assert.ok(!C.validConnectorSignal(s), s);
  assert.ok(C.onDomains('https://github.com/microsoft/playwright-mcp', ['github.com/microsoft']));
  assert.ok(!C.onDomains('https://github.com/someone/playwright-mcp', ['github.com/microsoft']));
  assert.ok(C.onDomains('https://mcp.sentry.dev/mcp', ['sentry.dev']));
  assert.ok(!C.onDomains('https://sentry.dev.example.com/mcp', ['sentry.dev']));
});

test('K8: Yours is read from the AI brain, else the config folder; never written; a broken file is one sentence', () => {
  const brain = path.join(box.workspace, 'ai_brain');
  const cfg = path.join(box.root, 'config');
  const put = (dir, v) => {
    fs.mkdirSync(path.join(dir, 'connectors'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'connectors', 'catalog.json'), typeof v === 'string' ? v : JSON.stringify(v));
  };
  assert.deepEqual(C.loadYours({ brain: path.join(box.root, 'no-brain'), config: cfg }).entries, [], 'none: an empty list, no note');
  put(cfg, { version: 1, entries: [ACME] });
  const fromCfg = C.loadYours({ brain: path.join(box.root, 'no-brain'), config: cfg });
  assert.deepEqual([fromCfg.entries.map((e) => [e.id, e.yours]), fromCfg.note], [[['acme-panel', true]], null]);
  fs.mkdirSync(brain, { recursive: true });
  assert.equal(C.yoursFile({ brain, config: cfg }), path.join(brain, 'connectors', 'catalog.json'), 'with a brain, its list is the one');
  put(brain, '{ broken');
  const broken = C.loadYours({ brain, config: cfg });
  assert.deepEqual(broken.entries, []);
  assert.match(broken.note, /^Your own list could not be read: it is not JSON/);
  put(brain, { version: 1, entries: [{ ...ACME, kind: 'other' }] });
  assert.equal(C.loadYours({ brain, config: cfg }).note, 'Your own list could not be read: entry 1 (acme-panel): kind is "address" or "program" (and 1 more)', 'the first fault, and how many more');
  const before = fs.readFileSync(path.join(brain, 'connectors', 'catalog.json'), 'utf8');
  C.loadYours({ brain, config: cfg });
  assert.equal(fs.readFileSync(path.join(brain, 'connectors', 'catalog.json'), 'utf8'), before, 'never written');
});
