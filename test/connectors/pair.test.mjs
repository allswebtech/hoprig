// Link with a code (HG6, L3): he pastes the panel's line (its address and a one-time code) on the SixPanel card; Add
// trades the code at the panel's pair door and writes the key straight into the connector's key file. The code and
// the key are in no answer to the page, no list file and no review card; a wrong code adds nothing; seven days before
// the key ends the row is under Needs you, and Link again with a new line of the same panel replaces it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { panelStandin } from '../standin/panel.mjs';

const box = sandbox('connectors-pair');
test.after(() => box.cleanup());
const { connectorsFeature } = await import('../../src/connectors/feature.mjs');
const { readSecrets } = await import('../../src/connectors/secrets.mjs');
const { getDef } = await import('../../src/connectors/store.mjs');
const P = await import('../../src/connectors/pair.mjs');

const DAY = 24 * 3600_000;
const TOKEN = 'standin-' + 'panel-token-7c41e2a9b0';
const TOKEN2 = 'standin-' + 'panel-token-second-55d1';
const CODE = 'K7QM-4XPA';
const PROJ = path.join(box.home, 'shop');
fs.mkdirSync(PROJ, { recursive: true });
fs.writeFileSync(path.join(PROJ, 'sixpanel.json'), '{"version":1}');

let panel = panelStandin({ codes: [CODE], token: TOKEN, expires: new Date(Date.now() + 90 * DAY).toISOString(), projects: ['shop'] });
const ctx = { config: () => ({ server: { roots: [box.home] } }), readJson: async (req) => req.body || {} };
const f = connectorsFeature(ctx, { pairFetch: (u, i) => panel.fetch(u, i) });
const call = (method, url, body, headers = {}) => {
  const u = new URL(url, 'http://x');
  const r = f.routes.find(([m, re]) => m === method && re.test(u.pathname));
  if (!r) throw new Error(`no route ${method} ${u.pathname}`);
  return r[2]({ headers, body }, r[1].exec(u.pathname), u.searchParams);
};
const files = () => fs.readdirSync(box.root, { recursive: true }).map((n) => path.join(box.root, n)).filter((p) => fs.statSync(p).isFile());
const holding = (v) => files().filter((p) => fs.readFileSync(p, 'latin1').includes(v)).map((p) => path.relative(box.root, p).split(path.sep).join('/'));

test('the panel\'s line: its address and the code, https only, two words', () => {
  assert.deepEqual(P.parseLinkLine('https://panel.example.com K7QM-4XPA'), { origin: 'https://panel.example.com', code: 'K7QM-4XPA' });
  assert.deepEqual(P.parseLinkLine('  panel.example.com:8443   K7QM-4XPA \n'), { origin: 'https://panel.example.com:8443', code: 'K7QM-4XPA' });
  assert.deepEqual(P.parseLinkLine('https://panel.example.com/mcp K7QM-4XPA'), { origin: 'https://panel.example.com', code: 'K7QM-4XPA' }, 'the address of its connector: the door is the entry\'s');
  for (const [line, said] of [['', /Paste the line/], ['https://panel.example.com', /two words/], ['a b c', /two words/], ['http://panel.example.com K7QM-4XPA', /https/],
    ['https://panel.example.com K7QM_4XPA!', /letters, digits and dashes/], ['https://u:p@panel.example.com K7QM-4XPA', /as its card shows it/], ['https://-x-.example.com K7QM-4XPA', /host name/]]) {
    const r = P.parseLinkLine(line);
    assert.equal(r.code, undefined, line);
    assert.match(r.error, said, line);
  }
});

