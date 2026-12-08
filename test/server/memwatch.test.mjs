// oomkeep 2 and 3: when the computer ends a program for lack of memory, the session it belonged to and Home say so,
// and while memory is short Home names the largest program of the sessions. Stand-ins for every reading: nothing here
// reads the real kernel log or the real processes, and nothing is ever stopped.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ENDED_SHOWN_MS, PRESSURE_EVERY_MS, PRESSURE_KEEP, keepPressure, memoryWatch, ownersOf, parseKills, parsePressure, parseProcs, pressureHigh } from '../../src/server/memwatch.mjs';

const GB = 1024 ** 3;
const KILL = 'kernel: Memory cgroup out of memory: Killed process 4321 (java) total-vm:9948916kB, anon-rss:5600000kB, file-rss:39088kB, shmem-rss:0kB, UID:1000 pgtables:1616kB oom_score_adj:200';

test('oomkeep 2: the kernel line of a kill gives the program, its pid and its size', () => {
  const out = parseKills(`1796413696.269962 host ${KILL}\n1796413696.3 host kernel: something else\n`);
  assert.deepEqual(out, [{ pid: 4321, name: 'java', size: (5600000 + 39088) * 1024, at: 1796413696269 }]);
  assert.deepEqual(parseKills('Out of memory: Killed process 77 (node-MainThread) total-vm:1kB, anon-rss:2kB, file-rss:3kB, shmem-rss:4kB'), [{ pid: 77, name: 'node-MainThread', size: 9 * 1024, at: null }]);
  assert.deepEqual(parseKills(''), []);
});

test('oomkeep 3: each program is given to the session it runs below, the deepest one first', () => {
  const procs = parseProcs(' 10 1 1000 tmux\n 20 10 2000 bash\n 21 20 5000000 java\n 30 1 100 node\n 31 30 300 claude\n 32 31 900000 gradle\n 40 1 50 other\n');
  assert.equal(procs.length, 7);
  assert.deepEqual(procs[2], { pid: 21, ppid: 20, rss: 5000000 * 1024, name: 'java' });
  const owners = ownersOf(procs, [{ name: 'build', pid: 20 }, { name: 'chat:a', pid: 31 }]);
  assert.equal(owners.get(21), 'build');
  assert.equal(owners.get(20), 'build', 'its own shell too');
  assert.equal(owners.get(32), 'chat:a');
  assert.equal(owners.has(40), false, 'a program of no session');
  assert.equal(owners.has(10), false, 'what is above a session is not of it');
});

// A watch over stand-ins: `mem` (available, total), `kills` (the oom_kill count), the kernel log, the processes.
const watchOn = (o = {}) => {
  const s = { avail: 40 * GB, total: 64 * GB, kills: 3, log: '', ps: '', now: 1_800_000_000_000, logReads: 0, psReads: 0, ...o };
  const w = memoryWatch({
    platform: 'linux',
    now: () => s.now,
    readFile: (f) => {
      if (f === '/proc/meminfo') return `MemTotal: ${s.total / 1024} kB\nMemAvailable: ${s.avail / 1024} kB\n`;
      if (f === '/proc/vmstat') return `pgfault 1\noom_kill ${s.kills}\n`;
      return null;
    },
    run: async (cmd) => {
      if (cmd === 'journalctl') {
        s.logReads++;
        return s.log === null ? { ok: false, stdout: '', stderr: 'no access' } : { ok: true, stdout: s.log, stderr: '' };
      }
      if (cmd === 'dmesg') return { ok: false, stdout: '', stderr: 'Operation not permitted' };
      if (cmd === 'ps') {
        s.psReads++;
        return { ok: true, stdout: s.ps, stderr: '' };
      }
      throw new Error(`no ${cmd} here`);
    },
    sessions: async () => [{ name: 'build', pid: 20 }, { name: 'chat:a', pid: 31 }],
    ownerOf: s.ownerOf || (() => null),
    pressureFile: null, // never the real state folder
  });
  return { s, w };
};
const PS = ' 20 1 2000 bash\n 4321 20 5000000 java\n 31 1 300 claude\n 32 31 900000 gradle\n';

