// GOLIVE-7: a running check can be stopped: Stop on its card (POST /api/ship/p/<name>/stopcheck) or Ctrl+C on the
// command line ends its command with its whole process group, runs no next command, and keeps the run as not counted
// (neither a pass nor a fail), stopped by you; Work → Activity says so.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempShip } from './helpers.mjs';

const t = tempShip('ship-stopcheck');
test.after(() => t.cleanup());
const { runCheck, readChecks, stopCheck, verdict } = await import('../../src/ship/check.mjs');
const { allow } = await import('../../src/ship/allow.mjs');
const { readCheck } = await import('../../src/ship/project.mjs');
const { putTogether } = await import('../../src/ship/together.mjs');
const { shipFeature } = await import('../../src/ship/feature.mjs');
const { main } = await import('../../src/ship/cli.mjs');
const idle = () => ({ over: false, why: null });
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const POSIX = { skip: process.platform === 'win32' && 'a process group is a POSIX thing' };

const shop = path.join(t.projects, 'shop');
const pids = path.join(t.root, 'pids.txt');
const second = path.join(t.root, 'second.txt');
// The first command starts a helper in its own process group and both wait; the second must never run after a stop.
const slow = `const { spawn } = require('node:child_process'); const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); require('node:fs').writeFileSync(${JSON.stringify(pids)}, process.pid + ' ' + c.pid); setInterval(() => {}, 1000);`;
t.repo(shop, { 'project.json': JSON.stringify({ check: [{ run: ['node', '-e', slow], minutes: 2 }, { run: ['node', '-e', `require('node:fs').writeFileSync(${JSON.stringify(second)}, 'ran')`], minutes: 1 }] }) });
t.branch(shop, 'work/menu', { 'menu.txt': 'menu\n' }, 'A menu');
allow(shop, 'check', readCheck(shop).check);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function started() {
  for (let i = 0; i < 200 && !fs.existsSync(pids); i++) await sleep(50);
  const [cmd, helper] = fs.readFileSync(pids, 'utf8').split(' ').map(Number);
  return { cmd, helper };
}
const activity = () => {
  try {
    return fs.readFileSync(path.join(process.env.HOPRIG_STATE_DIR, 'automation.log'), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x));
  } catch {
    return [];
  }
};

test('GOLIVE-7: stopCheck ends the running command with its group, runs no next one, and keeps the run as stopped by you', POSIX, async () => {
  fs.rmSync(pids, { force: true });
  const r = await putTogether(shop, { name: 'one', branches: ['work/menu'] });
  assert.equal(stopCheck(r.id), false, 'nothing runs yet: nothing to stop');
  const going = runCheck(shop, r.dir, { busy: idle, together: r.id, label: 'one (shop)' });
  const { cmd, helper } = await started();
  assert.equal(stopCheck('f'.repeat(20)), false, 'another put-together: not this check');
  assert.equal(stopCheck(r.id), true);
  const rec = await going;
  for (let i = 0; i < 40 && (alive(cmd) || alive(helper)); i++) await sleep(50);
  assert.equal(alive(cmd), false, 'the command ended');
  assert.equal(alive(helper), false, 'what it started in its group ended too');
  assert.equal(fs.existsSync(second), false, 'the next command did not run');
  const run = rec.runs.at(-1);
  assert.equal(run.ok, null);
  assert.equal(run.notCounted, 'you stopped it');
  assert.equal(run.commands[0].ended, 'stopped by you');
  const v = verdict(readChecks(rec.tree));
  assert.deepEqual([v.state, v.passed, v.failed, v.notCounted], ['none', 0, 0, 'you stopped it'], 'neither a pass nor a fail');
  assert.equal(stopCheck(r.id), false, 'it has ended: nothing to stop');
});

test('GOLIVE-7: the route stops the check this dashboard runs, says when none runs, and Work → Activity has the stop', POSIX, async () => {
  fs.rmSync(pids, { force: true });
  const ctx = { config: () => ({}), caller: () => 'page', readJson: async (req) => req.body, backend: { list: async () => [] } };
  const f = shipFeature(ctx, { projectsDir: () => t.projects, busy: idle });
  const call = (method, p, body) => {
    const [, re, handler] = f.routes.find(([m, re]) => m === method && re.test(p));
    return handler({ method, url: p, headers: { host: '127.0.0.1' }, body }, re.exec(p));
  };
  const tg = await call('POST', '/api/ship/p/shop/together', { name: 'two', branches: ['work/menu'] });
  await assert.rejects(call('POST', '/api/ship/p/shop/stopcheck', { id: tg.id }), (e) => e.status === 409 && e.details.code === 'not-running' && e.message === 'no check of two runs in this dashboard now');
  await assert.rejects(call('POST', '/api/ship/p/shop/stopcheck', { id: tg.id, more: 1 }), (e) => e.status === 400);
  const going = call('POST', '/api/ship/p/shop/check', { id: tg.id });
  await started();
  const v = await call('GET', '/api/ship/p/shop');
  const card = v.togethers.find((x) => x.id === tg.id);
  assert.equal(card.check.state, 'running');
  assert.equal(card.check.here, true, 'the page may offer Stop: this dashboard runs it');
  assert.deepEqual(await call('POST', '/api/ship/p/shop/stopcheck', { id: tg.id }), { stopped: true });
  const c = await going;
  assert.equal(c.check.notCounted, 'you stopped it');
  assert.equal(c.auto, null, 'a stopped check never goes live by itself');
  const said = activity().filter((e) => /^two: /.test(e.did));
  assert.equal(said.length, 1);
  assert.equal(said[0].automation, 'go-live-press', 'his press, in Work → Activity');
  assert.equal(said[0].did, 'two: you stopped its check');
});

test('GOLIVE-7: Ctrl+C on hoprig ship check stops the check and says so', POSIX, async () => {
  fs.rmSync(pids, { force: true });
  const out = [];
  // Ctrl+C as the terminal gives it, handed in: a SIGINT sent to this test process would reach the test runner too.
  let press = null;
  let letGo = 0;
  const interrupt = (fn) => ((press = fn), () => letGo++);
  const going = main(['check', 'shop', 'one'], { out: (s) => out.push(s), err: (s) => out.push(s), ask: null, projectsDir: t.projects, busy: idle, interrupt });
  await started();
  press();
  const code = await going;
  assert.equal(code, 1);
  assert.match(out.join('\n'), /^stopped {2}node -e .* \(stopped by you\)$/m);
  assert.match(out.join('\n'), /This run is not counted: you stopped it\./);
  assert.equal(letGo, 1, 'its Ctrl+C is let go when the check ends');
  assert.equal(activity().filter((e) => e.did === 'one: you stopped its check').length, 1);
});
