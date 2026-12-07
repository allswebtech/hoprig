// A place with a naming rule (kits/builds in the { find: true } world of dryrun-fixture.mjs): `workspace find` lists
// what the hosting site (the stand-in for gh, with an organisation) has that fits and the map has not, and what does not
// fit; --add and --place-it write the map only; `get <word> --in <place>` fetches a project that only the hosting site
// has, and writes nothing into a parent without project.json.
// The review's cases are in getrule-review.test.mjs; what both share is in getrule-world.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SHELL_STANDINS } from '../seal.mjs';
import { dryWorld } from './dryrun-fixture.mjs';
import { LOCK, exists, find, get, jsonOf, mapOf, onServer, onlyMap, projectSlug, untouched, workspace } from './getrule-world.mjs';

test('workspace find lists both projects with their code repositories and folders, and the misfits as "does not fit"', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'find', find);
  const r = await w.unchanged('workspace find --json', () => workspace(['find', '--in', 'kits/builds', '--json']));
  assert.equal(r.code, 0, r.text);
  const f = jsonOf(r);
  assert.deepEqual(f.owners, ['alex', 'team']);
  assert.deepEqual(f.found.map((p) => [p.ref, p.parent, p.code.map((c) => c.name), p.skipped.map((c) => c.name)]), [
    ['kits/builds/alpha-shop', 'alex/shop-alpha-project', ['shop-alpha-app', 'shop-alpha-web'], ['shop-alpha-old-api']],
    ['kits/builds/beta-blog', 'team/blog-beta-project', ['blog-beta-api', 'blog-beta-app', 'blog-beta-web'], []],
  ]);
  assert.deepEqual(f.misfits.map((m) => m.repo).sort(), ['alex/a-b-c-project', 'alex/shop-alpha', 'alex/shop-alpha-old-api', 'alex/zine-gamma-app']);
  const text = await w.unchanged('workspace find', () => workspace(['find', '--in', 'kits/builds']));
  assert.match(text.text, /alpha-shop .*alex\/shop-alpha-project .*code: shop-alpha-app, shop-alpha-web/);
  assert.match(text.text, /Does not fit/);
  assert.match(text.text, /alex\/shop-alpha +has the shape of .* without its fixed part "-project"/);
  // A place without a rule, and one that is not in the map.
  const none = await w.unchanged('workspace find --in clients', () => workspace(['find', '--in', 'clients']));
  assert.equal(none.code, 1);
  assert.match(none.text, /clients has no naming rule/);
  const nowhere = await w.unchanged('workspace find --in nowhere', () => workspace(['find', '--in', 'nowhere', '--json']));
  assert.equal(nowhere.code, 1);
  assert.match(jsonOf(nowhere).error, /not a group or a held folder/);
});

test('workspace find --add writes both into the map and clones nothing; --place-it records a misfit under the folder named', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'findadd', find);
  await w.unchanged('workspace find --add --dry-run', () => workspace(['find', '--in', 'kits/builds', '--add', '--dry-run']));
  const add = await w.changed('workspace find --add', () => workspace(['find', '--in', 'kits/builds', '--add', '--json']));
  assert.equal(add.r.code, 0, add.r.text);
  assert.deepEqual(jsonOf(add.r).added, ['kits/builds/alpha-shop', 'kits/builds/beta-blog']);
  assert.ok(onlyMap(add.diff), `only the map may change:\n${add.diff}`);
  const entry = mapOf(w).projects.find((p) => p.in === 'kits/builds' && p.name === 'alpha-shop');
  assert.deepEqual(entry, { name: 'alpha-shop', in: 'kits/builds', url: 'https://github.com/alex/shop-alpha-project.git', repos: [{ dir: 'code/shop-alpha-app', url: 'https://github.com/alex/shop-alpha-app.git' }, { dir: 'code/shop-alpha-web', url: 'https://github.com/alex/shop-alpha-web.git' }] });
  // Run again: nothing new; both are "in the map already".
  const again = await w.unchanged('workspace find --add, again', () => workspace(['find', '--in', 'kits/builds', '--add', '--json']), LOCK);
  assert.deepEqual(jsonOf(again).added, []);
  const listed = jsonOf(await workspace(['find', '--in', 'kits/builds', '--json']));
  assert.deepEqual(listed.inMap.sort(), ['kits/builds/alpha-shop', 'kits/builds/beta-blog']);
  // A misfit, placed by the owner: in the map under that folder, never listed again; nothing cloned.
  await w.unchanged('find --place-it --dry-run', () => workspace(['find', '--in', 'kits/builds', '--place-it', 'zine-gamma', 'gamma-zine', '--dry-run']));
  const nope = await w.unchanged('find --place-it of a repository that is not there', () => workspace(['find', '--in', 'kits/builds', '--place-it', 'zine-gamma', 'gamma-zine']), LOCK);
  assert.equal(nope.code, 1);
  assert.match(nope.text, /no repository "zine-gamma"/);
  const placed = await w.changed('find --place-it', () => workspace(['find', '--in', 'kits/builds', '--place-it', 'alex/a-b-c-project', 'c-ab', '--json']));
  assert.equal(placed.r.code, 0, placed.r.text);
  assert.ok(onlyMap(placed.diff), placed.diff);
  assert.deepEqual(jsonOf(placed.r).entry, { name: 'c-ab', in: 'kits/builds', url: 'https://github.com/alex/a-b-c-project.git', repos: [] });
  const after = jsonOf(await workspace(['find', '--in', 'kits/builds', '--json']));
  assert.ok(!after.misfits.some((m) => m.repo === 'alex/a-b-c-project'), 'placed once: not asked about again');
  const twice = await w.unchanged('find --place-it into a folder the map has', () => workspace(['find', '--in', 'kits/builds', '--place-it', 'shop-alpha', 'c-ab']), LOCK);
  assert.match(twice.text, /kits\/builds\/c-ab is in the map already/);
});


