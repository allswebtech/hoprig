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
const { backTarget, onwardTarget, refusalText, NO_PASSWORD_WAY } = await import('../../web/login.js');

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

test('a back path whose dots fold into //host is no path of this dashboard: the dashboard opens', () => {
  for (const bad of ['/.//evil.example/x', '/a/..//evil.example', '/%2e//evil.example', '/./%2e//evil.example?y=1']) {
    assert.equal(backTarget(`?back=${encodeURIComponent(bad)}`, O), './', bad);
    assert.equal(onwardTarget(`?back=${encodeURIComponent(bad)}`, '#/settings', O), './#/settings', bad);
  }
  assert.equal(backTarget(`?back=${encodeURIComponent('/preview/./go/x')}`, O), '/preview/go/x', 'a dot that stays inside the dashboard still brings him back');
});

test('SETTINGS-20: after signing in, the page that was asked for: its #part comes along', () => {
  assert.equal(onwardTarget('', '#/settings/security', O), './#/settings/security');
  assert.equal(onwardTarget('', '#/chat/ab12', O), './#/chat/ab12');
  assert.equal(onwardTarget('?back=%2Fpreview%2Fgo%2Fx', '', O), '/preview/go/x');
  assert.equal(onwardTarget('', '', O), './');
  for (const bad of ['#link=abc', '#javascript:alert(1)', '#/a b', '#/<x>', `#/${'a'.repeat(3000)}`]) assert.equal(onwardTarget('', bad, O), './', bad);
});

test('SETTINGS-2: a wrong password says so in one short line, then the way in without it', () => {
  const said = refusalText(401, { error: 'Wrong password.' });
  assert.ok(said.startsWith('Wrong password. Forgot it? On the computer Hoprig runs on, type hoprig link'), said);
  assert.match(said, /on a device that is signed in, open Settings → Phones and press Connect a phone\.$/);
  assert.doesNotMatch(said, /Signed in on another device/);
  assert.ok(said.length <= 220, `${said.length} characters`);
  assert.equal(refusalText(500, {}), 'Signing in failed (500).');
});

test('SETTINGS-1: too many tries says when the password may be tried again, and the way in without it', () => {
  const now = new Date(2026, 11, 2, 17, 0, 10);
  const said = refusalText(429, { error: 'Too many tries. Wait 15 min.' }, 870, now);
  const at = new Date(2026, 11, 2, 17, 15).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  assert.equal(said, `Too many wrong passwords. Try again at ${at}. ${NO_PASSWORD_WAY}`);
  assert.match(refusalText(429, { error: 'Too many tries. Wait 15 min.' }), /^Too many tries\. Wait 15 min\. Forgot it\?/, 'without the time from the server, its own words');
});