test('oomkeep 2: a kill of a program of a session: the session and Home say it, with its name and size', async () => {
  const { s, w } = watchOn({ avail: 10 * GB, ps: PS });
  await w.tick(); // the first look: the count so far is not news; memory is low enough that the programs are read
  assert.equal(w.view(), null, 'nothing to say yet: 10 of 64 GB is not short');
  assert.equal(s.psReads, 1);
  s.kills = 4;
  s.log = `${Math.floor(s.now / 1000)}.5 host ${KILL}\n`;
  s.now += 10_000;
  await w.tick();
  const n = w.notice('build');
  assert.deepEqual(n, { name: 'java', size: (5600000 + 39088) * 1024, at: s.now - 10_000 + 500 });
  assert.equal(w.notice('chat:a'), null);
  const v = w.view();
  assert.equal(v.ended.length, 1);
  assert.deepEqual(v.ended[0], { name: 'java', size: n.size, at: n.at, session: 'build' });
  // An hour later it is said no more.
  s.now += ENDED_SHOWN_MS;
  await w.tick();
  assert.equal(w.notice('build'), null);
  assert.equal(w.view(), null);
});

test('oomkeep 2: where the kernel log cannot be read, Home says only that a program was ended, and no session', async () => {
  const { s, w } = watchOn({ log: null });
  await w.tick();
  s.kills = 5;
  await w.tick();
  const v = w.view();
  assert.equal(v.ended.length, 1);
  assert.deepEqual(v.ended[0], { name: null, size: null, at: s.now, session: null });
  assert.equal(w.notice('build'), null, 'never a guess');
});

test('oomkeep 2: a program of no session is said on Home, without a session', async () => {
  const { s, w } = watchOn({ avail: 10 * GB, ps: PS });
  await w.tick();
  s.kills = 4;
  s.log = KILL.replace('4321', '999');
  await w.tick();
  assert.equal(w.view().ended[0].session, null);
  assert.equal(w.view().ended[0].name, 'java');
});

test('oomkeep 3: memory short: Home names the largest program of the sessions and its session; nothing is stopped', async () => {
  const { s, w } = watchOn({ avail: 3 * GB, ps: PS });
  await w.tick();
  const v = w.view();
  assert.equal(v.short, true);
  assert.equal(v.available, 3 * GB);
  assert.equal(v.total, 64 * GB);
  assert.deepEqual(v.largest, { name: 'java', size: 5000000 * 1024, session: 'build' });
  // Memory back: the line goes.
  s.avail = 30 * GB;
  await w.tick();
  assert.equal(w.view(), null);
});

test('oomkeep 3: with plenty of memory the processes are not read at all; not on Linux, nothing is read', async () => {
  const { s, w } = watchOn({ avail: 40 * GB, ps: PS });
  await w.tick();
  await w.tick();
  assert.equal(s.psReads, 0);
  const other = memoryWatch({ platform: 'darwin', readFile: () => assert.fail('no read'), run: async () => assert.fail('no run'), sessions: async () => [] });
  await other.tick();
  assert.equal(other.view(), null);
});

// A chat in its own scope (scopes.mjs): the kernel's oom-kill line names the cgroup; the kill is that chat's even when
// the computer has plenty of memory and no process was read, and it says whose limit was reached.
const SCOPE = '/user.slice/user-1000.slice/user@1000.service/hoprig.slice/hoprig-chats.slice/hoprig-chat-0f1e2d3c-4b5a-4968-8776-655443322110-mf3k2a01.scope';
const OOM = (memcg) => `kernel: oom-kill:constraint=CONSTRAINT_MEMCG,nodemask=(null),cpuset=/,mems_allowed=0,oom_memcg=${memcg},task_memcg=${SCOPE},task=java,pid=4321,uid=1000`;

test('a kill in a chat scope: its cgroup, and whether that chat or all chats reached the limit', () => {
  const own = parseKills(`${OOM(SCOPE)}\n${KILL}\n`);
  assert.deepEqual(own, [{ pid: 4321, name: 'java', size: (5600000 + 39088) * 1024, at: null, cgroup: SCOPE, own: 'own' }]);
  assert.equal(parseKills(`${OOM('/user.slice/user-1000.slice/user@1000.service/hoprig.slice/hoprig-chats.slice')}\n${KILL}\n`)[0].own, 'above');
  const global = parseKills(`kernel: oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=/,mems_allowed=0,global_oom,task_memcg=${SCOPE},task=java,pid=4321,uid=1000\n${KILL}\n`);
  assert.equal(global[0].cgroup, SCOPE, 'the computer ran out: still that chat');
  assert.equal(global[0].own, null, 'no limit of its own reached');
  assert.equal(parseKills(`${OOM(SCOPE).replace('pid=4321', 'pid=5')}\n${KILL}\n`)[0].cgroup, undefined, 'another pid');
});

