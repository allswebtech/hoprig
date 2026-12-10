// oomkeep 1: one program ended by the out-of-memory killer does not stop the whole dashboard. The unit says
// OOMPolicy=continue and gives the dashboard a low score; every program it starts is raised back to the score of an
// ordinary program (src/server/service/oomscore.mjs). Nothing here reads or changes a real service.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { refreshFiles } from '../../src/keeper/keep.mjs';
import { serviceFiles } from '../../src/server/service/index.mjs';
import * as systemd from '../../src/server/service/systemd.mjs';
import { CHILD_SCORE, DASHBOARD_SCORE, atScore, childScore } from '../../src/server/service/oomscore.mjs';

const made = [];
test.after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const OPTS = { node: '/opt/n/bin/node', bin: '/app/bin/hoprig.mjs', env: { PATH: '/opt/n/bin:/usr/bin' }, locales: null }; // seal: a value no program is started with

test('oomkeep 1: the unit keeps running when one program is ended for lack of memory, the dashboard last', () => {
  const u = systemd.unitText(OPTS);
  assert.match(u, /^OOMPolicy=continue$/m, 'systemd stops the whole unit by default (OOMPolicy=stop)');
  assert.match(u, /^OOMScoreAdjust=100$/m);
  assert.match(u, /^Environment=HOPRIG_CHILD_OOM_SCORE=200$/m, 'what the programs it starts get');
  assert.equal(DASHBOARD_SCORE, 100);
  assert.ok(CHILD_SCORE > DASHBOARD_SCORE, 'the programs it starts are chosen before the dashboard');
  const svc = u.indexOf('[Service]');
  assert.ok(u.indexOf('OOMPolicy=') > svc && u.indexOf('OOMScoreAdjust=') > svc, 'both belong in [Service]');
  assert.ok(u.indexOf('OOMPolicy=') > u.indexOf('\nRestart='), 'outside the carried variables, which the keeper takes from the file there');
});

test('oomkeep 1: an existing install gets the new lines at its next start, and systemd reads them again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oom-unit-'));
  made.push(dir);
  const env = { XDG_CONFIG_HOME: dir };
  const unitFile = path.join(dir, 'systemd', 'user', 'hoprig.service');
  fs.mkdirSync(path.dirname(unitFile), { recursive: true });
  // The unit an older version wrote: the same, without the two lines, with the PATH of the shell it was installed from.
  const old = systemd.unitText({ ...OPTS, env: { PATH: '/install/bin' } }).replace(/^(OOM|Environment=HOPRIG_CHILD).*\n/gm, ''); // seal: a value no program is started with
  assert.doesNotMatch(old, /OOM/);
  fs.writeFileSync(unitFile, old);
  fs.writeFileSync(path.join(dir, 'systemd', 'user', 'hoprig-keep.service'), systemd.keepUnitText({ ...OPTS, env: { PATH: '/install/bin' } })); // seal: a value no program is started with
  let reloads = 0;
  const written = await refreshFiles({ files: () => serviceFiles('linux', { env, node: OPTS.node, bin: OPTS.bin }), reload: async () => reloads++ });
  assert.deepEqual(written.map((f) => path.basename(f)), ['hoprig.service']);
  assert.equal(reloads, 1, 'systemctl --user daemon-reload');
  const now = fs.readFileSync(unitFile, 'utf8');
  assert.match(now, /^OOMPolicy=continue$/m);
  assert.match(now, /^OOMScoreAdjust=100$/m);
  assert.match(now, /^Environment=HOPRIG_CHILD_OOM_SCORE=200$/m);
  assert.match(now, /^Environment="PATH=\/install\/bin"$/m, 'the PATH of the install stays');
  assert.deepEqual(await refreshFiles({ files: () => serviceFiles('linux', { env, node: OPTS.node, bin: OPTS.bin }), reload: async () => reloads++ }), [], 'once');
});

test('oomkeep 1: a program is started at the child score and the dashboard goes back to its own', () => {
  const writes = [];
  const s = childScore({ platform: 'linux', read: () => '100\n', write: (v) => writes.push(Number(v)) });
  assert.equal(s.own, 100);
  assert.equal(s.around(() => (writes.push('spawn'), 7)), 7);
  assert.deepEqual(writes, [200, 'spawn', 100]);
  writes.length = 0;
  assert.throws(() => s.around(() => { throw new Error('no such program'); }));
  assert.deepEqual(writes, [200, 100], 'also when the start fails');
});

