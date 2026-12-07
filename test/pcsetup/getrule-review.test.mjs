// The review's cases for the naming rule and the look-up of a place with one (kits/builds in the { find: true } world
// of dryrun-fixture.mjs); the first cases are in getrule.test.mjs, what both share in getrule-world.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SHELL_STANDINS } from '../seal.mjs';
import { dryWorld } from './dryrun-fixture.mjs';
import { LOCK, exists, find, get, jsonOf, mapOf, untouched, workspace } from './getrule-world.mjs';


test('get <owner/name> or <git address> --in a place with a rule follows the rule: its folder, its code repositories, the map entry', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-spec', find);
  const r = await w.changed('get alex/shop-alpha-project --in kits/builds', () => get(['alex/shop-alpha-project', '--in', 'kits/builds', '--json']));
  assert.equal(r.r.code, 0, r.r.text);
  const out = jsonOf(r.r).projects[0];
  assert.deepEqual([out.result, out.folder, out.dir], ['cloned', 'alpha-shop', path.join(w.groups.builds, 'alpha-shop')]);
  assert.ok(exists(path.join(w.groups.builds, 'alpha-shop', 'code', 'shop-alpha-app', '.git')));
  assert.deepEqual(mapOf(w).projects.find((p) => p.name === 'alpha-shop').repos.map((x) => x.dir), ['code/shop-alpha-app', 'code/shop-alpha-web']);
  untouched(w, path.join(w.groups.builds, 'alpha-shop'));
  const a = await w.changed('get <address> --in kits/builds', () => get(['https://github.com/team/blog-beta-project.git', '--in', 'kits/builds', '--json']));
  assert.equal(a.r.code, 0, a.r.text);
  assert.equal(jsonOf(a.r).projects[0].folder, 'beta-blog');
  assert.deepEqual(mapOf(w).projects.find((p) => p.name === 'beta-blog').repos.map((x) => x.dir), ['code/blog-beta-api', 'code/blog-beta-app', 'code/blog-beta-web']);
  // One that does not fit the rule is refused plainly, and nothing changes.
  const no = await w.unchanged('get alex/zine-gamma-app --in kits/builds', () => get(['alex/zine-gamma-app', '--in', 'kits/builds']), { reports: 1 });
  assert.equal(no.code, 1);
  assert.match(no.text, /alex\/zine-gamma-app does not fit the naming rule of kits\/builds \(\{project\}-\{product\}-project\)/);
});

test('get <bare repository name> --in a place with a rule is that repository', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-bare', find);
  const r = await w.changed('get shop-alpha-project --in kits/builds', () => get(['shop-alpha-project', '--in', 'kits/builds', '--json']));
  assert.equal(r.r.code, 0, r.r.text);
  assert.equal(jsonOf(r.r).projects[0].folder, 'alpha-shop');
});

test('a get by rule whose clone fails leaves the map as it was, and its retry is hoprig get <place>/<folder>', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-fail', find);
  const objects = path.join(w.server, 'team', 'blog-beta-project.git', 'objects');
  fs.rmSync(objects, { recursive: true });
  fs.mkdirSync(objects);
  const before = fs.readFileSync(path.join(w.ws, 'ai_brain', 'workspace.json'), 'utf8');
  const r = await get(['blog', '--in', 'kits/builds', '--json']);
  assert.equal(r.code, 1);
  const out = jsonOf(r).projects[0];
  assert.equal(out.result, 'failed');
  assert.match(out.message, /retry: hoprig get kits\/builds\/beta-blog$/);
  assert.equal(fs.readFileSync(path.join(w.ws, 'ai_brain', 'workspace.json'), 'utf8'), before, 'no entry for what no computer has');
});

