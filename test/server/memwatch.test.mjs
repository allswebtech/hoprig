// oomkeep 2 and 3: when the computer ends a program for lack of memory, the session it belonged to and Home say so,
// and while memory is short Home names the largest program of the sessions. Stand-ins for every reading: nothing here
// reads the real kernel log or the real processes, and nothing is ever stopped.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ENDED_SHOWN_MS, memoryWatch, ownersOf, parseKills, parseProcs } from '../../src/server/memwatch.mjs';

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
