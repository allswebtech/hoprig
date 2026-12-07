// What the tests of a place with a naming rule share (test/pcsetup/getrule.test.mjs and getrule-review.test.mjs):
// the commands they run and the looks they take at a world of dryrun-fixture.mjs. Two files, so neither holds a
// file of about 20 clone-heavy tests near the runner's limit of a file on a busy computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runCli } from './dryrun-fixture.mjs';

const ws = await import('../../src/workspace/cli.mjs');
const { getMain } = await import('../../src/pcsetup/getproject.mjs');
const { projectSlug } = await import('../../src/sessions.mjs');

export const workspace = (args, o) => runCli((a, x) => ws.main(a, x), args, o);
export const jsonOf = (r) => JSON.parse(r.text.slice(r.text.indexOf('{')));
export const find = { find: true };
export const mapOf = (w) => JSON.parse(fs.readFileSync(path.join(w.ws, 'ai_brain', 'workspace.json'), 'utf8'));
/** Only the map (and its folder's time, as the file is replaced) changed, besides the brain's lock in Hoprig's state
 * folder (--add and --place-it write the map holding it). */
export const onlyMap = (diff) => diff.split('\n').filter(Boolean).every((l) => /^changed home\/Workspace\/ai_brain(\/workspace\.json)?:|^(added|changed) home\/\.local\/state\/hoprig(\/repo-locks)?[: ]|^added home\/\.local\/state\/hoprig\/repo-locks$/.test(l));
export const LOCK = { lock: true };

export const get = (args, o) => runCli((a, x) => getMain(a, x), args, o);
export const exists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
/** A parent repository only the hosting site has, in an account of the world. */
export const onServer = (w, owner, repo, files = { 'README.md': `# ${repo}\n` }) => {
  const seed = path.join(w.root, 'seed', owner, repo);
  fs.mkdirSync(seed, { recursive: true });
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(seed, f), t);
  w.sh(seed, 'init', '-q', '-b', 'main');
  w.sh(seed, 'add', '-A');
  w.sh(seed, 'commit', '-q', '-m', 'start');
  w.sh(w.root, 'clone', '-q', '--bare', seed, path.join(w.server, owner, `${repo}.git`));
};
/** Nothing of Hoprig's in a project of a place with a naming rule: no project.json, .env, hooks setting; git status clean. */
export const untouched = (w, root) => {
  assert.equal(w.sh(root, 'status', '--porcelain', '--untracked-files=all'), '', 'the parent\'s working tree is clean');
  assert.ok(!exists(path.join(root, 'project.json')), 'no project.json');
  assert.throws(() => w.sh(root, 'config', '--get', 'core.hooksPath'), 'no hooks setting');
  for (const d of fs.readdirSync(path.join(root, 'code'))) assert.ok(!exists(path.join(root, 'code', d, '.env')), `no .env in code/${d}`);
};
export { getMain, projectSlug };
