// The Hosting block of a project's page (HG6): nothing for a project without a panel (and nothing when the route is
// missing or fails); for one with a panel, its site in plain words, live or not, its staging copy and the last deploy,
// and a panel that needs him said as such. A row opens the project's Connectors.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
let answer = { panels: [] };
const asked = [];
globalThis.fetch = async (u) => {
  asked.push(String(u));
  if (answer === 'fail') return { status: 404, ok: false, json: async () => ({ error: 'no such route' }) };
  return { status: 200, ok: true, json: async () => answer };
};
const { h } = await import('../../web/lib.js');
const P = await import('../../web/projecthosting.js');

const site = { name: 'Shop', slug: 'shop', domain: 'shop.example.com', live: true, lastDeploy: '2026-12-19 14:15' };
const panel = { name: 'sixpanel', title: 'SixPanel', host: 'panel.example.com', state: 'ok', site, copies: [{ ...site, name: 'Shop (staging)', domain: 'staging.shop.example.com', live: false, lastDeploy: '2026-12-20 09:00' }], sites: 3 };

test('a project without a panel, or an older computer: the block draws nothing', async () => {
  const box = h('div');
  await P.hostingBlock(box, '/w/plain');
  assert.equal(box.children.length, 0);
  assert.match(asked[0], /\/api\/connectors\/hosting\?project=%2Fw%2Fplain$/);
  answer = 'fail';
  await P.hostingBlock(box, '/w/plain');
  assert.equal(box.children.length, 0);
});

test('a linked panel: which panel, the site, live or a staging copy, the last deploy', async () => {
  assert.deepEqual(P.hostingRows([panel]), [{ title: 'SixPanel · panel.example.com', attn: false,
    lines: ['Shop · shop.example.com', 'Live, last deploy 2026-12-19 14:15', 'Shop (staging) · staging.shop.example.com', 'Staging copy, last deploy 2026-12-20 09:00'] }]);
  assert.deepEqual(P.hostingRows([{ ...panel, site: { ...site, live: false, lastDeploy: null }, copies: [] }])[0].lines, ['Shop · shop.example.com', 'Not live yet']);
  assert.deepEqual(P.hostingRows([{ ...panel, site: null }])[0].lines, [P.NO_SITE]);
  for (const s of ['key', 'renew', 'unreached']) assert.deepEqual(P.hostingRows([{ ...panel, state: s, site: null }])[0], { title: 'SixPanel · panel.example.com', lines: [P.STATE_WORDS[s]], attn: true });
  answer = { panels: [panel] };
  const box = h('div');
  await P.hostingBlock(box, '/w/shop');
  const words = texts(box);
  assert.equal(words[0], 'Hosting');
  assert.ok(words.includes('Live, last deploy 2026-12-19 14:15'));
  const row = byClass(box, 'pj-hosting')[0];
  assert.equal(row.tag, 'a');
  assert.match(String(row.href || row.attrs.href), /#\/connectors\?project=%2Fw%2Fshop$/);
});

test('the project page draws the block under its repositories, for every project, and asks only through it', () => {
  const src = fs.readFileSync(new URL('../../web/projects.js', import.meta.url), 'utf8');
  assert.match(src, /reposBox, resultBox,\n\s+hostingBox,\n\s+needsBox,/);
  assert.match(src, /hostingBlock\(hostingBox, p\.dir\)/);
});
