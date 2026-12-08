// A linked computer's AI brain follows its git server in the projects look (instep.mjs followBrain), with the
// workspace's "sync" switch off: what the main computer's brain keeper uploaded (a skill, the Work list) comes in by
// git's fast-forward. Only a brain that is purely behind is moved: a commit here (the owner's), a change in a file the
// new commits touch, a session open in the brain, the brain's lock held, a cut-off map round, or all places off leave
// it exactly as it is. Nothing is ever pushed. A local "git server", two computers (made-up labels); no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitWorld } from './gitfix.mjs';

const w = gitWorld('ws-brainfollow');
test.after(() => w.cleanup());
const I = await import('../../src/workspace/instep.mjs');
const { tryRepoLock } = await import('../../src/work/lock.mjs');

const url = w.bare('brain', { empty: true });
const hub = w.computer('hubx');
hub.use();
const H = path.join(hub.ws, 'ai_brain');
w.clone(url, H);
const map = { version: 2, brain: { url }, groups: [], projects: [], others: [] };
w.commit(H, 'workspace.json', JSON.stringify(map, null, 2) + '\n', 'map');
w.sh(H, 'push', '-q', '-u', 'origin', 'main');
const B = w.computer('linked');
const brain = path.join(B.ws, 'ai_brain');
w.clone(url, brain);
fs.mkdirSync(B.projects, { recursive: true });

const head = (d) => w.sh(d, 'rev-parse', 'HEAD');
const server = () => w.sh(path.join(w.server, 'team', 'brain.git'), 'rev-parse', 'main');
let k = 0;
let u = 0;
/** The hub's brain keeper uploads a skill (or `file`): the linked brain is one behind. → the file's path. */
const hubUploads = (file = `skills/demo${u + 1}/SKILL.md`) => {
  u++;
  hub.use();
  w.commit(H, file, `upload ${u}\n`, 'Keep the files Hoprig wrote');
  w.sh(H, 'push', '-q');
  B.use();
  return file;
};
const look = (o = {}) => I.lookProjects({ dir: B.ws, projects: B.projects, ff: { projects: true }, busy: () => false, file: path.join(w.root, `looks-${++k}.json`), ...o });
/** Bring the linked brain to the server by hand (the state before the next case). */
const align = () => {
  B.use();
  w.sh(brain, 'fetch', '-q');
  w.sh(brain, 'reset', '-q', '--hard', '@{u}');
};

test('sync off, the brain only behind: the look fast-forwards it; nothing is pushed; no row', async () => {
  const file = hubUploads();
  const r = await look();
  assert.equal(head(brain), server(), 'the linked brain follows the hub');
  assert.ok(fs.existsSync(path.join(brain, file)));
  assert.deepEqual(r.moved, [{ label: 'ai_brain', n: 1 }]);
  assert.deepEqual(r.items, [], 'all well: nothing is shown');
});

test('a commit of the owner here: never moved, rebased or pushed', async () => {
  align();
  const mine = w.commit(brain, 'notes.md', 'mine\n', 'my note');
  hubUploads();
  const before = server();
  const r = await look();
  assert.equal(head(brain), mine, 'his commit stays where it is');
  assert.equal(server(), before, 'nothing went up');
  assert.deepEqual(r.moved, []);
});

test('an uncommitted change in a file the new commits touch: left as it is', async () => {
  align();
  hubUploads('shared.md');
  align();
  fs.writeFileSync(path.join(brain, 'shared.md'), 'his edit\n');
  hubUploads('shared.md');
  const before = head(brain);
  await look();
  assert.equal(head(brain), before);
  assert.equal(fs.readFileSync(path.join(brain, 'shared.md'), 'utf8'), 'his edit\n');
  w.sh(brain, 'checkout', '-q', '--', 'shared.md');
});

test('a session open in the brain, its lock held, a cut-off map round, all places off, a look of one project: not moved', async () => {
  align();
  hubUploads();
  const before = head(brain);
  await look({ busy: (d) => path.resolve(d) === path.resolve(brain) });
  assert.equal(head(brain), before, 'a session is open in the brain');
  const release = await tryRepoLock(brain, { who: 'save' });
  await look();
  release();
  assert.equal(head(brain), before, 'the brain keeper or a save of Work holds it');
  const pend = path.join(brain, '.git', 'hoprig-map-pending.json');
  fs.writeFileSync(pend, '{}\n');
  await look();
  fs.rmSync(pend);
  assert.equal(head(brain), before, 'a map round that was cut off waits');
  await look({ ff: { projects: false } });
  assert.equal(head(brain), before, 'the owner turned the look off');
  await look({ only: 'shop' });
  assert.equal(head(brain), before, 'a look of one project leaves the brain');
  const r = await look();
  assert.equal(head(brain), server(), 'all clear: it follows');
  assert.deepEqual(r.moved, [{ label: 'ai_brain', n: 1 }]);
});
