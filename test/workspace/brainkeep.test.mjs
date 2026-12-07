// Hoprig's own files in the AI brain go to its git server by themselves (brainkeep.mjs), with a local bare repository
// as that server: only the noted paths are committed (another change of the owner's, staged or not, stays as it is),
// after the writes settle; a server that moved is pulled with rebase first; a conflict or a refused push leaves the
// files as they are and shows one line in the doctor; a brain with no git server is left alone. The Work list and a
// placed skill note themselves. The checkout Hoprig runs from: its local branch with no upstream is not "to push".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitWorld } from './gitfix.mjs';

const w = gitWorld('ws-brainkeep');
test.after(() => w.cleanup());
const A = w.computer('alex');
A.use();
const K = await import('../../src/workspace/brainkeep.mjs');
const { writeText } = await import('../../src/work/store.mjs');
const { placeSkill, scopeOf } = await import('../../src/skillhub/store.mjs');
const { isOwnCheckout } = await import('../../src/pcsetup/projects.mjs');

const brain = path.join(A.ws, 'ai_brain');
const url = w.bare('brain');
w.clone(url, brain);
const other = w.clone(url, path.join(w.root, 'other-brain'));
const later = () => Date.now() + K.DEBOUNCE_MS + 1;
const log = (d, ref = 'HEAD') => w.sh(d, 'log', '--format=%s', ref);
const files = (d, ref = 'HEAD') => w.sh(d, 'show', '--name-only', '--format=', ref).split('\n').filter(Boolean);
const serverHead = () => { w.sh(other, 'pull', '-q'); return w.sh(other, 'rev-parse', 'HEAD'); };

test('the Work list is noted, waits for the writes to settle, then only it is committed and pushed', async () => {
  // The owner's own changes: one staged, one not, one new file. None of them may ride along.
  fs.writeFileSync(path.join(brain, 'README.md'), 'his edit\n');
  fs.writeFileSync(path.join(brain, 'notes.md'), 'his note\n');
  w.sh(brain, 'add', 'notes.md');
  fs.writeFileSync(path.join(brain, 'loose.md'), 'loose\n');
  writeText(path.join(brain, 'work', 'tasks.json'), '{\n  "items": []\n}\n');
  assert.deepEqual((await K.keepBrainDue({ now: Date.now() })), { waiting: true });
  const r = await K.keepBrainDue({ now: later() });
  assert.equal(r.done, true, JSON.stringify(r));
  assert.equal(r.committed, true);
  assert.equal(r.pushed, true);
  assert.equal(log(brain, '-1'), K.KEEP_MESSAGE);
  assert.deepEqual(files(brain), ['work/tasks.json']);
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD'), serverHead());
  // His changes are exactly as they were: the staged one still staged, the others untouched.
  assert.equal(w.sh(brain, 'diff', '--cached', '--name-only'), 'notes.md');
  assert.equal(fs.readFileSync(path.join(brain, 'README.md'), 'utf8'), 'his edit\n');
  assert.match(w.sh(brain, 'status', '--porcelain'), /\?\? loose\.md/);
  assert.deepEqual(await K.keepBrainDue({ now: later() }), { nothing: true });
  assert.equal(K.problemOf(), null);
});

