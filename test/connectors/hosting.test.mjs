// The Hosting block's reader (HG6): only a project with a panel connector on asks the panel; it asks once a minute at
// most, with the connector's own key, through list_projects; the site is found by the project's repository, then by
// its sixpanel.json domain; a live site and its staging copy; the last deploy in plain words; nothing of the key in
// the answer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { panelStandin } from '../standin/panel.mjs';

const box = sandbox('connectors-hosting');
test.after(() => box.cleanup());
const H = await import('../../src/connectors/hosting.mjs');
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { addDef, switchProject } = await import('../../src/connectors/store.mjs');
const { writeSecrets } = await import('../../src/connectors/secrets.mjs');
const { TOKEN_SECRET } = await import('../../src/connectors/pair.mjs');

const TOKEN = 'standin-' + 'panel-token-hosting-31ab';
const SHOP = path.join(box.home, 'shop');
const PLAIN = path.join(box.home, 'plain');
fs.mkdirSync(path.join(SHOP, 'code', 'web', '.git'), { recursive: true });
fs.writeFileSync(path.join(SHOP, 'code', 'web', '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:Example/Shop-Web.git\n');
fs.writeFileSync(path.join(SHOP, 'code', 'web', 'sixpanel.json'), JSON.stringify({ version: 1, domains: [{ name: 'shop.example.com', primary: true }] }));
fs.mkdirSync(PLAIN, { recursive: true });

const WEBSITES = [
  { type: 'node', slug: 'shop', name: 'Shop', live: true, primaryDomain: 'shop.example.com', domains: ['shop.example.com (https)'], source: { type: 'git', repo: 'https://github.com/example/shop-web.git', branch: 'main' }, liveRelease: '20261219-141503' },
  { type: 'node', slug: 'shop-staging', name: 'Shop (staging)', live: false, primaryDomain: 'staging.shop.example.com', domains: [], source: { type: 'git', repo: 'https://github.com/example/shop-web', branch: 'main' }, liveRelease: '20261220-090000' },
  { type: 'static', slug: 'blog', name: 'Blog', live: true, primaryDomain: 'blog.example.com', domains: [], source: { type: 'git', repo: 'https://github.com/example/blog' }, liveRelease: null },
];
let panel = panelStandin({ token: TOKEN, websites: WEBSITES });
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {} };
const f = connectorsFeature(ctx, { panelFetch: (u, i) => panel.fetch(u, i) });
const get = (q) => {
  const u = new URL(`/api/connectors/hosting?${new URLSearchParams(q)}`, 'http://x');
  const r = f.routes.find(([m, re]) => m === 'GET' && re.test(u.pathname));
  return r[2]({ headers: {} }, r[1].exec(u.pathname), u.searchParams);
};

test('the pieces: a repository as one key, a release id in words, a fenced answer read as data', () => {
  assert.equal(H.repoKey('git@github.com:Example/Shop-Web.git'), 'github.com/example/shop-web');
  assert.equal(H.repoKey('https://github.com/example/shop-web.git/'), 'github.com/example/shop-web');
  assert.equal(H.repoKey('ssh://git@gitlab.example.com/team/sub/app.git'), 'gitlab.example.com/sub/app');
  assert.equal(H.repoKey('not a repo'), null);
  assert.equal(H.deployWords('20261219-141503'), '2026-12-19 14:15 UTC', 'a release id is the panel\'s UTC time');
  assert.equal(H.deployWords({ at: '2026-12-19T14:15:03Z' }), '2026-12-19 14:15 UTC');
  assert.equal(H.deployWords(null), null);
  assert.deepEqual(H.resultJson({ content: [{ type: 'text', text: '<untrusted source="panel">{"websites":[]}</untrusted>' }] }), { websites: [] });
  assert.equal(H.resultJson({ content: [{ type: 'text', text: 'Error: no' }] }), null);
});

test('no panel connector for the project: nothing is asked and nothing is shown', async () => {
  assert.deepEqual(await get({ project: SHOP }), { panels: [] });
  assert.deepEqual(panel.notes, []);
  await assert.rejects(get({}), { status: 400 });
});

