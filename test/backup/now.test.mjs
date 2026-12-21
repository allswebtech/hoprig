// One backup now (src/backup/run.mjs backupNow), as the dashboard runs it: two computers that share one backup place
// each keep their own newest N and never remove the other one's; and a backup of many frames lets the dashboard's own
// timers go on, while the file it writes is the same container as before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import { gitWorld } from '../workspace/gitfix.mjs';

const w = gitWorld('bk-now');
const A = w.computer('alpha');
const B = w.computer('beta');
A.use();
test.after(() => w.cleanup());
const { setUpBackup, backupNow } = await import('../../src/backup/run.mjs');
const { backupName } = await import('../../src/backup/make.mjs');
const { containerWriter } = await import('../../src/move/parts.mjs');
const { BACKUP_GROUPS } = await import('../../src/backup/content.mjs');
const { lookBackup } = await import('../../src/backup/restore.mjs');
const DAY = 86400_000;
const t0 = Date.UTC(2026, 11, 20, 3, 30);

test('two computers on one backup place: each keeps its own newest N, never the other one\'s backups', async () => {
  const shared = path.join(w.root, 'shared');
  fs.mkdirSync(shared);
  // Seven backups another computer made there before.
  const theirs = Array.from({ length: 7 }, (_, i) => backupName(t0 - (i + 1) * DAY, 'beef'));
  for (const n of theirs) fs.writeFileSync(path.join(shared, n), 'another computer\'s backup');
  const mine = (c) => {
    c.use();
    const f = path.join(c.env.HOPRIG_STATE_DIR, 'backup', 'made.json');
    return JSON.parse(fs.readFileSync(f, 'utf8')).names;
  };
  A.use();
  await setUpBackup({ target: { kind: 'folder', path: shared }, keep: 7 });
  await backupNow({ now: t0, deps: { gateway: null } });
  assert.deepEqual(theirs.filter((n) => !fs.existsSync(path.join(shared, n))), [], 'none of the other computer\'s backups is removed');
  await setUpBackup({ keep: 2 });
  for (let i = 1; i < 4; i++) await backupNow({ now: t0 + i * 3600_000, deps: { gateway: null } });
  const alpha = mine(A);
  assert.equal(alpha.length, 2, 'alpha keeps its own newest 2');
  B.use();
  await setUpBackup({ target: { kind: 'folder', path: shared }, keep: 2 });
  for (let i = 0; i < 3; i++) await backupNow({ now: t0 + (10 + i) * 3600_000, deps: { gateway: null } });
  const beta = mine(B);
  assert.equal(beta.length, 2);
  assert.deepEqual(fs.readdirSync(shared).sort(), [...theirs, ...alpha, ...beta].sort(), 'each computer\'s own two, and the seven');
  A.use();
});

test('a backup of many frames lets the dashboard go on: its 10 ms timer ticks all through', async () => {
  A.use();
  const dir = path.join(w.root, 'alone');
  const s = await setUpBackup({ target: { kind: 'folder', path: dir }, keep: 1, secret: { kind: 'code' } });
  // 64 MiB of JSON lines, the kind a conversation or a journal holds: 64 frames of the seal.
  const line = (i) => `${JSON.stringify({ i, at: t0 + i, text: `the line ${i} of a long journal ${i.toString(36).repeat(12)}` })}\n`;
  const parts = [];
  let size = 0;
  for (let i = 0; size < 64 * 1024 * 1024; i++) {
    const l = line(i);
    parts.push(l);
    size += l.length;
  }
  fs.mkdirSync(A.env.HOPRIG_STATE_DIR, { recursive: true });
  fs.writeFileSync(path.join(A.env.HOPRIG_STATE_DIR, 'assistant-audit.jsonl'), parts.join(''));
  parts.length = 0;
  let last = performance.now();
  let gap = 0;
  let ticks = 0;
  const timer = setInterval(() => {
    const t = performance.now();
    gap = Math.max(gap, t - last);
    last = t;
    ticks++;
  }, 10);
  let r;
  try {
    r = await backupNow({ now: t0 + 30 * DAY, deps: { gateway: null } });
  } finally {
    clearInterval(timer);
  }
  gap = Math.max(gap, performance.now() - last);
  assert.ok(gap < 200, `the longest stretch without a tick was ${Math.round(gap)} ms (${ticks} ticks)`);
  assert.ok(r.bytes > 0);
  const v = await lookBackup({ file: path.join(dir, r.name), secret: s.code, dir: A.ws, home: A.home });
  assert.ok(v.groups.some((g) => g.id === 'assistant'), 'it opens with the code');
  fs.rmSync(path.join(A.env.HOPRIG_STATE_DIR, 'assistant-audit.jsonl'), { force: true });
});

test('the container a backup writes: the same bytes whether its files are added at once or a step at a time', async () => {
  const src = path.join(w.root, 'big.jsonl');
  fs.writeFileSync(src, Buffer.alloc(3 * 1024 * 1024 + 17, 'ab\n'));
  const sink = () => {
    const out = [];
    return { out, write: (b) => out.push(Buffer.from(b)), end: () => {}, abort: () => {} };
  };
  const a = sink();
  const one = containerWriter(a, { groups: BACKUP_GROUPS });
  one.add('backup', 'manifest.json', Buffer.from('{"m":1}\n'));
  one.add('assistant', 'audit.jsonl', { file: src }, 0o600);
  const ra = one.end();
  const b = sink();
  const two = containerWriter(b, { groups: BACKUP_GROUPS });
  await two.addAsync('backup', 'manifest.json', Buffer.from('{"m":1}\n'));
  await two.addAsync('assistant', 'audit.jsonl', { file: src }, 0o600);
  const rb = two.end();
  assert.ok(Buffer.concat(a.out).equals(Buffer.concat(b.out)), 'the same container');
  assert.deepEqual(ra, rb);
});
