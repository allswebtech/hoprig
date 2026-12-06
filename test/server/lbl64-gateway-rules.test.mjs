// LBL-64 (SETTINGS-16): the Add a gateway form (web/gatewaydefine.js) and the server's check (src/addons/gateways.mjs
// checkDefinition) read the name and short-name rules, and their words, from one module (src/addons/gatewayrules.mjs),
// which the dashboard serves as one file. A change there changes both; neither keeps a copy of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import '../chat/fakedom.mjs';
import { sandbox } from './helpers.mjs';

const box = sandbox('lbl64-rules');
test.after(() => box.cleanup());
globalThis.location ||= { hash: '', search: '', pathname: '/', hostname: '127.0.0.1', replace() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('LBL-64: the form and the server take the rules from one module, and keep no copy', async () => {
  const R = await import('../../src/addons/gatewayrules.mjs');
  for (const f of ['web/gatewaydefine.js', 'src/addons/gateways.mjs']) {
    const src = read(f);
    assert.match(src, /from '(\.\.\/src\/addons|\.)\/gatewayrules\.mjs'/, `${f} imports the rules`);
    assert.doesNotMatch(src, /const (ID_RE|TITLE_RE) = \//, `${f} keeps no rule of its own`);
    assert.doesNotMatch(src, /'up to 40 letters|'lower-case letters, digits and -, starting/, `${f} keeps no words of its own`);
  }
  const { resolveStatic } = await import('../../src/server/static.mjs');
  assert.equal(resolveStatic('/src/addons/gatewayrules.mjs'), fileURLToPath(new URL('../../src/addons/gatewayrules.mjs', import.meta.url)), 'the page can load it');
  assert.equal(resolveStatic('/src/addons/gateways.mjs'), null, 'and nothing else of the folder');
  assert.ok(R.ID_RE && R.TITLE_RE && R.ID_HINT && R.TITLE_HINT);
});

test('LBL-64: the form and the server agree on every name and short name', async () => {
  const { formProblems } = await import('../../web/gatewaydefine.js');
  const { checkDefinition } = await import('../../src/addons/gateways.mjs');
  const R = await import('../../src/addons/gatewayrules.mjs');
  const good = { id: 'relay', title: 'Relay', bin: '/made-up/relay', port: 20123, args: ['--port', 'PORT'] };
  const lookup = () => null;
  const cases = [
    ['id', 'relay-2', true], ['id', 'Relay', false], ['id', '2relay', false], ['id', 'r'.repeat(31), true], ['id', 'r'.repeat(32), false], ['id', '', false],
    ['title', 'Relé (local)', true], ['title', '+Relay', false], ['title', 'x'.repeat(40), true], ['title', 'x'.repeat(41), false], ['title', 'a/b', false],
  ];
  for (const [field, value, ok] of cases) {
    const d = { ...good, [field]: value };
    const page = formProblems(d).find((p) => p.field === field);
    const server = checkDefinition(d, { lookup, cfg: {} });
    const serverSays = server.field === field ? server : null;
    assert.equal(!page, ok, `the form: ${field} ${JSON.stringify(value)}`);
    assert.equal(!serverSays, ok, `the server: ${field} ${JSON.stringify(value)}`);
    if (!ok) assert.equal(page.hint, serverSays.hint, `the same words for ${field} ${JSON.stringify(value)}`);
    if (!ok) assert.equal(page.hint, field === 'id' ? R.ID_HINT : R.TITLE_HINT);
  }
});
