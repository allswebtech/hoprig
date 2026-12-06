// Skills → Tools: installing a tool a skill needs (rea for REA's skill) on a fresh computer. Two faults met there: npm's
// global folder belongs to the system (Node.js from a package or an image, a plain user), so `npm install --global` was
// refused and nothing showed; and the route answered only when the whole install had ended, so the page showed a
// pressed button and then a short toast. Now the command installs for this user where npm's own folder is not theirs
// (as the installer does with Hoprig itself), the route starts a job and answers at once, and the job says how far it
// is and, on a failure, why.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('skills-toolinstall');
test.after(() => box.cleanup());
const { checkTool, toolPrefix } = await import('../../src/skillhub/tools.mjs');
const { skillhubFeature } = await import('../../src/skillhub/feature.mjs');

const tool = { id: 'rea', bin: 'rea-standin-none', npm: 'rea-agents', versionArgs: ['--version'] };
const root = typeof process.getuid === 'function' && process.getuid() === 0;

/** A run that answers npm's questions: its global folder, and the newest version. */
const npmRun = (prefix) => async (argv) => {
  const a = argv.join(' ');
  if (a.includes('prefix -g')) return { ok: true, code: 0, stdout: `${prefix}\n`, stderr: '' };
  if (a.includes('view rea-agents version')) return { ok: true, code: 0, stdout: '7.0.0\n', stderr: '' };
  return { ok: true, code: 0, stdout: '', stderr: '' };
};