test('the trade: one POST with the code as its bearer, no redirect followed; the answer checked; each refusal one sentence', async () => {
  const p = panelStandin({ codes: ['ABCDEF'], token: TOKEN, expires: Date.now() + 3 * DAY, makes: true });
  const pair = { origin: 'https://panel.example.com', door: '/mcp/pair', code: 'ABCDEF' };
  const got = await P.exchange(pair, { fetchImpl: p.fetch });
  assert.equal(got.token, TOKEN);
  assert.ok(got.expires > Date.now() + 2 * DAY);
  assert.equal(got.reach, 'the websites it makes; changes, the dangerous ones asked on the panel');
  assert.deepEqual(p.notes, [{ door: 'pair', ok: true, inBody: false }], 'manual redirects, one call, the code only in its header');
  assert.deepEqual(await P.exchange(pair, { fetchImpl: p.fetch }), { error: P.PAIR_WORDS.refused }, 'a code works once');
  assert.deepEqual(await P.exchange(pair, { fetchImpl: panelStandin({ down: true }).fetch }), { error: P.PAIR_WORDS.noAnswer('panel.example.com') });
  const answering = (status, body) => async () => new Response(body, { status });
  assert.deepEqual(await P.exchange(pair, { fetchImpl: answering(429, '{}') }), { error: P.PAIR_WORDS.tooMany });
  assert.deepEqual(await P.exchange(pair, { fetchImpl: answering(302, '') }), { error: P.PAIR_WORDS.notPanel('panel.example.com') }, 'a redirect is not followed');
  for (const body of ['<html>', '{"token":"short"}', JSON.stringify({ token: `two words ${TOKEN}` }), 'x'.repeat(P.MAX_ANSWER + 1)]) {
    assert.deepEqual(await P.exchange(pair, { fetchImpl: answering(200, body) }), { error: P.PAIR_WORDS.notPanel('panel.example.com') }, body.slice(0, 30));
  }
  assert.equal((await P.exchange(pair, { fetchImpl: answering(200, JSON.stringify({ token: TOKEN })) })).expires, null, 'no expiry said: none kept');
  assert.equal(P.timeOf(1767225600), 1767225600000, 'seconds');
  assert.equal(P.timeOf('2027-01-01T00:00:00Z'), Date.UTC(2027, 0, 1));
  assert.equal(P.timeOf('soon'), null);
  assert.equal(P.reachOf({ projects: ['shop', 'blog', 7], permission: 'read' }), 'shop, blog; look only');
  assert.equal(P.reachOf({ permission: 'operate' }), 'the whole panel; changes, the dangerous ones asked on the panel');
  assert.equal(P.timeOf(undefined), null);
});