test('oomkeep 1: nothing is changed where the dashboard is not below the child score, or not on Linux', () => {
  for (const [platform, own] of [['linux', '200'], ['linux', '500'], ['darwin', '100'], ['win32', '100']]) {
    const writes = [];
    const s = childScore({ platform, read: () => own, write: (v) => writes.push(v) });
    s.around(() => {});
    assert.deepEqual(writes, [], `${platform} ${own}`);
    assert.equal(s.active(), false);
  }
  const unreadable = childScore({ platform: 'linux', read: () => { throw new Error('EACCES'); }, write: () => assert.fail('no write') });
  unreadable.around(() => {});
  assert.equal(unreadable.active(), false);
});

test('oomkeep 1: a score that cannot be set back stops the raising, so the dashboard never stays above', () => {
  const writes = [];
  let refuse = false;
  const s = childScore({ platform: 'linux', read: () => '100', write: (v) => { if (refuse && Number(v) === 100) throw new Error('EACCES'); writes.push(Number(v)); } });
  refuse = true;
  s.around(() => {});
  assert.equal(s.active(), false);
  s.around(() => {});
  assert.deepEqual(writes, [200], 'no second raise');
});

// The real thing, in a node process of its own: its score is raised by 1 for its children (a raise is always allowed,
// and going back down to where it was is too), and a child it starts with spawn() gets it.
const realOom = process.platform === 'linux' && fs.existsSync('/proc/self/oom_score_adj') ? false : 'Linux only';
const run = (code) =>
  new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (err += d));
    c.on('error', reject);
    c.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err || `exit ${code}`))));
  });

test('oomkeep 1: for real, a child of spawn() and of the terminal module starts above, the dashboard stays', { skip: realOom }, async () => {
  const mod = JSON.stringify(new URL('../../src/server/service/oomscore.mjs', import.meta.url).href);
  const pty = JSON.stringify(new URL('../../src/server/backends/nodepty.mjs', import.meta.url).href);
  const out = await run(`
    import fs from 'node:fs';
    import { spawn } from 'node:child_process';
    const { keepChildrenAbove } = await import(${mod});
    const { ptySpawn, nodePty } = await import(${pty});
    const own = Number(fs.readFileSync('/proc/self/oom_score_adj', 'utf8'));
    if (own >= 1000) { console.log(JSON.stringify({ skip: true })); process.exit(0); }
    keepChildrenAbove({ child: own + 1 });
    const read = "process.stdout.write(require('fs').readFileSync('/proc/self/oom_score_adj','utf8').trim())";
    const viaSpawn = await new Promise((r) => { const c = spawn(process.execPath, ['-e', read]); let o = ''; c.stdout.on('data', (d) => (o += d)); c.on('close', () => r(o)); });
    let viaPty = null;
    if (nodePty) viaPty = await new Promise((r) => { const p = ptySpawn(process.execPath, ['-e', read], { cols: 80, rows: 5 }); let o = ''; p.onData((d) => (o += d)); p.onExit(() => r(o.trim())); });
    console.log(JSON.stringify({ own, after: Number(fs.readFileSync('/proc/self/oom_score_adj', 'utf8')), viaSpawn: Number(viaSpawn), viaPty: viaPty === null ? null : Number(viaPty) }));
  `);
  const r = JSON.parse(out.trim().split('\n').pop());
  if (r.skip) return;
  assert.equal(r.viaSpawn, r.own + 1, 'spawn, execFile and the like');
  if (r.viaPty !== null) assert.equal(r.viaPty, r.own + 1, 'the built-in terminals (node-pty)');
  assert.equal(r.after, r.own, 'the dashboard is back at its own score');
});

// gwmend: the gateway every session goes through keeps the dashboard's own score; builds and dev servers are picked first.
test('gwmend: for real, a start inside keepOwnScore keeps the dashboard score, the next one is raised again', { skip: realOom }, async () => {
  const mod = JSON.stringify(new URL('../../src/server/service/oomscore.mjs', import.meta.url).href);
  const out = await run(`
    import fs from 'node:fs';
    import { spawn } from 'node:child_process';
    const { keepChildrenAbove, keepOwnScore } = await import(${mod});
    const own = Number(fs.readFileSync('/proc/self/oom_score_adj', 'utf8'));
    if (own >= 1000) { console.log(JSON.stringify({ skip: true })); process.exit(0); }
    keepChildrenAbove({ child: own + 1 });
    const read = "process.stdout.write(require('fs').readFileSync('/proc/self/oom_score_adj','utf8').trim())";
    const score = (c) => new Promise((r) => { let o = ''; c.stdout.on('data', (d) => (o += d)); c.on('close', () => r(Number(o))); });
    const kept = await score(keepOwnScore(() => spawn(process.execPath, ['-e', read])));
    const raised = await score(spawn(process.execPath, ['-e', read]));
    console.log(JSON.stringify({ own, kept, raised }));
  `);
  const r = JSON.parse(out.trim().split('\n').pop());
  if (r.skip) return;
  assert.equal(r.kept, r.own, 'the gateway: as the dashboard');
  assert.equal(r.raised, r.own + 1, 'any other program: raised as before');
});

