// The sign-in page brings a person back to where a sign-in was asked for (a preview's Open link opened without one):
// only to a path of this dashboard, never to another site from the address (web/login.js backTarget).
import assert from 'node:assert/strict';
import test from 'node:test';

// Just what web/login.js touches when it loads.
const el = () => ({ textContent: '', classList: { remove() {} }, replaceWith() {}, addEventListener() {}, querySelector: () => ({}) });
globalThis.document = { title: '', getElementById: el, createElement: el };
globalThis.window = { addEventListener() {} };
globalThis.location = { protocol: 'http:', hostname: 'localhost', hash: '', search: '', pathname: '/login', origin: 'http://localhost:7433', replace() {} };
globalThis.history = { replaceState() {} };
globalThis.fetch = async () => ({ json: async () => ({ authed: false }) });
const { backTarget } = await import('../../web/login.js');

const O = 'https://dash.example.test';
test('back to a path of this dashboard after signing in; anything else goes to the dashboard', () => {
  assert.equal(backTarget('?back=%2Fpreview%2Fgo%2Fab12-l', O), '/preview/go/ab12-l');
  assert.equal(backTarget('?back=/preview/go/x?y=1', O), '/preview/go/x?y=1');
  assert.equal(backTarget('', O), './');
  for (const bad of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', '/%5Cevil', 'javascript:alert(1)', 'preview/go/x', '/ x', '/\tx']) {
    const t = backTarget(`?back=${encodeURIComponent(bad)}`, O);
    assert.ok(t === './' || (t.startsWith('/') && !t.startsWith('//') && new URL(t, O).origin === O), `${bad} -> ${t}`);
  }
  assert.equal(backTarget(`?back=${encodeURIComponent('//evil.example/x')}`, O), './');
  assert.equal(backTarget(`?back=${encodeURIComponent('/\\evil.example')}`, O), './');
});