test('get shop --in kits/builds: the look-up, then kits/builds/alpha-shop with its code repositories, apps/, the old one left out, nothing written into it', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule', find);
  const dry = await w.unchanged('get shop --in kits/builds --dry-run', () => get(['shop', '--in', 'kits/builds', '--dry-run']));
  assert.equal(dry.code, 0, dry.text);
  assert.match(dry.text, /parent +https:\/\/github\.com\/alex\/shop-alpha-project\.git/);
  assert.match(dry.text, /left out +shop-alpha-old-api \(the word "old"\)/);
  assert.match(dry.text, /\(dry run\) would clone .*shop-alpha-project\.git into .*[\\/]kits[\\/]builds[\\/]alpha-shop .*code\/shop-alpha-app, code\/shop-alpha-web.*make code\/ and apps\/.*nothing is written into it/);
  await w.unchanged('get shop --in kits/builds --dry-run --json', () => get(['shop', '--in', 'kits/builds', '--dry-run', '--json']));
  const real = await w.changed('get shop --in kits/builds', () => get(['shop', '--in', 'kits/builds', '--json']));
  assert.equal(real.r.code, 0, real.r.text);
  const out = jsonOf(real.r).projects[0];
  assert.equal(out.result, 'cloned');
  assert.deepEqual(out.found, { parent: 'alex/shop-alpha-project', code: ['shop-alpha-app', 'shop-alpha-web'], skipped: ['shop-alpha-old-api'] });
  const root = path.join(w.groups.builds, 'alpha-shop');
  assert.equal(out.dir, root);
  assert.ok(exists(path.join(root, 'code', 'shop-alpha-app', '.git')));
  assert.ok(exists(path.join(root, 'code', 'shop-alpha-web', '.git')));
  assert.ok(!exists(path.join(root, 'code', 'shop-alpha-old-api')), 'the word the rule leaves out');
  assert.ok(fs.statSync(path.join(root, 'apps')).isDirectory(), 'the folders the rule names');
  untouched(w, root);
  assert.equal(w.sh(w.groups.kits, 'status', '--porcelain', '--untracked-files=all'), '', 'the group\'s repository takes no member');
  const entry = mapOf(w).projects.find((p) => p.in === 'kits/builds' && p.name === 'alpha-shop');
  assert.equal(entry.url, 'https://github.com/alex/shop-alpha-project.git');
  assert.deepEqual(entry.repos.map((r) => r.dir), ['code/shop-alpha-app', 'code/shop-alpha-web']);
  // Its memory: the group's (it has none of its own); the link is in Claude Code's folder, not in the project.
  assert.equal(fs.realpathSync(path.join(w.home, '.claude', 'projects', projectSlug(root), 'memory')), fs.realpathSync(path.join(w.groups.kits, 'ai_brain', 'claude-memory')));
  // Again, by its place and folder: here, still nothing written.
  const again = await get(['kits/builds/alpha-shop', '--json']);
  assert.equal(again.code, 0, again.text);
  assert.equal(jsonOf(again).projects[0].result, 'here');
  untouched(w, root);
});