test('gwmend: the gateway add-on starts its program inside keepOwnScore', () => {
  const src = fs.readFileSync(new URL('../../src/addons/localgateway.mjs', import.meta.url), 'utf8');
  assert.match(src, /import \{[^}]*\bkeepOwnScore\b[^}]*\} from '\.\.\/server\/service\/oomscore\.mjs'/);
  // Also the start once more without a scope (scopes.mjs startInScope): it goes through the same function.
  assert.match(src, /const spawnOne = \(p, more\) => \(marker\s*\? spawn\([^\n]*\n\s*: spawn\(/, 'one function for both kinds of start');
  // `lower`: started from a chat's scope or from inside the dashboard's own unit (scopes.mjs fromDashboardUnit).
  assert.match(src, /const lower = Boolean\(chat\) \|\| fromDashboardUnit\(\);/);
  assert.match(src, /const child = await startInScope\(plan, \(p, more = \[\]\) => keepOwnScore\(\(\) => \(lower && p\.plain \? atScore\(DASHBOARD_SCORE, \(\) => spawnOne\(p, more\)\) : spawnOne\(p, more\)\)\)\);/, 'both ways of its start are inside');
});

test('cliscope: atScore lowers the own score for the start and goes back; nothing where it is not above, or not Linux', () => {
  const writes = [];
  assert.equal(atScore(DASHBOARD_SCORE, () => (writes.push('spawn'), 7), { platform: 'linux', read: () => '200\n', write: (v) => writes.push(Number(v)) }), 7);
  assert.deepEqual(writes, [100, 'spawn', 200]);
  writes.length = 0;
  assert.throws(() => atScore(DASHBOARD_SCORE, () => { throw new Error('no such program'); }, { platform: 'linux', read: () => '200', write: (v) => writes.push(Number(v)) }));
  assert.deepEqual(writes, [100, 200], 'also when the start fails');
  for (const [platform, own] of [['linux', '100'], ['linux', '0'], ['darwin', '200'], ['win32', '200']]) {
    let ran = 0;
    atScore(DASHBOARD_SCORE, () => ran++, { platform, read: () => own, write: () => assert.fail(`no write: ${platform} ${own}`) });
    assert.equal(ran, 1);
  }
  let ran = 0;
  atScore(DASHBOARD_SCORE, () => ran++, { platform: 'linux', read: () => { throw new Error('EACCES'); }, write: () => assert.fail('no write') });
  atScore(DASHBOARD_SCORE, () => ran++, { platform: 'linux', read: () => '200', write: () => { throw new Error('EACCES'); } });
  assert.equal(ran, 2, 'a score that cannot be read or lowered: the start as it is');
});

// The case of a chat: its programs run at CHILD_SCORE above the unit's score and may go back down to it.
test('cliscope: for real, a process raised above its score starts a child at the lower score and stays where it was', { skip: realOom }, async () => {
  const mod = JSON.stringify(new URL('../../src/server/service/oomscore.mjs', import.meta.url).href);
  const out = await run(`
    import fs from 'node:fs';
    import { spawn } from 'node:child_process';
    const { atScore } = await import(${mod});
    const own = Number(fs.readFileSync('/proc/self/oom_score_adj', 'utf8'));
    if (own >= 1000) { console.log(JSON.stringify({ skip: true })); process.exit(0); }
    fs.writeFileSync('/proc/self/oom_score_adj', String(own + 1));
    const read = "process.stdout.write(require('fs').readFileSync('/proc/self/oom_score_adj','utf8').trim())";
    const score = (c) => new Promise((r) => { let o = ''; c.stdout.on('data', (d) => (o += d)); c.on('close', () => r(Number(o))); });
    const lowered = await score(atScore(own, () => spawn(process.execPath, ['-e', read])));
    console.log(JSON.stringify({ own, lowered, after: Number(fs.readFileSync('/proc/self/oom_score_adj', 'utf8')) }));
  `);
  const r = JSON.parse(out.trim().split('\n').pop());
  if (r.skip) return;
  assert.equal(r.lowered, r.own, 'the child: at the lower score');
  assert.equal(r.after, r.own + 1, 'the process itself: back where it was');
});