test('one folder in a place whatever its letter case, one address once: find --add, --place-it and get by rule', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-once', find);
  await workspace(['find', '--in', 'kits/builds', '--add']);
  // The same address under a second folder: refused, naming the entry it has.
  const again = await w.unchanged('find --place-it of an address the map has', () => workspace(['find', '--in', 'kits/builds', '--place-it', 'alex/shop-alpha-project', 'second']), LOCK);
  assert.equal(again.code, 1);
  assert.match(again.text, /alex\/shop-alpha-project is in the map already, as kits\/builds\/alpha-shop: one repository is in the map once/);
  // A folder that differs only in letter case from the map's: never a second project there.
  const m = mapOf(w);
  m.projects = m.projects.filter((p) => p.name !== 'beta-blog').concat([{ name: 'Beta-Blog', in: 'kits/builds', url: 'https://github.com/alex/x-other-project.git', repos: [] }]);
  fs.writeFileSync(path.join(w.ws, 'ai_brain', 'workspace.json'), JSON.stringify(m, null, 2) + '\n');
  const g = await w.unchanged('get blog --in kits/builds (a case twin in the map)', () => get(['blog', '--in', 'kits/builds', '--json']), { reports: 1 });
  assert.equal(g.code, 1);
  assert.match(jsonOf(g).projects[0].message, /kits\/builds\/Beta-Blog is in the map already for another repository .*: beta-blog would be the same folder/);
  const add = await w.unchanged('find --add with a case twin in the map', () => workspace(['find', '--in', 'kits/builds', '--add', '--json']), LOCK);
  assert.deepEqual(jsonOf(add).added, [], 'beta-blog counts as in the map');
});

test('a repository renamed on the hosting site is not added again', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-rename', find);
  await workspace(['find', '--in', 'kits/builds', '--add']);
  const o = path.join(w.server, 'alex');
  fs.renameSync(path.join(o, 'shop-alpha-project.git'), path.join(o, 'shop-alfa-project.git'));
  fs.symlinkSync(path.join(o, 'shop-alfa-project.git'), path.join(o, 'shop-alpha-project.git'));
  fs.writeFileSync(path.join(o, 'renamed.json'), JSON.stringify({ 'shop-alpha-project': 'shop-alfa-project' }));
  const r = await w.unchanged('find --add after a rename', () => workspace(['find', '--in', 'kits/builds', '--add', '--json']), LOCK);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(jsonOf(r).added, []);
  assert.ok(jsonOf(await workspace(['find', '--in', 'kits/builds', '--json'])).inMap.includes('kits/builds/alpha-shop'));
});

test('get --in checks the place before any look-up; on a map of version 1 the refusal says groups need the upgrade', async (tc) => {
  const w = await dryWorld(tc, 'getrule-v1');
  const r = await w.unchanged('get nothere --in projects --dry-run', () => get(['nothere', '--in', 'projects', '--dry-run']));
  assert.equal(r.code, 1);
  assert.match(r.text, /"projects" is not a group or a held folder of the workspace map \(groups need a map of version 2: {2}hoprig workspace map --upgrade\)/);
  assert.doesNotMatch(r.text, /no repository/, 'the hosting site was not asked');
});

test('an organisation whose login starts with "-" is never passed to gh', async () => {
  const { githubOwners } = await import('../../src/pcsetup/workspace.mjs');
  const run = async (argv) => ({ ok: true, stdout: argv.includes('user/orgs') ? '-help\n--json\nteam\n' : 'alex\n' });
  assert.deepEqual(await githubOwners(run), ['alex', 'team']);
});

test('a get by rule whose code repository fails to clone keeps it in the map, and the retry fetches it', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-codefail', find);
  const broken = path.join(w.server, 'team', 'blog-beta-api.git');
  fs.rmSync(path.join(broken, 'objects'), { recursive: true });
  fs.mkdirSync(path.join(broken, 'objects'));
  const r = await get(['blog', '--in', 'kits/builds', '--json']);
  const out = jsonOf(r).projects[0];
  assert.deepEqual([r.code, out.result, out.ok], [1, 'cloned', false]);
  const entry = () => mapOf(w).projects.find((p) => p.in === 'kits/builds' && p.name === 'beta-blog');
  assert.deepEqual(entry().repos.map((x) => x.dir).sort(), ['code/blog-beta-api', 'code/blog-beta-app', 'code/blog-beta-web'], 'the map has every code repository the rule found');
  // The server is repaired: the retry the message names clones what is missing.
  fs.rmSync(broken, { recursive: true });
  w.sh(w.root, 'clone', '-q', '--bare', path.join(w.server, 'team', 'blog-beta-app.git'), broken);
  const again = await get(['kits/builds/beta-blog', '--json']);
  assert.equal(again.code, 0, again.text);
  assert.ok(fs.existsSync(path.join(w.groups.builds, 'beta-blog', 'code', 'blog-beta-api', '.git')), 'cloned by the retry');
  assert.ok(entry().repos.some((x) => x.dir === 'code/blog-beta-api'));
});

