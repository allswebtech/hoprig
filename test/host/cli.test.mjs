// `hoprig host` (src/host/cli.mjs) against a made-up panel: link with the certificate pinned after it is shown, a
// token pasted or made from one password, never printed; linking refused in a coding tool's shell; list, look, probe
// and unlink in plain words and in JSON.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { USAGE, main } from '../../src/host/cli.mjs';
import { hostKeyDir, readKey } from '../../src/host/links.mjs';
import { TOKEN, startPanel } from './fakepanel.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-cli-')));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const NOW = Date.UTC(2026, 11, 20);

/** A run of main with a terminal of the test's own: answers in order, or the input when there is no terminal. */
async function run(args, { answers = [], tty = true, env = {}, input = '' } = {}) {
  const out = [];
  const err = [];
  const asked = [];
  const q = [...answers];
  const io = {
    out: (s) => out.push(s), err: (s) => err.push(s), env, now: () => NOW, tty, net: {},
    ask: async (s) => (asked.push(s), q.shift() ?? null), askHidden: async (s) => (asked.push(s), q.shift() ?? null), readInput: async () => input,
  };
  const code = await main(args, io);
  return { code, out: out.join('\n'), err: err.join('\n'), asked };
}

test('a self-signed panel: the first link shows its fingerprint and sends nothing; with --pin it links, the token never printed', async () => {
  const p = await startPanel({ answers: { 'token-list': [{ name: 'mine', readonly: 1, has_full_access: 1, features: [], expires_at: NOW / 1000 + 86400 * 30 }] } });
  const addr = `127.0.0.1:${p.port}`;
  try {
    const first = await run(['host', 'link', addr].slice(1), { answers: ['bob', TOKEN] });
    assert.equal(first.code, 1);
    assert.match(first.err, /not trusted: it is self-signed/);
    assert.ok(first.err.includes(p.fingerprint));
    assert.ok(first.err.includes(`hoprig host link ${addr} --pin ${p.fingerprint}`));
    assert.deepEqual(first.asked, [], 'nothing was asked before the certificate was confirmed');
    assert.ok(p.requests.every((r) => r.auth === null), 'no key was sent');
    const wrong = await run(['link', addr, '--pin', 'ab'.repeat(32)], { answers: ['bob', TOKEN] });
    assert.match(wrong.err, /not the fingerprint/);
    const ok = await run(['link', addr, '--pin', p.fingerprint.toLowerCase()], { answers: ['bob', TOKEN] });
    assert.equal(ok.code, 0, ok.err);
    assert.match(ok.out, /^Linked 127-0-0-1: cPanel account username, example\.com, at 127\.0\.0\.1:\d+ \(its certificate pinned\)\./);
    assert.match(ok.out, /Token: read-only: it can look, never change; ends 2027-01-19\./);
    assert.ok(!(ok.out + ok.err).includes(TOKEN), 'the token is never printed');
    assert.equal(readKey('127-0-0-1'), TOKEN);
    const list = await run(['list']);
    assert.match(list.out, /127-0-0-1\s+cPanel\s+bob\s+127\.0\.0\.1:\d+ \(pinned\)\s+read-only, ends 2027-01-19/);
    const json = JSON.parse((await run(['list', '--json'])).out);
    assert.equal(json[0].fingerprint, p.fingerprint);
    assert.ok(!JSON.stringify(json).includes(TOKEN));
    const look = await run(['look', '127-0-0-1']);
    assert.equal(look.code, 0, look.err);
    assert.match(look.out, /^127-0-0-1: cPanel account bob at 127\.0\.0\.1:\d+ \(token read-only, ends 2027-01-19\)\n {2}Domains {4}example\.com; /);
    assert.match(look.out, /\n {2}Cron {7}1 job: /);
    const lj = JSON.parse((await run(['look', '127-0-0-1', 'example.com', '--json'])).out);
    assert.equal(lj.link.name, '127-0-0-1');
    assert.equal(lj.rows.length, 10);
    assert.ok(!JSON.stringify(lj).includes(TOKEN));
    const un = await run(['unlink', '127-0-0-1']);
    assert.match(un.out, /still works on the panel until it ends or is revoked: cPanel » Security » Manage API Tokens/);
    assert.equal(readKey('127-0-0-1'), null);
    assert.match((await run(['look', '127-0-0-1'])).err, /no link named 127-0-0-1/);
  } finally {
    await p.close();
  }
});

test('Enter at the token question: one password makes a read-only token that ends in 90 days; no password is kept', async () => {
  const pw = ['pass', 'word-2'].join('');
  const p = await startPanel({ password: pw, answers: { 'make-token': { token: TOKEN, create_time: 1 } } });
  try {
    const r = await run(['link', `127.0.0.1:${p.port}`, '--user', 'bob', '--name', 'shop', '--pin', p.fingerprint], { answers: ['', pw] });
    assert.equal(r.code, 0, r.err);
    assert.match(r.asked[0], /press Enter to sign in once/);
    assert.match(r.asked[1], /Password of bob \(it is not shown and not kept\)/);
    assert.match(r.out, /read-only: it can look, never change; made by Hoprig; ends 2027-03-20\./);
    const made = p.requests.find((q) => q.path === '/execute/Tokens/create_full_access');
    assert.equal(made.query.readonly, '1');
    assert.match(made.auth, /^Basic /);
    assert.ok(p.requests.filter((q) => q.auth?.startsWith('Basic ')).length === 1, 'the password went to that one call');
    const kept = fs.readdirSync(hostKeyDir()).map((f) => fs.readFileSync(path.join(hostKeyDir(), f), 'utf8')).join('\n');
    assert.ok(!kept.includes(pw), 'no password in the key folder');
    assert.equal(readKey('shop'), TOKEN);
    assert.ok(!(r.out + r.err).includes(TOKEN), 'the made token is never printed');
  } finally {
    await p.close();
    await run(['unlink', 'shop']);
  }
});