test('get <place>/<folder> of a project only the hosting site has, two fits for one word asked once (an error without a terminal), a word that fits nothing', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule2', find);
  onServer(w, 'team', 'shop-delta-project', { 'README.md': '# delta\n', '.gitignore': '/code/\n/apps/\n' });
  const json = await w.unchanged('get shop --in kits/builds --json (two fit)', () => get(['shop', '--in', 'kits/builds', '--json']), { reports: 1 });
  assert.equal(json.code, 1);
  const r = jsonOf(json).projects[0];
  assert.equal(r.result, 'refused');
  assert.deepEqual(r.choices, ['kits/builds/alpha-shop', 'kits/builds/delta-shop']);
  const dry = await w.unchanged('get shop --in kits/builds --dry-run (two fit)', () => get(['shop', '--in', 'kits/builds', '--dry-run']));
  assert.equal(dry.code, 1);
  assert.match(dry.text, /fits 2 projects \(alex\/shop-alpha-project → kits\/builds\/alpha-shop, team\/shop-delta-project → kits\/builds\/delta-shop\)/);
  const none = await w.unchanged('get zine --in kits/builds', () => get(['zine', '--in', 'kits/builds']), { reports: 1 });
  assert.equal(none.code, 1);
  assert.match(none.text, /no repository in alex, team fits .* for "zine"\. These do not fit the rule: alex\/zine-gamma-app/);
  // At a terminal: one question, the choice; it is the yes.
  const asked = await w.changed('get shop --in kits/builds, choosing', () => get(['shop', '--in', 'kits/builds'], { interactive: true, answers: (q) => (q.trim() === '>' ? '2' : 'n') }));
  assert.equal(asked.r.code, 0, asked.r.text);
  assert.equal(asked.r.ui.asked.length, 1, `asked: ${asked.r.ui.asked.join(' | ')}`);
  assert.match(asked.r.text, /fits 2 projects .*Which one\?/);
  assert.ok(exists(path.join(w.groups.builds, 'delta-shop', '.git')));
  untouched(w, path.join(w.groups.builds, 'delta-shop'));
  // By its place and folder, not in the map yet.
  const byFolder = await w.changed('get kits/builds/beta-blog', () => get(['kits/builds/beta-blog']));
  assert.equal(byFolder.r.code, 0, byFolder.r.text);
  assert.ok(exists(path.join(w.groups.builds, 'beta-blog', 'code', 'blog-beta-api', '.git')));
  untouched(w, path.join(w.groups.builds, 'beta-blog'));
  // One fit at a terminal: asked once, and no is no.
  const no = await w.unchanged('get alpha --in kits/builds, answered no', () => get(['alpha', '--in', 'kits/builds'], { interactive: true, answers: () => 'n' }), { reports: 1 });
  assert.equal(no.code, 1);
  assert.equal(no.ui.asked.length, 1);
});

test('a plain group without a rule: get still writes project.json after asking; a project another tool made in a place with a rule is seen by the next scan', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule3', find);
  const plain = await w.changed('get alex/shop-alpha --in clients', () => get(['alex/shop-alpha', '--in', 'clients'], { interactive: true, answers: () => 'y' }));
  assert.equal(plain.r.code, 0, plain.r.text);
  assert.ok(plain.r.ui.asked.some((q) => /Clone all of them into code\//.test(q)), plain.r.ui.asked.join(' | '));
  assert.ok(exists(path.join(w.groups.clients, 'shop-alpha', 'project.json')), 'the existing behaviour stays');
  // Another tool makes kits/builds/beta-blog with git alone; the next scan writes it into the map, and nothing into it.
  const root = path.join(w.groups.builds, 'beta-blog');
  w.sh(w.root, 'clone', '-q', 'https://github.com/team/blog-beta-project.git', root);
  for (const c of ['blog-beta-api', 'blog-beta-app']) w.sh(w.root, 'clone', '-q', `https://github.com/team/${c}.git`, path.join(root, 'code', c));
  const scan = await workspace(['map']);
  assert.equal(scan.code, 0, scan.text);
  const entry = mapOf(w).projects.find((p) => p.in === 'kits/builds' && p.name === 'beta-blog');
  assert.equal(entry.url, 'https://github.com/team/blog-beta-project.git');
  assert.deepEqual(entry.repos.map((r) => r.dir), ['code/blog-beta-api', 'code/blog-beta-app']);
  assert.equal(w.sh(root, 'status', '--porcelain', '--untracked-files=all'), '');
  assert.ok(!exists(path.join(root, 'project.json')));
});

test('restore of a project of a place with a naming rule writes nothing into it either', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule4', find);
  await workspace(['find', '--in', 'kits/builds', '--add']);
  const r = await workspace(['restore', 'https://github.com/alex/brain.git', '--with-projects', '--yes']);
  assert.equal(r.code, 0, r.text);
  const root = path.join(w.groups.builds, 'alpha-shop');
  assert.ok(exists(path.join(root, 'code', 'shop-alpha-app', '.git')));
  assert.ok(fs.statSync(path.join(root, 'apps')).isDirectory());
  untouched(w, root);
  untouched(w, path.join(w.groups.builds, 'beta-blog'));
});
