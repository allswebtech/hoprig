// The runner's own ends (tools/test.mjs, tools/test-overtime.mjs, tools/test-guard.mjs): a pid the system gave to a new
// test file is never ended for an earlier file that had it; a file that Node waits for and whose processes the runner
// cannot find is named at the limit of a file; and the whole run has a limit that names what it waited for, instead
// of a CI job that stands still until it is cancelled.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { endUntilNone, hold } from '../tools/test-overtime.mjs';
import { endOwnProcesses } from './seal.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (name) => path.join('test', 'fixtures', 'runner', name);
const esc = (s) => s.replace(/[\\.()[\]*+?^$|{}]/g, '\\$&');
const noTable = process.platform === 'win32' && 'no table of the processes on Windows';

/** Runs tools/test.mjs on `files`; its output is read through a pipe. → { code, out, ms } */
function runner(files, extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT;
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [path.join(root, 'tools', 'test.mjs'), ...files], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (out += d));
    c.on('error', reject);
    c.on('close', (code) => resolve({ code, out, ms: Date.now() - t0 }));
  });
}

/**
 * Whether the process `pid` is gone within `ms`: no longer there, or a zombie (killed, and not yet collected by the
 * process that took it over when its parent ended; it holds nothing open).
 */
async function gone(pid, ms = 10_000) {
  for (const until = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 100))) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    let state = '';
    try {
      state = process.platform === 'linux'
        ? fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '')[0]
        : String(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, HOPRIG_SEAL_REAL: 'ps' } }).stdout).trim()[0]; // seal: the state of a child the runner ended, which only the real ps tells
    } catch {
      return true;
    }
    if (state === 'Z') return true;
    if (Date.now() > until) return false;
  }
}

const endPids = (list) => {
  for (const p of list) {
    try {
      process.kill(p, 'SIGKILL');
    } catch {
      /* gone, as it should be */
    }
  }
};

test('the count reporter lists a passing file as reported once Node completes it, so its record goes', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-done-'));
  const was = process.env.HOPRIG_TEST_DONE;
  try {
    const done = path.join(tmp, 'done.txt');
    process.env.HOPRIG_TEST_DONE = done;
    const { default: count } = await import(`${pathToFileURL(path.join(root, 'tools', 'test-guard.mjs')).href}?done=${Date.now()}`);
    const file = path.join(tmp, 'a.test.mjs');
    // What Node 24 and 26 send for a file whose one test passes: no line of the file's own pass or fail, only its end.
    const events = [
      { type: 'test:pass', data: { name: 'a', nesting: 0, file, details: { duration_ms: 1 } } },
      { type: 'test:summary', data: { file, counts: { tests: 1, suites: 0, passed: 1, failed: 0 } } },
      { type: 'test:complete', data: { name: file, nesting: 0, file, details: { passed: true } } },
    ];
    async function* source() {
      yield* events;
    }
    for await (const _ of count(source()));
    assert.equal(fs.readFileSync(done, 'utf8'), `${file}\n`);
  } finally {
    if (was === undefined) delete process.env.HOPRIG_TEST_DONE;
    else process.env.HOPRIG_TEST_DONE = was;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a test file whose pid an earlier file had, which began to exit long ago, is not ended for it', { timeout: 120_000, skip: noTable }, async () => {
  const r = await runner([fixture('pid-taken.mjs')]);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /HUNG IN NODE'S OWN EXIT|LOST FILE|FILE PAST ITS LIMIT/);
  assert.match(r.out, /✔ lives through two looks of the runner/);
  assert.match(r.out, /ℹ every result arrived: 1 file\(s\)/);
});