test('the made token takes the command clock, not the computer clock: the same end on a later day', async () => {
  const pw = ['pass', 'word-2'].join('');
  const p = await startPanel({ password: pw, answers: { 'make-token': { token: TOKEN, create_time: 1 } } });
  const real = Date.now;
  Date.now = () => NOW + 400 * 86_400_000;
  try {
    const r = await run(['link', `127.0.0.1:${p.port}`, '--user', 'bob', '--name', 'later', '--pin', p.fingerprint], { answers: ['', pw] });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /ends 2027-03-20\./);
    const made = p.requests.find((q) => q.path === '/execute/Tokens/create_full_access');
    assert.match(made.query.name, /^hoprig-20261220-/);
    assert.equal(Number(made.query.expires_at), NOW / 1000 + 90 * 86_400);
  } finally {
    Date.now = real;
    await p.close();
    await run(['unlink', 'later']);
  }
});

test('in a coding tool\'s shell linking is refused; without a terminal the token comes from the input', async () => {
  const p = await startPanel();
  try {
    const r = await run(['link', `127.0.0.1:${p.port}`, '--user', 'bob', '--pin', p.fingerprint], { env: { CLAUDECODE: '1' }, answers: [TOKEN] });
    assert.equal(r.code, 1);
    assert.match(r.err, /run hoprig host link in your own terminal, not in a session/);
    assert.deepEqual(r.asked, []);
    const pipedInTool = await run(['link', `127.0.0.1:${p.port}`, '--user', 'bob', '--pin', p.fingerprint], { env: { OPENCODE: '1' }, tty: false, input: TOKEN });
    assert.match(pipedInTool.err, /run hoprig host link in your own terminal/, 'a token on the input of a session\'s shell is refused too');
    const piped = await run(['link', `127.0.0.1:${p.port}`, '--user', 'bob', '--pin', p.fingerprint, '--name', 'piped'], { tty: false, input: `${TOKEN}\n` });
    assert.equal(piped.code, 0, piped.err);
    assert.equal(readKey('piped'), TOKEN);
    const noUser = await run(['link', `127.0.0.1:${p.port}`, '--pin', p.fingerprint], { tty: false, input: TOKEN });
    assert.match(noUser.err, /--user <name>/);
    const bad = await run(['link', `127.0.0.1:${p.port}`, '--user', 'bob', '--pin', p.fingerprint, '--name', 'nope'], { tty: false, input: 'wrong' });
    assert.match(bad.err, /cPanel refused the token/);
    assert.match((await run(['look', 'nope'])).err, /no link named nope/, 'a refused token is not kept');
  } finally {
    await p.close();
    await run(['unlink', 'piped']);
  }
});

test('a WHM link: the server and its accounts, one account inside; probe tells WHM by its page', async () => {
  const p = await startPanel({ panel: 'whm', user: 'root' });
  const addr = `127.0.0.1:${p.port}`;
  try {
    const pr = await run(['probe', addr]);
    assert.match(pr.out, /^127\.0\.0\.1:\d+: WHM \(cpsrvd\/11\.140\.0\.5\)\n {2}certificate: not trusted, it is self-signed/);
    const prj = JSON.parse((await run(['probe', addr, '--json'])).out);
    assert.equal(prj.found[0].kind, 'whm');
    const asCp = await run(['link', addr, '--user', 'root', '--pin', p.fingerprint], { answers: [TOKEN] });
    assert.equal(asCp.code, 0, `${asCp.err}: a WHM-only port links as WHM`);
    assert.match(asCp.out, /^Linked whm-127-0-0-1: WHM 11\.88\.0\.9999 as root at /);
    const look = await run(['look', 'whm-127-0-0-1']);
    assert.match(look.out, /\n {2}Server {4}hostname\.example\.com, cPanel & WHM 11\.88\.0\.9999\n {2}Accounts {2}1\n {4}username\s+example\.com/);
    const inside = await run(['look', 'whm-127-0-0-1', 'example.com']);
    assert.equal(inside.code, 0, inside.err);
    assert.match(inside.out, /^whm-127-0-0-1: account username \(example\.com\) on WHM/);
  } finally {
    await p.close();
    await run(['unlink', 'whm-127-0-0-1']);
  }
});

test('words it does not know print the usage; an address that is not https is refused', async () => {
  const r = await run(['nothing']);
  assert.equal(r.code, 2);
  assert.equal(r.err, USAGE);
  assert.equal((await run(['look'])).code, 2);
  assert.equal((await run(['link', 'x.com', '--bogus'])).code, 2);
  assert.match((await run(['link', 'http://x.com'])).err, /HTTPS only/);
  assert.match((await run(['link', 'x.com', '--name', 'Bad Name'])).err, /a link name is/);
});