test('one organisation GitHub does not list (single sign-on): the look-up uses the other accounts and names it', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-sso', find);
  process.env.FAKE_GH_SAML = 'team'; // the stand-in refuses team's list as GitHub does under single sign-on
  tc.after(() => delete process.env.FAKE_GH_SAML);
  const f = await w.unchanged('find with one account not listed', () => workspace(['find', '--in', 'kits/builds', '--json']));
  assert.equal(f.code, 0, f.text);
  const j = jsonOf(f);
  assert.deepEqual(j.owners, ['alex']);
  assert.match(j.unlisted[0].why, /GitHub did not list the repositories of team: GraphQL: Resource protected by organization SAML enforcement/);
  assert.ok(j.found.some((p) => p.folder === 'alpha-shop'), 'the own account\'s project is found');
  const plain = await workspace(['find', '--in', 'kits/builds']);
  assert.match(plain.text, /GitHub did not list the repositories of team: .*: its repositories were not looked at/);
  const g = await get(['shop', '--in', 'kits/builds', '--json']);
  assert.equal(g.code, 0, g.text);
  assert.equal(jsonOf(g).projects[0].result, 'cloned');
  // A repository named in that account: its own reason, not "no such repository".
  const t = await w.unchanged('get team/… --in with team not listed', () => get(['team/blog-beta-project', '--in', 'kits/builds', '--json']), { reports: 1 });
  assert.equal(t.code, 1);
  assert.match(jsonOf(t).projects[0].message, /GitHub did not list the repositories of team/);
});

test('an address on another host in a place with a naming rule is refused, never matched to the GitHub repository of that name', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-host', find);
  for (const addr of ['https://gitlab.example.com/alex/shop-alpha-project.git', 'git@gitlab.example.com:alex/shop-alpha-project.git', 'https://notgithub.com/alex/shop-alpha-project.git']) {
    const dry = await w.unchanged(`get ${addr} --in --dry-run`, () => get([addr, '--in', 'kits/builds', '--dry-run']));
    assert.equal(dry.code, 1, dry.text);
    assert.match(dry.text, /is not on GitHub, and a place with a naming rule looks its projects up on GitHub: nothing was fetched/);
    const r = await w.unchanged(`get ${addr} --in`, () => get([addr, '--in', 'kits/builds', '--json']), { reports: 1 });
    assert.equal(r.code, 1);
    assert.equal(jsonOf(r).projects[0].result, 'refused');
  }
  assert.ok(!fs.existsSync(path.join(w.groups.builds, 'alpha-shop')));
  // The GitHub address of the same repository is still fetched by the rule.
  const ok = await get(['https://github.com/alex/shop-alpha-project.git', '--in', 'kits/builds', '--json']);
  assert.equal(jsonOf(ok).projects[0].result, 'cloned', ok.text);
});

test('two parents in two accounts that give one folder: the refusal suggests owner/name, and that command fetches it', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-twoowners', find);
  const seed = path.join(w.root, 'seed', 'team', 'shop-alpha-project');
  fs.mkdirSync(seed, { recursive: true });
  fs.writeFileSync(path.join(seed, 'README.md'), '# other\n');
  w.sh(seed, 'init', '-q', '-b', 'main');
  w.sh(seed, 'add', '-A');
  w.sh(seed, 'commit', '-q', '-m', 'start');
  w.sh(w.root, 'clone', '-q', '--bare', seed, path.join(w.server, 'team', 'shop-alpha-project.git'));
  const a = await w.unchanged('get shop --in (two parents, one folder)', () => get(['shop', '--in', 'kits/builds', '--json']), { reports: 1 });
  const o = jsonOf(a).projects[0];
  assert.equal(a.code, 1);
  assert.deepEqual(o.choices.sort(), ['alex/shop-alpha-project', 'team/shop-alpha-project']);
  assert.match(o.message, /name the repository, for example {2}hoprig get (alex|team)\/shop-alpha-project --in kits\/builds/);
  const c = await get([o.choices.find((x) => x.startsWith('team/')), '--in', 'kits/builds', '--json']);
  assert.deepEqual([c.code, jsonOf(c).projects[0].result], [0, 'cloned'], c.text);
  assert.equal(w.sh(path.join(w.groups.builds, 'alpha-shop'), 'remote', 'get-url', 'origin').trim().endsWith('team/shop-alpha-project.git'), true);
});