test('npm global folder of the system: the install goes to the user folder ~/.local, and the command shown says so', { skip: process.platform === 'win32' || root ? 'a folder only root may write is needed' : false }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-home-'));
  const system = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-sys-'));
  fs.mkdirSync(path.join(system, 'lib'));
  fs.chmodSync(path.join(system, 'lib'), 0o555);
  fs.chmodSync(system, 0o555);
  try {
    assert.equal(await toolPrefix({ run: npmRun(system), home }), path.join(home, '.local'));
    const c = await checkTool(tool, { run: npmRun(system), home });
    assert.deepEqual(c.command.slice(-4), ['--global', '--prefix', path.join(home, '.local'), 'rea-agents@7.0.0']);
    assert.match(c.commandText, /npm install --global --prefix ~\/\.local rea-agents@7\.0\.0$/);
    assert.ok(!c.commandText.includes(home), 'no full home path on the page');
  } finally {
    fs.chmodSync(system, 0o755);
    fs.chmodSync(path.join(system, 'lib'), 0o755);
    fs.rmSync(system, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('npm global folder this user may write: npm own global install, as before', { skip: process.platform === 'win32' }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-home-'));
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-own-'));
  try {
    assert.equal(await toolPrefix({ run: npmRun(own), home }), null);
    const c = await checkTool(tool, { run: npmRun(own), home });
    assert.deepEqual(c.command.slice(-2), ['--global', 'rea-agents@7.0.0']);
  } finally {
    fs.rmSync(own, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a tool installed into ~/.local/bin is seen as installed even when the dashboard PATH lacks that folder', { skip: process.platform === 'win32' }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-home-'));
  try {
    const bin = path.join(home, '.local', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, tool.bin), '#!/bin/sh\necho 7.0.0\n', { mode: 0o755 });
    const run = async (argv) => (argv[0].endsWith(tool.bin) ? { ok: true, code: 0, stdout: '7.0.0\n', stderr: '' } : npmRun('/nowhere-r32')(argv));
    const c = await checkTool(tool, { run, home });
    assert.equal(c.installed, true);
    assert.equal(c.version, '7.0.0');
    assert.equal(c.updateAvailable, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function harness(toolStream) {
  const sctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, notify: async () => ({ sent: false }) };
  const f = skillhubFeature(sctx, { toolRun: npmRun('/nowhere-r32'), toolStream });
  const call = async (method, p, body) => {
    const u = new URL(p, 'http://x');
    for (const [m, re, fn] of f.routes) {
      const match = re.exec(u.pathname);
      if (match && m === method) return fn(Object.assign(Readable.from([]), { body, headers: {} }), match, u.searchParams);
    }
    throw new Error(`no route ${method} ${p}`);
  };
  return call;
}

test('Install answers at once and the job says how far it is; a second press while it runs is refused', async () => {
  let end;
  const call = harness((argv, { onLine }) => new Promise((resolve) => {
    onLine('added 1 package in 3s');
    end = () => resolve({ ok: true, code: 0, output: '' });
  }));
  const r = await call('POST', '/api/skillhub/tools/rea/update', {});
  assert.equal(r.started, true, 'the route does not wait for npm');
  assert.match(r.command, /rea-agents@7\.0\.0/);
  const j = await call('GET', '/api/skillhub/tools/job');
  assert.equal(j.running, true);
  assert.equal(j.id, 'rea');
  assert.deepEqual(j.lines, ['added 1 package in 3s']);
  await assert.rejects(call('POST', '/api/skillhub/tools/rea/update', {}), (e) => e.status === 409);
  end();
  await new Promise((r2) => setTimeout(r2, 20));
  const done = await call('GET', '/api/skillhub/tools/job');
  assert.equal(done.running, false);
  assert.equal(done.ok, true);
  assert.equal(done.error, null);
});

test('a failed install names its cause from npm own words, not only that it did not work', async () => {
  const call = harness(async (argv, { onLine }) => {
    for (const l of ['npm error code EACCES', 'npm error syscall mkdir', 'npm error path /usr/local/lib/node_modules/rea-agents', 'npm error errno -13', 'npm error A complete log of this run can be found in: /x/y.log']) onLine(l);
    return { ok: false, code: 243, output: '' };
  });
  await call('POST', '/api/skillhub/tools/rea/update', {});
  await new Promise((r) => setTimeout(r, 20));
  const j = await call('GET', '/api/skillhub/tools/job');
  assert.equal(j.ok, false);
  assert.match(j.error, /may not write/);
  assert.match(j.error, /\/usr\/local\/lib\/node_modules/);
  const other = harness(async (argv, { onLine }) => {
    onLine('npm error 404 Not Found - GET https://registry.npmjs.org/rea-agents - Not found');
    onLine('npm error A complete log of this run can be found in: /x/y.log');
    return { ok: false, code: 1, output: '' };
  });
  await other('POST', '/api/skillhub/tools/rea/update', {});
  await new Promise((r) => setTimeout(r, 20));
  assert.match((await other('GET', '/api/skillhub/tools/job')).error, /answered 404/);
});

test('the page polls the job and keeps the result on the row: no short toast as the only word', () => {
  const src = fs.readFileSync(new URL('../../web/skillhub.js', import.meta.url), 'utf8');
  const part = src.slice(src.indexOf('async function paintTools('), src.indexOf('if (advanced.open) paintTools();'));
  assert.match(part, /\/api\/skillhub\/tools\/job/, 'the page follows the job');
  assert.ok(!/toast\(r\.ok \?/.test(part), 'the result is not only a toast');
});

// SKILLS-16: a failed download said "rea was not installed: 500 Internal Server Error - GET http://…tgz." and the fold
// ended with npm's log path under the full home folder. One plain sentence first; npm's lines keep the home as ~.
test('SKILLS-16: a failed download says it in one plain sentence; npm lines show the home as ~', async () => {
  const { failCause } = await import('../../src/skillhub/tools.mjs');
  const e500 = ['npm error code E500', 'npm error 500 Internal Server Error - GET http://127.0.0.1:1/rea-agents/-/rea-agents-1.2.0.tgz', 'npm error A complete log of this run can be found in: /x/y.log'];
  assert.equal(failCause(e500, 1, 'rea'), 'npm could not download rea (the server answered 500). Try again later.');
  assert.equal(failCause(['npm error code E404', 'npm error 404 Not Found - GET https://registry.npmjs.org/rea-agents - Not found'], 1, 'rea'), 'npm could not find rea on its registry (the server answered 404).');
  assert.equal(failCause(['npm error code ECONNREFUSED', 'npm error syscall connect'], 1, 'rea'), 'npm could not reach its registry, so rea was not installed. Check the connection and try again.');
  assert.equal(failCause(['npm error something odd happened.'], 1, 'rea'), 'rea was not installed: something odd happened.');
  assert.equal(failCause([], 7, 'rea'), 'rea was not installed: npm stopped (exit 7).');
  const call = harness(async (argv, { onLine }) => {
    for (const l of e500) onLine(l);
    onLine(`npm error A complete log of this run can be found in: ${path.join(os.homedir(), '.npm', '_logs', 'x-debug-0.log')}`);
    return { ok: false, code: 1, output: '' };
  });
  await call('POST', '/api/skillhub/tools/rea/update', {});
  await new Promise((r) => setTimeout(r, 20));
  const j = await call('GET', '/api/skillhub/tools/job');
  assert.equal(j.error, 'npm could not download rea (the server answered 500). Try again later.');
  assert.ok(!j.lines.join('\n').includes(os.homedir()), 'no full home folder in npm lines');
  assert.match(j.lines.at(-1), /found in: ~\/\.npm[\\/]_logs[\\/]x-debug-0\.log$/);
});

// SKILLS-17: each opening of the Advanced fold waited seconds on "Looking…": the route ran npm view and npm prefix -g
// every time. It answers from the last npm look at once; an older look is said (stale) and fresh=1 looks again.
test('SKILLS-17: the tools list answers from the last npm look; an old look is stale; fresh=1 looks again', async () => {
  let npmCalls = 0;
  let at = 1_000_000;
  const sctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {}, notify: async () => ({ sent: false }) };
  const run = async (argv) => {
    if (/\bnpm\b/.test(argv.join(' ')) && /view|prefix/.test(argv.join(' '))) npmCalls++;
    return npmRun('/nowhere-r32')(argv);
  };
  const f = skillhubFeature(sctx, { toolRun: run, now: () => at });
  const get = (q = '') => {
    const u = new URL(`/api/skillhub/tools${q}`, 'http://x');
    const [, re, fn] = f.routes.find(([m, re]) => m === 'GET' && re.test(u.pathname));
    return fn(Object.assign(Readable.from([]), { headers: {} }), re.exec(u.pathname), u.searchParams);
  };
  const first = await get();
  assert.ok(npmCalls > 0, 'the first opening asks npm');
  assert.equal(first.tools[0].latest, '7.0.0');
  assert.equal(first.stale, false);
  const n = npmCalls;
  const again = await get();
  assert.equal(npmCalls, n, 'a second opening asks npm nothing');
  assert.equal(again.tools[0].latest, '7.0.0');
  at += 2 * 3600_000;
  const old = await get();
  assert.equal(npmCalls, n, 'an old look still answers at once');
  assert.equal(old.stale, true, 'and says it is old, so the page asks again');
  const fresh = await get('?fresh=1');
  assert.ok(npmCalls > n, 'fresh=1 asks npm again');
  assert.equal(fresh.stale, false);
});

// SKILLS-2: with no skill installed the panel listed rea "Not installed · needed by reverse-engineer-anything", which
// was false. Each tool says whether a skill installed here (for you, or in the project asked for) uses it.
test('SKILLS-2: a tool is needed only when a skill that uses it is installed', async () => {
  const call = harness(async () => ({ ok: true, code: 0, output: '' }));
  assert.equal((await call('GET', '/api/skillhub/tools')).tools.find((t) => t.id === 'rea').needed, false, 'no skill uses it');
  const dir = path.join(box.claude, 'skills', 'reverse-engineer-anything');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: reverse-engineer-anything\ndescription: x\n---\n');
  try {
    assert.equal((await call('GET', '/api/skillhub/tools')).tools.find((t) => t.id === 'rea').needed, true, 'its skill is installed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
