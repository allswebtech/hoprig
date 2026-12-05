// Two looks of "Projects in step" at once (src/workspace/instep.mjs lookProjects): the upkeep's or the page's look of
// every project, and the look of one project right before a session starts. A look that read the list before the other
// wrote it never writes its older copy back: a row of a repository that is in step again came back, and stayed on the
// page until the next look. A local "git server" and two computers (made-up labels); no network.
import path from 'node:path';
import test from 'node:test';
import { assert, dropWorld, reset } from './dropfix.mjs';

const w = await dropWorld('instep-race', { labels: ['desk', 'peer'] });
test.after(() => w.cleanup());
const [D, P] = w.computers;
const I = await import('../../src/workspace/instep.mjs');
const { capture } = await import('../../src/setup/system.mjs');
const peerApi = path.join(P.shop, 'code', 'shop-api');
const API = 'shop/code/shop-api';

test('a look of one project that ends after a whole look keeps what the whole look wrote', async () => {
  await reset(P);
  await reset(D);
  D.use();
  w.commit(peerApi, 'peer.txt', 'from the peer\n');
  w.sh(peerApi, 'push', '-q');
  const file = path.join(w.root, 'instep-race.json');
  const base = { dir: D.ws, projects: D.projects, busy: () => false, file };
  // The first look, with the switch off: the repository is behind, one row.
  await I.lookProjects({ ...base, ff: { projects: false }, now: () => 1000 });
  assert.equal(I.readInstep(file).items.filter((i) => i.label === API).length, 1);
  // A look of the project's own folder (as before a session starts) reads the list, then waits in its fetch...
  let arrive;
  const arrived = new Promise((res) => {
    arrive = res;
  });
  let open;
  const gate = new Promise((res) => {
    open = res;
  });
  const held = (argv, o) => (argv.includes('fetch') ? (arrive(), gate.then(() => capture(argv, o))) : capture(argv, o));
  const one = I.lookProjects({ ...base, ff: { projects: true }, now: () => 3000, onlyDirs: (t) => t.kind === 'project' && t.project === 'shop', run: held });
  await Promise.race([arrived, new Promise((res, rej) => setTimeout(() => rej(new Error('the look of one project never fetched')), 30_000).unref())]);
  // ...while a whole look moves the repository on: it is in step, and its row goes.
  const all = await I.lookProjects({ ...base, ff: { projects: true }, now: () => 2000 });
  assert.ok(all.moved.some((m) => m.label === API), JSON.stringify(all.moved));
  assert.equal(I.readInstep(file).items.find((i) => i.label === API), undefined);
  open();
  await one;
  const kept = I.readInstep(file);
  assert.equal(kept.items.find((i) => i.label === API), undefined, JSON.stringify(kept.items));
  assert.equal(kept.looked[API], 2000, 'the whole look\'s time of the repository stays');
  assert.equal(kept.looked.shop, 3000, 'the look of one project keeps its own time');
});