test('a kill in a chat scope with plenty of memory: said in that chat, with the limit', async () => {
  const chat = (cg) => (cg === SCOPE ? 'chat:0f1e2d3c-4b5a-4968-8776-655443322110' : null);
  const { s, w } = watchOn({ avail: 40 * GB, ownerOf: chat });
  await w.tick();
  s.kills = 4;
  s.log = `${Math.floor(s.now / 1000)}.5 host ${OOM(SCOPE)}\n${Math.floor(s.now / 1000)}.5 host ${KILL}\n`;
  s.now += 10_000;
  await w.tick();
  assert.deepEqual(w.notice('chat:0f1e2d3c-4b5a-4968-8776-655443322110'), { name: 'java', size: (5600000 + 39088) * 1024, at: s.now - 10_000 + 500, limit: 'session' });
  assert.equal(w.view().ended[0].session, 'chat:0f1e2d3c-4b5a-4968-8776-655443322110');
});

const PSI = (some, full = 1) => `some avg10=${some + 5}.00 avg60=${some}.50 avg300=1.00 total=123\nfull avg10=0.00 avg60=${full}.25 avg300=0.00 total=45\n`;

test('memory pressure: the last minute read, high only at 10 % or more within the last hour', () => {
  assert.deepEqual(parsePressure(PSI(12, 3)), { some: 12.5, full: 3.25 });
  assert.equal(parsePressure(''), null);
  assert.equal(parsePressure(null), null);
  assert.deepEqual(parsePressure('some avg10=0.00 avg60=4.00 avg300=0.00 total=1\n'), { some: 4, full: 0 });
  const now = 1_800_000_000_000;
  const lines = [{ at: now - 7200_000, some: 90 }, { at: now - 600_000, some: 22 }, { at: now - 300_000, some: 31, full: 2 }, { at: now - 60_000, some: 9.9 }, { at: now + 60_000, some: 99 }]
    .map((x) => JSON.stringify(x)).join('\n');
  assert.deepEqual(pressureHigh(`${lines}\nnot json\n`, now), { some: 31, at: now - 300_000 });
  assert.equal(pressureHigh(JSON.stringify({ at: now - 60_000, some: 9.9 }), now), null);
  assert.equal(pressureHigh('', now), null);
});

test('memory pressure: one sample a minute into the state file, kept bounded', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psi-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state', 'memory-pressure.jsonl');
  let now = 1_800_000_000_000;
  const w = memoryWatch({ platform: 'linux', now: () => now, readFile: (f) => (f === '/proc/pressure/memory' ? PSI(12, 3) : null), run: async () => ({ ok: false, stdout: '' }), pressureFile: file });
  await w.tick();
  now += 10_000;
  await w.tick();
  now += PRESSURE_EVERY_MS;
  await w.tick();
  const kept = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(kept, [{ at: 1_800_000_000_000, some: 12.5, full: 3.25 }, { at: 1_800_000_000_000 + 10_000 + PRESSURE_EVERY_MS, some: 12.5, full: 3.25 }]);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // A file a day over the bound: cut back to the newest PRESSURE_KEEP.
  const big = path.join(dir, 'big.jsonl');
  const line = (i) => JSON.stringify({ at: 1_800_000_000_000 + i * 60_000, some: 1.25, full: 0.5 });
  fs.writeFileSync(big, `${Array.from({ length: PRESSURE_KEEP + 1440 }, (_, i) => line(i)).join('\n')}\n`);
  keepPressure(big, JSON.parse(line(PRESSURE_KEEP + 1440)));
  const after = fs.readFileSync(big, 'utf8').trim().split('\n');
  assert.equal(after.length, PRESSURE_KEEP);
  assert.equal(after.at(-1), line(PRESSURE_KEEP + 1440));
  assert.equal(after[0], line(1441));
  // A state folder that cannot be written: the watch goes on.
  const stuck = memoryWatch({ platform: 'linux', now: () => now, readFile: (f) => (f === '/proc/pressure/memory' ? PSI(1) : null), run: async () => ({ ok: false, stdout: '' }), pressureFile: path.join(big, 'x', 'y.jsonl') });
  await stuck.tick();
  assert.equal(stuck.view(), null);
});
