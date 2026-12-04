// PROJECTSREST-3: "Not in step" never lists a project that is not on this computer any more. A drop takes its
// project's rows off at once, and a look drops the rows it kept of a project whose folder is gone.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { assert, dropOn, dropWorld, getOn, owner } from './dropfix.mjs';

const w = await dropWorld('instep-drop', { labels: ['desk'] });
test.after(() => w.cleanup());
const [D] = w.computers;
const I = await import('../../src/workspace/instep.mjs');
const api = () => path.join(D.shop, 'code', 'shop-api');
const look = (o = {}) => I.lookProjects({ dir: D.ws, projects: D.projects, ff: { projects: true }, busy: () => false, ...o });
const shopRows = () => I.readInstep().items.filter((i) => i.project === 'shop');

test('PROJECTSREST-3 a drop takes the project out of the Not in step list at once', async () => {
  D.use();
  if (!fs.existsSync(D.shop)) assert.equal((await getOn(D, ['shop'])).code, 0);
  w.commit(api(), 'only-here.txt', 'only here\n');
  await look();
  assert.ok(shopRows().some((i) => i.state === 'unpushed'), JSON.stringify(I.readInstep().items));
  const r = await dropOn(D, ['shop'], { answers: owner('shop', '2') });
  assert.equal(r.code, 0, r.text);
  assert.equal(fs.existsSync(D.shop), false);
  assert.deepEqual(shopRows(), [], 'no row of a dropped project');
});

test('PROJECTSREST-3 a look drops the rows it kept of a project that is not on this computer', async () => {
  D.use();
  assert.equal(fs.existsSync(D.shop), false);
  const kept = { at: 1, looked: {}, items: [{ id: 'shop/code/shop-api', label: 'shop/code/shop-api', project: 'shop', state: 'unpushed', why: '1 commit only on this computer', button: 'Show' }] };
  fs.mkdirSync(path.dirname(I.instepFile()), { recursive: true });
  fs.writeFileSync(I.instepFile(), JSON.stringify(kept));
  await look();
  assert.deepEqual(shopRows(), [], 'a fresh look keeps no row of a project whose folder is gone');
  fs.writeFileSync(I.instepFile(), JSON.stringify(kept));
  await look({ only: 'blog' });
  assert.deepEqual(shopRows(), [], 'a look of another project drops it too');
});