test('an answer longer than MAX_ANSWER: refused as no key, and the read stops at the cap', async () => {
  const pair = { origin: 'https://panel.example.com', door: '/mcp/pair', code: 'ABCDEF' };
  // A stand-in panel that answers 1 MB, starting like a real answer, 16 KB a read; it counts what was read of it.
  const CHUNK = 16 * 1024;
  const head = new TextEncoder().encode(JSON.stringify({ token: TOKEN, pad: '' }).slice(0, -2));
  let pulled = 0;
  let cancelled = false;
  const big = async () => new Response(new ReadableStream({
    pull(c) {
      if (pulled >= 1024 * 1024) return c.close();
      const part = pulled ? new Uint8Array(CHUNK).fill(0x61) : head;
      pulled += part.length;
      c.enqueue(part);
    },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
  assert.deepEqual(await P.exchange(pair, { fetchImpl: big }), { error: P.PAIR_WORDS.notPanel('panel.example.com') });
  // One read past the cap ends it (and a stream may fetch one chunk ahead): far from the whole megabyte.
  assert.ok(pulled <= P.MAX_ANSWER + 2 * CHUNK, `read ${pulled} bytes of 1 MB`);
  assert.equal(cancelled, true, 'the rest of the answer is not read');
});

test('Review: the card shows the panel\'s address and that a code is traded at Add; the code stays on the server', async () => {
  await assert.rejects(call('POST', '/api/connectors/review', { from: 'catalog', id: 'sixpanel', project: PROJ, line: 'http://panel.example.com K7QM-4XPA' }), { status: 400, message: /https/ });
  await assert.rejects(call('POST', '/api/connectors/review', { from: 'catalog', id: 'sixpanel', project: PROJ }), { status: 400, message: /Paste the line/ });
  const r = await call('POST', '/api/connectors/review', { from: 'catalog', id: 'sixpanel', project: PROJ, line: `https://panel.example.com ${CODE}` });
  const card = r.cards[0];
  assert.deepEqual([card.runs.address, card.needs, card.pair, card.authors, card.secrets], ['https://panel.example.com/mcp', 'code', true, true, []]);
  assert.ok(!JSON.stringify(r).includes(CODE), 'the code is not sent back to the page');
  assert.deepEqual(panel.notes, [], 'nothing is asked of the panel before Add');
});

test('Add: the code is traded, the key goes only into the key file, the row says when it ends', async () => {
  const r = await call('POST', '/api/connectors/review', { from: 'catalog', id: 'sixpanel', project: PROJ, line: `https://panel.example.com ${CODE}` });
  const a = await call('POST', '/api/connectors/add', { review: r.review, card: r.cards[0].id ?? 0, name: 'sixpanel', scope: { project: PROJ } });
  assert.equal(a.ok, true);
  assert.ok(!JSON.stringify(a).includes(TOKEN));
  const d = getDef('sixpanel');
  assert.deepEqual([d.url, d.panel, d.link.reach, d.secrets], ['https://panel.example.com/mcp', 'sixpanel', 'shop; changes, the dangerous ones asked on the panel', [{ name: 'token', header: 'Authorization', prefix: 'Bearer ' }]]);
  assert.ok(d.link.expires > Date.now() + 80 * DAY);
  assert.equal(readSecrets('sixpanel').token, TOKEN);
  assert.deepEqual(holding(TOKEN), ['config/connectors/sixpanel.env'], 'only the key file holds it');
  assert.deepEqual(holding(CODE), [], 'the code is nowhere on disk');
  const list = await call('GET', `/api/connectors?project=${encodeURIComponent(PROJ)}`);
  const row = list.connectors.find((c) => c.name === 'sixpanel');
  assert.deepEqual([row.link.ends, row.link.reach, row.can.link, row.secret], [null, 'shop; changes, the dangerous ones asked on the panel', true, 'key']);
  assert.ok(!JSON.stringify(list).includes(TOKEN));
  assert.equal(list.needs, 0);
  // The same review cannot trade again: its code is used up.
  await assert.rejects(call('POST', '/api/connectors/add', { review: r.review, card: 0, name: 'sixpanel-2', scope: 'all' }), { status: 404 });
});

test('a wrong or used code adds nothing and keeps no key', async () => {
  const r = await call('POST', '/api/connectors/review', { from: 'catalog', id: 'sixpanel', project: PROJ, line: 'https://panel.example.com WRONG-CODE' });
  await assert.rejects(call('POST', '/api/connectors/add', { review: r.review, card: 0, name: 'other-panel', scope: 'all' }), { status: 400, message: /did not take that code/ });
  assert.equal(getDef('other-panel'), null);
  assert.deepEqual(readSecrets('other-panel'), {});
});

test('seven days before the key ends: under Needs you; Link again takes a new line of the same panel only', async () => {
  const later = Date.now() + 86 * DAY;
  const { ownRow } = await import('../../src/connectors/feature.mjs');
  const row = ownRow(getDef('sixpanel'), PROJ, later);
  assert.equal(row.link.ends, 'soon');
  assert.equal(ownRow(getDef('sixpanel'), PROJ, Date.now() + 91 * DAY).link.ends, 'ended');
  const { listOf } = await import('../../src/connectors/routes-look.mjs');
  const counted = listOf({ opts: { ownRows: () => [row], places: {} } }, PROJ);
  assert.equal(counted.needs, 1, 'a key that ends is something to do');

  panel = panelStandin({ origin: 'https://other.example.com', codes: ['NEWCODE1'], token: TOKEN2, expires: Date.now() + 90 * DAY });
  await assert.rejects(call('POST', '/api/connectors/sixpanel/pair', { line: 'https://other.example.com NEWCODE1' }), { status: 400, message: /that line is for other\.example\.com, and sixpanel calls panel\.example\.com/ });
  assert.deepEqual(panel.notes, [], 'a line of another panel is not traded');
  panel = panelStandin({ codes: ['NEWCODE1'], token: TOKEN2, expires: Date.now() + 120 * DAY, projects: ['shop'] });
  const a = await call('POST', '/api/connectors/sixpanel/pair', { line: 'panel.example.com NEWCODE1' });
  assert.equal(a.ok, true);
  assert.ok(!JSON.stringify(a).includes(TOKEN2));
  assert.equal(readSecrets('sixpanel').token, TOKEN2);
  assert.ok(getDef('sixpanel').link.expires > Date.now() + 110 * DAY);
  assert.deepEqual(holding(TOKEN), [], 'the old key is gone');
  await assert.rejects(call('POST', '/api/connectors/sixpanel/pair', { line: 'panel.example.com NEWCODE1' }), { status: 400, message: /did not take that code/ });
  await assert.rejects(call('POST', '/api/connectors/sixpanel/pair', { line: 'panel.example.com NEWCODE2' }, { authorization: 'Bearer tia_' + '0123456789abcdef' }), { status: 403 });
});