test('a file Node waits for whose processes the runner cannot find is named at the limit of a file; the run fails', { timeout: 120_000, skip: noTable }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-unmarked-'));
  const pids = [];
  try {
    const r = await runner([fixture('pipe-unmarked.mjs')], { TMPDIR: tmp, HOPRIG_TEST_FILE_LIMIT_MS: '5000' });
    pids.push(...fs.readFileSync(path.join(tmp, 'pipe-unmarked.pids'), 'utf8').split('\n').filter(Boolean).map(Number));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`✖ FILE PAST ITS LIMIT: ${esc(fixture('pipe-unmarked.mjs'))}: not reported \\d+ s after its process started \\(the limit of a file is 5 s\\); its process ended with code 0, and no process of it is left to end`));
    assert.match(r.out, /✖ FILES PAST THEIR LIMIT: 1 test file\(s\)/);
  } finally {
    endPids(pids);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a run past the limit of the whole run is ended with every process of it, the file it waited for named; it fails', { timeout: 120_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-runlimit-'));
  const pids = [];
  try {
    const r = await runner([fixture('never-ends.mjs')], { TMPDIR: tmp, TEMP: tmp, TMP: tmp, HOPRIG_TEST_FILE_LIMIT_MS: '600000', HOPRIG_TEST_RUN_LIMIT_MS: '8000' });
    pids.push(...fs.readFileSync(path.join(tmp, 'never-ends.pids'), 'utf8').split('\n').filter(Boolean).map(Number));
    assert.equal(r.code, 1, r.out);
    assert.ok(r.ms < 60_000, `ended by itself after ${r.ms} ms`);
    assert.match(r.out, new RegExp(`✖ RUN PAST ITS LIMIT: the run still went on \\d+ s after it started \\(the limit of the whole run is 8 s\\)\\. Not reported yet: ${esc(fixture('never-ends.mjs'))} \\(started \\d+ s ago\\)`));
    assert.match(r.out, /✖ RUN PAST ITS LIMIT: ended after \d+ s; not reported then: .*never-ends\.mjs.* The run fails for it\./);
    assert.equal(fs.readFileSync(path.join(tmp, 'never-ends.runs'), 'utf8'), 'run\n', 'not run again after the limit of the run');
    for (const p of pids) assert.ok(await gone(p), `the child ${p} that held the pipe was ended too`);
  } finally {
    endPids(pids);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('at the limit of the whole run, a file that keeps starting processes has every one of them ended, also those started while the runner ended the rest', { timeout: 120_000, skip: noTable }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-spawns-'));
  let pids = [];
  try {
    const r = await runner([fixture('spawns-on.mjs')], { TMPDIR: tmp, TEMP: tmp, TMP: tmp, HOPRIG_TEST_FILE_LIMIT_MS: '600000', HOPRIG_TEST_RUN_LIMIT_MS: '6000' });
    pids = fs.readFileSync(path.join(tmp, 'spawns-on.pids'), 'utf8').split('\n').filter(Boolean).map(Number);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /✖ RUN PAST ITS LIMIT: the run still went on \d+ s after it started/);
    assert.ok(pids.length > 0, 'the file started processes before the limit');
    const left = [];
    for (const p of pids) if (!(await gone(p, 3000))) left.push(p);
    assert.deepEqual(left, [], `${left.length} of the ${pids.length} processes the file started lived on`);
  } finally {
    endPids(pids);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('at the limit of the whole run, files that wait behind the one that holds the run are not started, and nothing of any of them lives on', { timeout: 120_000, skip: noTable }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-queue-'));
  let pids = [];
  try {
    const names = ['queue-a', 'queue-b', 'queue-c', 'queue-d'];
    const r = await runner(['--test-concurrency=1', ...names.map((n) => fixture(`${n}.mjs`))], { TMPDIR: tmp, TEMP: tmp, TMP: tmp, HOPRIG_TEST_FILE_LIMIT_MS: '600000', HOPRIG_TEST_RUN_LIMIT_MS: '6000' });
    const read = (f) => (fs.existsSync(path.join(tmp, f)) ? fs.readFileSync(path.join(tmp, f), 'utf8').split('\n').filter(Boolean) : []);
    pids = read('queue.pids').map(Number);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /✖ RUN PAST ITS LIMIT: the run still went on \d+ s after it started/);
    assert.deepEqual(read('queue.runs'), ['queue-a'], 'the files behind the first were not started while the runner ended it');
    const left = [];
    for (const p of pids) if (!(await gone(p, 3000))) left.push(p);
    assert.deepEqual(left, [], `${left.length} of the ${pids.length} processes of the queue lived on`);
  } finally {
    endPids(pids);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

const pidsIn = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(Number) : []);

// What a run leaves running once its files ended is ended by the runner, said with the file it came from; before, such
// processes of the test computers' runs lived on for hours.
test('a process a passing file left running in a session of its own is ended when the run ends, named by its file; the run stays green', { timeout: 120_000, skip: noTable }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-left-'));
  let pids = [];
  try {
    const r = await runner([fixture('leaves-running.mjs')], { TMPDIR: tmp, TEMP: tmp, TMP: tmp });
    pids = pidsIn(path.join(tmp, 'leaves-running.pids'));
    assert.equal(r.code, 0, r.out);
    assert.equal(pids.length, 1, 'the file started its process');
    assert.ok(await gone(pids[0], 3000), `the process ${pids[0]} the file left was ended with the run`);
    const named = process.platform === 'linux' ? `; they came from ${esc(fixture('leaves-running.mjs').split(path.sep).join('/'))}` : '';
    assert.match(r.out, new RegExp(`⚠ LEFT RUNNING BY THE TESTS: 1 process\\(es\\) of this run still ran after its test files ended, and were ended now${named}\\.`));
    assert.match(r.out, /ℹ every result arrived: 1 file\(s\)/);
  } finally {
    endPids(pids);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// A run stopped from outside ends every process of it before the runner ends: before, a SIGTERM to the runner left
// node --test, its files and what they started running.
for (const [sig, code] of [['SIGTERM', 143], ['SIGINT', 130]]) {
  test(`a run stopped by ${sig} ends every process of it, also one in a session of its own, says so and fails with code ${code}`, { timeout: 120_000, skip: noTable }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-stop-'));
    const list = path.join(tmp, 'stopped.pids');
    let pids = [];
    try {
      const env = { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp };
      delete env.NODE_TEST_CONTEXT;
      const c = spawn(process.execPath, [path.join(root, 'tools', 'test.mjs'), fixture('stopped.mjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      c.stdout.on('data', (d) => (out += d));
      c.stderr.on('data', (d) => (out += d));
      const ended = new Promise((res) => c.on('close', (n, s) => res({ n, s })));
      for (const until = Date.now() + 60_000; pidsIn(list).length < 2; await new Promise((res) => setTimeout(res, 100))) assert.ok(Date.now() < until, `the file did not start: ${out}`);
      pids = pidsIn(list);
      c.kill(sig);
      const { n, s } = await ended;
      assert.deepEqual([n, s], [code, null], out);
      assert.match(out, new RegExp(`✖ RUN STOPPED BY ${sig}: every process of the run is ended`));
      assert.match(out, new RegExp(`✖ RUN STOPPED BY ${sig}: the run fails for it\\.`));
      for (const p of pids) assert.ok(await gone(p, 3000), `the process ${p} of the run was ended`);
    } finally {
      endPids(pids);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}

test('the end of a test file ends a process it started that left its parent (Linux, under the runner)', { timeout: 60_000, skip: (process.platform !== 'linux' || !process.env.HOPRIG_TEST_MARK) && 'the tree and the mark are read from /proc, under the runner' }, async () => {
  const r = spawnSync('sh', ['-c', `"${process.execPath}" -e "setInterval(() => {}, 1000)" >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' });
  const pid = Number(r.stdout.trim());
  try {
    assert.ok(pid > 0, r.stderr);
    assert.equal(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[1] === String(process.pid), false, 'its parent is gone: it is no child of this file');
    endOwnProcesses();
    assert.ok(await gone(pid, 3000), 'ended by its mark');
  } finally {
    endPids([pid]);
  }
});

test('holding node --test and ending in rounds never throw: Windows holds nothing and ends the tree in one taskkill call', () => {
  const throws = () => {
    throw Object.assign(new Error('made-up: no such signal'), { code: 'ENOSYS' });
  };
  assert.equal(hold(4242, { platform: 'win32', kill: throws }), false, 'Windows: not held, no signal sent');
  assert.equal(hold(4242, { platform: 'darwin', kill: throws }), false, 'a process gone meanwhile: no throw');
  const sent = [];
  assert.equal(hold(4242, { platform: 'darwin', kill: (p, sig) => sent.push([p, sig]) }), true);
  assert.equal(hold(0, { platform: 'linux', kill: throws }), false, 'no pid: nothing sent');
  assert.deepEqual(sent, [[4242, 'SIGSTOP']]);
  const calls = [];
  let looked = 0;
  const ended = endUntilNone(() => (looked++, [1, 2]), { platform: 'win32', root: 4242, run: (cmd, args) => calls.push([cmd, ...args]) });
  assert.deepEqual(ended, []);
  assert.equal(looked, 0, 'Windows reads no table');
  assert.deepEqual(calls, [['taskkill', '/PID', '4242', '/T', '/F']]);
});