test('a linked panel: the project\'s site by its repository, live, its staging copy, the last deploy; the key in no answer', async () => {
  addDef({ name: 'sixpanel', kind: 'address', url: 'https://panel.example.com/mcp', secrets: [TOKEN_SECRET], scope: { project: SHOP }, title: 'SixPanel', panel: 'sixpanel', link: { expires: Date.now() + 80 * 864e5, reach: 'shop' } });
  writeSecrets('sixpanel', { token: TOKEN });
  const a = await get({ project: SHOP });
  assert.deepEqual(a, { panels: [{ name: 'sixpanel', title: 'SixPanel', host: 'panel.example.com', state: 'ok', sites: 3,
    site: { name: 'Shop', slug: 'shop', domain: 'shop.example.com', live: true, lastDeploy: '2026-12-19 14:15 UTC' },
    copies: [{ name: 'Shop (staging)', slug: 'shop-staging', domain: 'staging.shop.example.com', live: false, lastDeploy: '2026-12-20 09:00 UTC' }] }] });
  assert.ok(!JSON.stringify(a).includes(TOKEN));
  assert.deepEqual(panel.notes.map((n) => [n.method, n.tool, n.right]), [['initialize', undefined, true], ['notifications/initialized', undefined, true], ['tools/call', 'list_projects', true]]);
  // Once a minute at most: the second look is the first one's answer.
  await get({ project: SHOP });
  assert.equal(panel.notes.length, 3);
  // A project the connector is not for gets nothing; one turned off here gets nothing either.
  assert.deepEqual(await get({ project: PLAIN }), { panels: [] });
  switchProject('sixpanel', SHOP, false);
  assert.deepEqual(await get({ project: SHOP }), { panels: [] });
  switchProject('sixpanel', SHOP, true);
});

test('by its sixpanel.json domain when no repository matches; one site when the key reaches only one; unreached said', async () => {
  const signs = { repos: new Set(), domains: new Set(['blog.example.com']) };
  const sites = H.sitesOf({ websites: WEBSITES });
  assert.equal(H.matchSite(sites, signs).site.slug, 'blog');
  assert.equal(H.matchSite([sites[2]], { repos: new Set(), domains: new Set() }).site.slug, 'blog');
  assert.equal(H.matchSite(sites, { repos: new Set(), domains: new Set() }).site, null, 'several sites and no sign: none named');
  assert.equal(H.sitesOf({ sixammart: [{ slug: 'mart', name: 'Mart', live: true, primaryDomain: 'mart.example.com', lastDeploy: '20261201-080000' }] })[0].lastDeploy, '2026-12-01 08:00 UTC');
  panel = panelStandin({ down: true });
  const a = await get({ project: SHOP, fresh: '1' });
  assert.equal(a.panels[0].state, 'unreached');
  assert.equal(a.panels[0].site, null);
  panel = panelStandin({ token: 'standin-' + 'another-token-0000', websites: WEBSITES });
  assert.equal((await get({ project: SHOP, fresh: '1' })).panels[0].state, 'unreached', 'the panel\'s gate answers a wrong key with a bare 404');
});