test('a skill placed in the brain is noted too; a server that moved meanwhile is pulled with rebase first', async () => {
  fs.mkdirSync(path.join(A.claude), { recursive: true });
  fs.mkdirSync(path.join(brain, 'skills'), { recursive: true });
  fs.symlinkSync(path.join(brain, 'skills'), path.join(A.claude, 'skills'));
  const src = fs.mkdtempSync(path.join(w.root, 'skill-'));
  fs.writeFileSync(path.join(src, 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody\n');
  placeSkill(scopeOf(), 'demo', src, [{ path: 'SKILL.md', mode: 0o644 }], { source: { type: 'bundled' } });
  w.commit(other, 'elsewhere.md', 'from another computer\n');
  w.sh(other, 'push', '-q');
  const r = await K.keepBrainDue({ now: later() });
  assert.equal(r.done, true, JSON.stringify(r));
  assert.deepEqual(log(brain, '-2').split('\n'), [K.KEEP_MESSAGE, 'change elsewhere.md']);
  assert.deepEqual(files(brain), ['skills/demo/SKILL.md']);
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD'), serverHead());
  assert.equal(w.sh(brain, 'diff', '--cached', '--name-only'), 'notes.md');
});

test('a conflict with the server leaves the files as they are, says it once in the doctor, and gets through later', async () => {
  const f = path.join(brain, 'work', 'tasks.json');
  w.commit(other, 'work/tasks.json', '{"items":[{"id":"there"}]}\n');
  w.sh(other, 'push', '-q');
  writeText(f, '{"items":[{"id":"here"}]}\n');
  const before = w.sh(brain, 'rev-parse', 'HEAD');
  const r = await K.keepBrainDue({ now: later() });
  assert.equal(r.done, false);
  assert.match(r.why, /both changed/);
  // Nothing lost: no merge or rebase left under way, nothing committed, the file holds this side's list.
  assert.equal(fs.existsSync(path.join(brain, '.git', 'rebase-merge')), false);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"items":[{"id":"here"}]}\n');
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD'), before);
  assert.match(K.problemOf().why, /both changed/);
  const { workspaceChecks } = await import('../../src/workspace/doctor.mjs');
  const line = (await workspaceChecks()).filter((c) => c.id === 'workspace-brain-keep');
  assert.equal(line.length, 1);
  assert.equal(line[0].status, 'warn');
  // Not tried again before RETRY_MS.
  assert.deepEqual(await K.keepBrainDue({ now: later() }), { waiting: true });
  // The owner settles it on the server's side (the same list there): the next round gets through and the line goes.
  w.commit(other, 'work/tasks.json', '{"items":[{"id":"here"}]}\n');
  w.sh(other, 'push', '-q');
  w.sh(brain, 'checkout', '--', 'work/tasks.json');
  w.sh(brain, 'merge', '-q', '--ff-only', '@{u}');
  K.noteBrainWrite(f);
  const r2 = await K.keepBrainDue({ now: Date.now() + K.RETRY_MS + K.DEBOUNCE_MS });
  assert.equal(r2.done, true, JSON.stringify(r2));
  assert.equal(K.problemOf(), null);
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD'), serverHead());
});

test('a refused push keeps the commit here and tries again; nothing is forced', async () => {
  const hook = path.join(w.server, 'team', 'brain.git', 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\necho refused >&2\nexit 1\n', { mode: 0o755 });
  writeText(path.join(brain, 'work', 'tasks.json'), '{"items":[{"id":"two"}]}\n');
  const r = await K.keepBrainDue({ now: later() });
  assert.equal(r.done, false);
  assert.match(r.why, /refused the push/);
  assert.equal(log(brain, '-1'), K.KEEP_MESSAGE);
  fs.rmSync(hook);
  const r2 = await K.keepBrainDue({ now: Date.now() + K.RETRY_MS + K.DEBOUNCE_MS });
  assert.equal(r2.done, true, JSON.stringify(r2));
  assert.equal(r2.pushed, true);
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD'), serverHead());
});

test('a brain with no git server, or none at all: nothing is done and nothing is said', async () => {
  const B = w.computer('bo');
  B.use();
  try {
    const b = path.join(B.ws, 'ai_brain');
    fs.mkdirSync(b, { recursive: true });
    writeText(path.join(b, 'work', 'tasks.json'), '{}\n');
    let r = await K.keepBrainDue({ now: later() });
    assert.match(r.skipped, /not a git repository/);
    w.sh(b, 'init', '-q');
    writeText(path.join(b, 'work', 'tasks.json'), '{"a":1}\n');
    r = await K.keepBrainDue({ now: later() });
    assert.match(r.skipped, /git server/);
    assert.equal(w.sh(b, 'status', '--porcelain'), '?? work/');
    assert.equal(K.problemOf(), null);
    // A file outside the brain is never noted.
    assert.equal(K.noteBrainWrite(path.join(B.home, 'elsewhere.json')), false);
  } finally {
    A.use();
  }
});

test('the checkout Hoprig runs from is known by its own folder, and only it', () => {
  assert.equal(isOwnCheckout(fileURLToPath(new URL('../../', import.meta.url))), true);
  assert.equal(isOwnCheckout(brain), false);
  assert.equal(isOwnCheckout(path.join(w.root, 'nowhere')), false);
});

test('a commit of the owner the server lacks is never pushed or rebased: Hoprig commits its file, waits and says so', async () => {
  const f = path.join(brain, 'work', 'tasks.json');
  const server = serverHead();
  w.commit(brain, 'private.md', 'kept here on purpose\n', 'My private note');
  const his = w.sh(brain, 'rev-parse', 'HEAD');
  writeText(f, '{"items":[{"id":"three"}]}\n');
  const r = await K.keepBrainDue({ now: later() });
  assert.equal(r.done, false, JSON.stringify(r));
  assert.match(r.why, /a commit of yours \("My private note"\)/);
  assert.match(r.why, /uploads nothing/);
  assert.equal(serverHead(), server, 'nothing went up');
  assert.equal(log(brain, '-1'), K.KEEP_MESSAGE, 'its own file is committed here');
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD~1'), his, 'his commit is as it was');
  assert.match(K.problemOf().why, /of yours/);
  // The server moves too: still no rebase over his commit.
  w.commit(other, 'elsewhere2.md', 'from another computer\n');
  w.sh(other, 'push', '-q');
  const r2 = await K.keepBrainDue({ now: Date.now() + K.RETRY_MS + K.DEBOUNCE_MS });
  assert.equal(r2.done, false);
  assert.match(r2.why, /moves nothing/);
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD~1'), his, 'not rewritten');
  assert.equal(fs.existsSync(path.join(brain, '.git', 'rebase-merge')), false);
  // He brings it in step and pushes himself: the next round finds nothing of his ahead, and the line goes.
  w.sh(brain, 'pull', '-q', '--rebase');
  w.sh(brain, 'push', '-q');
  const r3 = await K.keepBrainDue({ now: Date.now() + 2 * K.RETRY_MS + K.DEBOUNCE_MS });
  assert.equal(r3.done, true, JSON.stringify(r3));
  assert.equal(K.problemOf(), null);
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD'), serverHead());
});

test('the map own commit beside Hoprig own file goes up with it; one that changes another file is the owner', async () => {
  const { COMMIT_MESSAGE, MAP_FILE } = await import('../../src/workspace/map.mjs');
  w.commit(brain, MAP_FILE, '{"version":1}\n', COMMIT_MESSAGE);
  writeText(path.join(brain, 'work', 'tasks.json'), '{"items":[{"id":"four"}]}\n');
  const r = await K.keepBrainDue({ now: Date.now() + 3 * K.RETRY_MS + K.DEBOUNCE_MS });
  assert.equal(r.done, true, JSON.stringify(r));
  assert.equal(r.pushed, true);
  assert.equal(w.sh(brain, 'rev-parse', 'HEAD'), serverHead());
  w.commit(brain, 'notes2.md', 'not the map\n', COMMIT_MESSAGE);
  assert.match(await K.notOwnCommits(brain), /a commit of yours/);
  w.sh(brain, 'reset', '-q', '--hard', 'HEAD~1');
  assert.equal(await K.notOwnCommits(brain), '');
});
