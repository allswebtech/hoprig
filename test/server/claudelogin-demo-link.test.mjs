// P1 of the round of 16 Dec 2026 (walk F25): the demo's Sign in (Claude Code's `claude auth login`, on Home and on
// Providers) ended at once with "Claude Code stopped before the sign-in finished. Use the terminal instead.", because
// the demo's stand-in for Claude Code answered only `setup-token`. A real install was checked on a test computer (a
// fresh home, Claude Code 2.1.348, no account): the sheet showed its link within 2 s. Now the stand-in answers
// `auth login` the way that Claude Code does, so the demo shows the real path, and a made-up code signs it in.
// The sheet says "Use the terminal instead" once: the server's sentence loses those words where the link is drawn.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

// As in demo-signin.test.mjs: a connection to the shipped gateway's port is sent to a closed port instead.
const { SHIPPED } = await import('../../src/addons/gateways.mjs');
const shippedPort = SHIPPED[0].port;
const closedPort = await new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const connect = net.connect;
net.connect = function (...a) {
  const o = a[0] && typeof a[0] === 'object' ? a[0] : null;
  const port = Number(o ? o.port : a[0]);
  if (port === shippedPort) return connect.call(this, { ...o, host: '127.0.0.1', port: closedPort }, ...a.slice(1));
  return connect.apply(this, a);
};
test.after(() => { net.connect = connect; });

const skip = process.platform === 'win32' && 'the demo sessions run through a POSIX shell, and the sign-in helper is a shell script';

test('P1: the demo Sign in shows a link, takes a made-up code, and Providers then shows the provider signed in', { timeout: 120_000, skip }, async () => {
  sandbox('claudelogin-demo-link');
  delete process.env.HOPRIG_TEST_SIGNIN;
  const { main } = await import('../../src/demo/index.mjs');
  const hooks = { onReady: (i) => (hooks.info = i) };
  assert.equal(await main(['--no-open', '--quiet'], hooks), null);
  try {
    const { url, link } = hooks.info;
    const first = await fetch(`${url}/api/login/link`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify({ token: link.split('#link=')[1] }) });
    assert.equal(first.status, 200);
    const auth = { Cookie: first.headers.get('set-cookie').split(';')[0], 'Content-Type': 'application/json', Origin: url };
    const call = async (p, body) => {
      const r = await fetch(`${url}${p}`, body ? { method: 'POST', headers: auth, body: JSON.stringify(body) } : { headers: auth });
      return { status: r.status, json: await r.json() };
    };
    const pro = async () => (await call('/api/accounts')).json.accounts.find((a) => a.name === 'pro');
    assert.equal((await pro()).signedIn, false, 'not signed in before');

    const started = await call('/api/accounts/claude-login/start', {});
    assert.equal(started.status, 200, JSON.stringify(started.json));
    assert.equal(started.json.state, 'link');
    // The test's request comes from this computer: the stand-in gave its BROWSER the link back to this computer.
    assert.equal(started.json.way, 'local');
    assert.equal(new URL(started.json.url).searchParams.get('redirect_uri'), 'http://localhost:54545/callback');
    assert.match(started.json.codeUrl, /^https:\/\/claude\.ai\/oauth\/authorize\?/, 'the link that ends with a code, as printed');

    const bad = await call('/api/accounts/claude-login/code', { code: 'expired#code' });
    assert.equal(bad.status, 400, 'a refused code ends the sign-in with its sentence');
    assert.match(bad.json.error, /The code was not accepted/);

    assert.equal((await call('/api/accounts/claude-login/start', {})).json.state, 'link', 'a new start after a refused code');
    const done = await call('/api/accounts/claude-login/code', { code: 'demo#made-up-code' });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.state, 'done');
    assert.equal(done.json.plan, 'pro');
    assert.deepEqual((await call('/api/accounts/claude-login/account?fresh=1')).json, { loggedIn: true, plan: 'pro', email: 'demo@example.invalid', org: 'Example' });
    assert.equal((await pro()).signedIn, true, 'the provider that uses the stored sign-in is signed in now');
  } finally {
    await hooks.stop?.();
  }
});

test('P1: the stand-in still says what it does not answer', { skip }, async () => {
  const { execFileSync } = await import('node:child_process');
  let out = '';
  try {
    execFileSync(process.execPath, [new URL('../../src/demo/signin.mjs', import.meta.url).pathname, 'auth', 'status'], { encoding: 'utf8' });
  } catch (e) {
    out = e.stdout;
    assert.equal(e.status, 2);
  }
  assert.equal(out, 'fake claude: only setup-token and auth login\n');
});

test('P1: "Use the terminal instead" is said once in the sign-in sheets', async () => {
  // The function as the page has it (the page modules need a whole document to load; it needs none).
  const src = fs.readFileSync(new URL('../../web/subsignin.js', import.meta.url), 'utf8');
  const words = /^const TERMINAL_WORDS = .*$/m.exec(src)[0];
  const fn = /^export function oneTerminal\(e\) \{[\s\S]*?^\}$/m.exec(src)[0].replace(/^export /, '');
  const oneTerminal = new Function(`${words}\n${fn}\nreturn oneTerminal;`)();
  assert.equal(oneTerminal('Claude Code stopped before the sign-in finished. Use the terminal instead.'), 'Claude Code stopped before the sign-in finished.');
  assert.equal(oneTerminal('The sign-in was stopped. Start again.'), 'The sign-in was stopped. Start again.');
  const e = Object.assign(new Error('Claude Code showed no sign-in link. Use the terminal instead.'), { status: 502, data: { code: 'x' } });
  const kept = oneTerminal(e);
  assert.equal(kept.message, 'Claude Code showed no sign-in link.');
  assert.deepEqual([kept.status, kept.data], [502, { code: 'x' }]);
  const plain = new Error('Cancelled');
  assert.equal(oneTerminal(plain), plain);
  // Every error box of the Claude Code sheet stands above its "Not working? Use the terminal instead" link.
  const sheet = fs.readFileSync(new URL('../../web/claudelogin.js', import.meta.url), 'utf8');
  const boxes = sheet.match(/errorBox\((?:oneTerminal\([^)]*\)|[^)]*)\)/g);
  assert.deepEqual(boxes.sort(), ['errorBox(err)', 'errorBox(oneTerminal(e))', 'errorBox(oneTerminal(message))'], 'the code step keeps the code error as it is (it has no terminal words)');
});