test('a panel that names what each staging copy is of (testCopyOf): the copies by that field; a panel without it, the guess', () => {
  const signs = { repos: new Set(['github.com/example/shop-web']), domains: new Set(['blog.example.com']) };
  const told = [
    { ...WEBSITES[1], testCopyOf: null }, // the same repository, not live, but a site of its own: no copy
    { ...WEBSITES[0], testCopyOf: null },
    { type: 'node', slug: 'shop-try', name: 'Shop (try)', live: false, primaryDomain: 'try.shop.example.com', domains: [], source: { type: 'git', repo: 'https://github.com/example/elsewhere' }, liveRelease: null, testCopyOf: 'shop' },
    { ...WEBSITES[2], testCopyOf: null },
    { type: 'static', slug: 'blog-copy', name: 'Blog (copy)', live: false, primaryDomain: 'copy.blog.example.com', domains: [], source: null, liveRelease: null, testCopyOf: 'blog' },
  ];
  const m = H.matchSite(H.sitesOf({ websites: told }), signs);
  assert.equal(m.site.slug, 'shop');
  assert.deepEqual(m.copies.map((c) => c.slug), ['shop-try']);
  // A staging copy is never taken for the project's site, also when it comes first and nothing is live.
  const first = H.matchSite(H.sitesOf({ websites: [{ ...WEBSITES[1], testCopyOf: 'shop' }, { ...WEBSITES[0], live: false, testCopyOf: null }] }), signs);
  assert.equal(first.site.slug, 'shop');
  assert.deepEqual(first.copies.map((c) => c.slug), ['shop-staging']);
  // Found by its domain: its copies by the field too.
  const blog = H.matchSite(H.sitesOf({ websites: told }), { repos: new Set(), domains: new Set(['blog.example.com']) });
  assert.deepEqual([blog.site.slug, blog.copies.map((c) => c.slug)], ['blog', ['blog-copy']]);
  // A shop project's copy, by its slug.
  const mart = H.sitesOf({ sixammart: [{ slug: 'mart', name: 'Mart', live: true, primaryDomain: 'mart.example.com', testCopyOf: null }, { slug: 'mart-test', name: 'Mart test', live: false, primaryDomain: 'test.mart.example.com', testCopyOf: 'mart' }] });
  assert.deepEqual(H.matchSite(mart, { repos: new Set(), domains: new Set(['mart.example.com']) }).copies.map((c) => c.slug), ['mart-test']);
  // A panel before 1.6.0 says nothing of copies: the same repository and not live is still taken as one.
  assert.deepEqual(H.matchSite(H.sitesOf({ websites: WEBSITES }), signs).copies.map((c) => c.slug), ['shop-staging']);
  assert.ok(!('copyOf' in H.matchSite(H.sitesOf({ websites: told }), signs).site), 'the block shows the same fields as before');
});

test('a key that reaches only the websites it made (a link code): list_projects names no copy, test_copy list does', async () => {
  // SixPanel 1.6.0, the look of 21 Dec 2026: a code's key reaches the websites it made, and list_projects lists only
  // those, never their staging copies; test_copy list names them, each with copyOf.
  const made = [{ ...WEBSITES[0], testCopyOf: null }];
  const copies = [{ kind: 'site', id: 'shop-t2', slug: 'shop-t2', name: 'Shop (staging: new header)', state: 'ready', type: 'node', copyOf: 'shop', url: 'https://shop-t2-fyew.temp.example.net/', address: 'temp' },
    { kind: 'site', id: 'blog-t1', slug: 'blog-t1', name: 'Blog (staging)', state: 'ready', type: 'static', copyOf: 'blog', url: 'https://blog-t1-a1b2.temp.example.net/', address: 'temp' }];
  panel = panelStandin({ token: TOKEN, websites: made, copies });
  const a = await get({ project: SHOP, fresh: '1' });
  assert.equal(a.panels[0].site.slug, 'shop');
  assert.deepEqual(a.panels[0].copies, [{ name: 'Shop (staging: new header)', slug: 'shop-t2', domain: 'shop-t2-fyew.temp.example.net', live: false, lastDeploy: null }]);
  assert.deepEqual(panel.notes.filter((n) => n.method === 'tools/call').map((n) => [n.tool, n.args && n.args.action, n.args && n.args.project]), [['list_projects', undefined, undefined], ['test_copy', 'list', 'shop']]);
  // A copy list it cannot read, or none: the site as it was, no copy.
  panel = panelStandin({ token: TOKEN, websites: made });
  assert.deepEqual((await get({ project: SHOP, fresh: '1' })).panels[0].copies, []);
  // A panel that says nothing of copies (before 1.6.0) is not asked for them.
  panel = panelStandin({ token: TOKEN, websites: [WEBSITES[0]], copies });
  await get({ project: SHOP, fresh: '1' });
  assert.deepEqual(panel.notes.filter((n) => n.method === 'tools/call').map((n) => n.tool), ['list_projects']);
});
