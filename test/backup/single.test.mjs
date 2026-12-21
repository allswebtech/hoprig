// Export and import of one kind of thing: no secret in any export, an import shows what it would do and writes nothing
// until the yes, what is already here stays, a task is added and never runs, a skill only through its own review.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitWorld } from '../workspace/gitfix.mjs';
import { treeHash } from '../move/helpers.mjs';

const MARK = 'MARKVALUE-single-2b7a';
const w = gitWorld('bk-single');
const A = w.computer('alpha');
const B = w.computer('beta');
test.after(() => w.cleanup());
const S = await import('../../src/backup/single.mjs');
const put = (f, t) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t, { mode: 0o600 });
};
for (const c of [A, B]) fs.mkdirSync(path.join(c.ws, 'ai_brain', 'work'), { recursive: true });
const cfgOf = (c) => ({ workspaceDir: c.ws });

A.use();
put(path.join(A.env.HOPRIG_PROFILES_DIR, 'shop-api.env'), `LABEL="Shop API"\nANTHROPIC_API_KEY=${MARK}\nANTHROPIC_BASE_URL=https://user:${MARK}@api.example.test/v1?k=${MARK}\n`);
put(path.join(A.env.HOPRIG_PROFILES_DIR, 'team.env'), `LABEL="Team"\nSIGNIN=claude\nCLAUDE_CODE_OAUTH_TOKEN=${MARK}\n`);
put(path.join(A.env.HOPRIG_CONFIG_DIR, 'connectors.json'), JSON.stringify({ v: 1, list: [{ name: 'shopdb', kind: 'program', command: 'shop-mcp', args: ['--token', MARK], secrets: [{ name: 'TOKEN', env: 'SHOP_TOKEN' }], scope: { project: path.join(A.home, 'Workspace', 'projects', 'shop') }, off: [] }], removed: [] }));
put(path.join(A.env.HOPRIG_CONFIG_DIR, 'connectors', 'shopdb.env'), `TOKEN="${MARK}"\n`);
put(path.join(A.ws, 'ai_brain', 'work', 'tasks.json'), `${JSON.stringify({ items: [{ id: 'ship-it', title: 'Ship it', status: 'open', project: 'shop', work: { runAt: '07:30', brief: 'go' }, runs: [{ at: 1 }] }, { id: 'blog', title: 'Write the blog', status: 'open', project: 'blog' }] }, null, 2)}\n`);
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
saveConfig({ claudeArgs: ['--verbose'], server: { port: 1 } });

const docs = {};
test('alpha exports each kind: no key, no sign-in, no address with a secret in it', async () => {
  A.use();
  for (const k of S.KINDS) {
    docs[k] = await S.exportOne(k, { cfg: cfgOf(A), home: A.home, ...(k === 'tasks' ? { project: 'shop' } : {}) });
    assert.ok(!JSON.stringify(docs[k]).includes(MARK), `${k} holds no secret`);
  }
  assert.deepEqual(docs.providers.items.map((p) => [p.name, p.address || null]), [['shop-api', 'https://api.example.test/v1'], ['team', null]]);
  assert.equal(docs.connectors.items[0].args[1], '•••');
  assert.deepEqual(docs.tasks.items.map((t) => t.id), ['ship-it'], 'only the project asked for');
  assert.equal(docs.tasks.items[0].runs, undefined);
  assert.deepEqual(docs.settings.items[0], { claudeArgs: ['--verbose'] }, 'only the settings a move carries');
});

test('beta looks first and nothing is written; then the yes adds what is new and keeps what is here', async () => {
  B.use();
  put(path.join(B.env.HOPRIG_PROFILES_DIR, 'team.env'), 'LABEL="Mine"\n');
  put(path.join(B.ws, 'ai_brain', 'work', 'tasks.json'), `${JSON.stringify({ items: [{ id: 'ship-it', title: 'Another task with that id', status: 'open' }] }, null, 2)}\n`);
  const before = treeHash(B.home);
  const looks = {};
  for (const k of S.KINDS) looks[k] = await S.lookImport(docs[k], { cfg: cfgOf(B), home: B.home });
  assert.deepEqual(treeHash(B.home), before, 'a look writes nothing');
  assert.deepEqual(looks.providers.rows.map((r) => [r.name, r.state]), [['shop-api', 'new'], ['team', 'here']]);
  assert.match(looks.connectors.rows[0].what, /^starts shop-mcp --token •••$/);
  assert.deepEqual(looks.tasks.rows.map((r) => r.state), ['changes']);

  const p = await S.applyImport(docs.providers, { cfg: cfgOf(B), home: B.home });
  assert.deepEqual([p.added, p.kept], [['shop-api'], ['team']]);
  const { readOwnProfile } = await import('../../src/profiles.mjs');
  const shop = readOwnProfile('shop-api');
  assert.equal(shop.env.ANTHROPIC_BASE_URL, 'https://api.example.test/v1');
  assert.equal(shop.env.ANTHROPIC_API_KEY, undefined, 'its key is asked for on its page');
  assert.equal(readOwnProfile('team').label, 'Mine', 'the one here stays');

  const c = await S.applyImport(docs.connectors, { cfg: cfgOf(B), home: B.home });
  assert.deepEqual(c.added, ['shopdb']);
  const { getDef } = await import('../../src/connectors/store.mjs');
  assert.equal(getDef('shopdb').scope.project, path.join(B.home, 'Workspace', 'projects', 'shop'), 'rewritten for this home');
  assert.ok(!fs.existsSync(path.join(B.env.HOPRIG_CONFIG_DIR, 'connectors', 'shopdb.env')), 'no key came with it');

  const t = await S.applyImport(docs.tasks, { cfg: cfgOf(B), home: B.home });
  assert.deepEqual(t.added, ['Ship it']);
  const items = JSON.parse(fs.readFileSync(path.join(B.ws, 'ai_brain', 'work', 'tasks.json'), 'utf8')).items;
  assert.equal(items.length, 2);
  const mine = items.find((x) => x.title === 'Ship it');
  assert.notEqual(mine.id, 'ship-it', 'a clash of ids gets a new one');
  assert.deepEqual(mine.work, { brief: 'go' }, 'added, never run: no time to run by itself');

  await S.applyImport(docs.settings, { cfg: cfgOf(B), home: B.home });
  assert.deepEqual(loadConfig().claudeArgs, ['--verbose']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(B.env.HOPRIG_CONFIG_DIR, 'config.json'), 'utf8')).server, undefined, 'never a key of the computer itself');
});

test('skills come only through their own review: the import gives the commands; a file that is not an export is refused', async () => {
  B.use();
  const doc = { hoprig: 'export', kind: 'skills', v: 1, made: 1, items: [{ name: 'tidy', source: { repo: 'someone/skills', path: 'tidy', commit: 'a'.repeat(40) } }, { name: 'web', source: { catalogId: 'web-check' } }] };
  const r = await S.applyImport(doc, { cfg: cfgOf(B), home: B.home });
  assert.deepEqual(r.commands, ['hoprig skills add someone/skills/tidy', 'hoprig skills add web-check']);
  assert.throws(() => S.readExport('{"hoprig":"backup"}'), /not an export of Hoprig/);
  assert.throws(() => S.readExport({ hoprig: 'export', kind: 'tasks', v: 2, items: [] }), /newer Hoprig/);
});