test('the dashboard\'s and Tia\'s get of <place>/<folder> that only the hosting site has fetches it by the rule', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-dash', find);
  const { cloneProject } = await import('../../src/pcsetup/project.mjs');
  const { makeUi } = await import('../../src/setup/ui.mjs');
  const lines = [];
  const ui = makeUi({ interactive: false, write: (s) => lines.push(String(s)) });
  let got = null;
  const code = await cloneProject('kits/builds/beta-blog', { ui, onDone: (r) => (got = r) });
  assert.equal(code, 0, lines.join(''));
  assert.deepEqual([got.result, got.found && got.found.parent], ['cloned', 'team/blog-beta-project']);
  assert.ok(fs.existsSync(path.join(w.groups.builds, 'beta-blog', '.git')));
  assert.ok(mapOf(w).projects.some((p) => p.in === 'kits/builds' && p.name === 'beta-blog'), 'its entry is in the map');
  // The route the page and Tia call accepts such a name and says where it goes.
  const { Readable } = await import('node:stream');
  const { pcsetupFeature } = await import('../../src/pcsetup/feature.mjs');
  const sctx = { readJson: async (req) => req.body || {}, backend: { list: async () => [], create: async () => {} }, deck: { launcher: () => ['node', 'x'] } };
  let started = null;
  const f = pcsetupFeature(sctx, { sys: { platform: 'linux', has: () => false, run: async () => ({ ok: false, stdout: '', stderr: '' }), env: process.env, home: process.env.HOME }, projectsDir: () => w.projects, run: async () => ({ ok: false, stdout: '', stderr: '' }), cloneProject: async (spec) => ((started = spec), 0) });
  const [, , route] = f.routes.find(([m, re]) => m === 'POST' && re.test('/api/pcsetup/project/clone'));
  const r = await route(Object.assign(Readable.from([]), { body: { spec: 'kits/builds/alpha-shop' } }));
  assert.deepEqual([r.started, r.name, r.place, r.dir], [true, 'alpha-shop', 'kits/builds', path.join(w.groups.builds, 'alpha-shop')]);
  for (let i = 0; i < 100 && started === null; i++) await new Promise((res) => setTimeout(res, 20));
  assert.equal(started, 'kits/builds/alpha-shop');
});

test('find --add and --place-it leave out a code repository the map has under another project', SHELL_STANDINS, async (tc) => {
  const w = await dryWorld(tc, 'getrule-codeonce', find);
  const m = mapOf(w);
  m.projects.find((p) => p.name === 'shop').repos.push({ dir: 'code/shop-alpha-app', url: 'https://github.com/alex/shop-alpha-app.git' });
  fs.writeFileSync(path.join(w.ws, 'ai_brain', 'workspace.json'), JSON.stringify(m, null, 2) + '\n');
  const count = () => mapOf(w).projects.flatMap((p) => [p.url, ...(p.repos || []).map((x) => x.url)]).filter((u) => /shop-alpha-app\.git$/.test(u || '')).length;
  const dry = await w.unchanged('find --add --dry-run', () => workspace(['find', '--in', 'kits/builds', '--add', '--dry-run', '--json']));
  assert.ok(jsonOf(dry).notAdded.some((n) => n.repo === 'alex/shop-alpha-app' && /in the map already, as shop\/code\/shop-alpha-app/.test(n.why)), dry.text);
  const r = await workspace(['find', '--in', 'kits/builds', '--add', '--json']);
  assert.ok(jsonOf(r).added.includes('kits/builds/alpha-shop'));
  assert.equal(count(), 1, 'the address is in the map once');
  const plain = await workspace(['find', '--in', 'kits/builds', '--add']);
  assert.equal(plain.code, 0);
  // --place-it: the same rule for the code repositories it records.
  const m2 = mapOf(w);
  m2.projects = m2.projects.filter((p) => p.name !== 'alpha-shop');
  fs.writeFileSync(path.join(w.ws, 'ai_brain', 'workspace.json'), JSON.stringify(m2, null, 2) + '\n');
  const p = await workspace(['find', '--in', 'kits/builds', '--place-it', 'alex/shop-alpha-project', 'alpha-shop', '--json']);
  assert.equal(p.code, 0, p.text);
  assert.ok(!jsonOf(p).entry.repos.some((x) => /shop-alpha-app/.test(x.url)));
  assert.equal(count(), 1);
});
