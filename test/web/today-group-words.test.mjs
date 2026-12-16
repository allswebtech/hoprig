// K8 (R-16): Work → Today names its groups with the status words Home and the Operator use: Needs you, Ready for your
// review, Working (web/work.js, web/workpulse.js).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/work', pathname: '/', search: '', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { progressParts } = await import('../../web/workpulse.js');
const all = (n, out = []) => {
  if (n instanceof FakeElement) {
    out.push(n);
    for (const c of n.children) all(c, out);
  }
  return out;
};

test('Progress names what runs Working, as a session that runs is called everywhere', () => {
  const unit = { type: 'session', id: 'session:x', title: 'A session in shop', project: 'shop', state: 'running', stop: 'open', sinceText: 'since 08:00', basis: { count: 0 }, eta: { text: '', past: false }, steps: null };
  const p = { running: [unit], waiting: [{ ...unit, state: 'waiting', why: 'answer' }], done: [], failed: [], counts: { running: 1, waiting: 1, done: 0, failed: 0 }, line: '1 running · 1 waits for you' };
  const labels = all(progressParts(p)).filter((x) => x.tag === 'h3').map((x) => texts(x).join(''));
  assert.deepEqual(labels, ['Working', 'Waits for you']);
});

test('Today names its groups Needs you and Ready for your review, the words of the status set', () => {
  const work = fs.readFileSync(new URL('../../web/work.js', import.meta.url), 'utf8');
  assert.match(work, /groupHead\('Needs you', /);
  assert.match(work, /groupHead\('Ready for your review', t\.toReview\.length\)/);
  assert.doesNotMatch(work, /groupHead\('To review'/);
});

test('E1: on a new install (no task, nothing ran) Today draws no Progress over its one sentence; with a run it does', async () => {
  const { paintProgress } = await import('../../web/workpulse.js');
  const zero = { running: [], waiting: [], done: [], failed: [], counts: { running: 0, waiting: 0, done: 0, failed: 0, stopped: 0 }, line: 'Nothing runs' };
  let answer = zero;
  globalThis.fetch = async (u) => (String(u) === '/api/work/progress' ? { ok: true, status: 200, json: async () => structuredClone(answer) } : { ok: false, status: 404, json: async () => ({ error: 'not here' }) });
  const slot = new FakeElement('div');
  await paintProgress(slot, { quiet: true });
  assert.equal(slot.children.length, 0, 'nothing drawn');
  const shown = new FakeElement('div');
  await paintProgress(shown);
  assert.match(texts(shown).join(' '), /Nothing runs/, 'without quiet the line stays, as on a list with tasks');
  answer = { ...zero, done: [{ type: 'run', id: 'run:a', title: 'Cart', project: 'shop', state: 'done', tokensText: '10 tokens', endedAt: new Date().toISOString() }], counts: { ...zero.counts, done: 1 }, line: '1 done' };
  const ran = new FakeElement('div');
  await paintProgress(ran, { quiet: true });
  assert.match(texts(ran).join(' '), /1 done/);
});
