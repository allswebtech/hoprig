// Work on a computer without an AI brain: one sentence that starts with a capital, and one button to the place that
// helps (PROJECTS-1). A program's token made then says it cannot be used yet (SETTINGS-10).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/work', pathname: '/', search: '', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '', replace() {} };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });

const { resolvePlace } = await import('../../src/work/place.mjs');
await import('../../web/work.js');
const { pageById } = await import('../../web/registry.js');
const { accessPanel } = await import('../../web/workaccess.js');
const settle = () => new Promise((r) => setTimeout(r, 40));

const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-nobrain-'));
test.after(() => fs.rmSync(empty, { recursive: true, force: true }));
let sentence = '';
try {
  resolvePlace({}, { workspace: empty, projects: empty });
} catch (e) {
  sentence = e.message;
}

function answering(t, byPath) {
  const was = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const p = String(u).split('?')[0];
    const body = byPath[p] ?? {};
    return { ok: true, status: 200, json: async () => body };
  };
  t.after(() => (globalThis.fetch = was));
}
async function open(t, answer, sub = '') {
  answering(t, { '/api/work': answer, '/api/work/access': { tokens: [], webhooks: [], limits: { perMinute: 60, perDay: 100 }, events: [] } });
  const frames = [];
  const stop = pageById('work').render({ frame: (o) => frames.push(o), sub, query: new URLSearchParams() });
  t.after(() => stop && stop());
  await settle();
  return frames[frames.length - 1].body;
}

test('PROJECTS-1: the server\'s sentence starts with a capital and gives no directions to the foot of a tab', () => {
  assert.match(sentence, /^There is no AI brain in the workspace yet/);
  assert.doesNotMatch(sentence, /at the foot/);
});

test('PROJECTS-1: Today without a brain: the sentence once, and one button, to the AI brain page', async (t) => {
  for (const sub of ['', 'tasks']) {
    const [, top, content] = await open(t, { problem: sentence, settings: { place: 'brain', path: '', project: '' }, projects: [], items: [] }, sub);
    const said = [...texts(top), ...texts(content)].join(' ');
    assert.equal(said.split('no AI brain').length - 1, 1, said);
    const buttons = [...byClass(top, 'btn'), ...byClass(content, 'btn')];
    assert.equal(buttons.length, 1, said);
    assert.equal(texts(buttons[0]).join(''), 'Set up the AI brain');
    assert.equal(buttons[0].getAttribute('href'), '#/brain');
  }
});

test('PROJECTS-1: a project place that is gone: its sentence once, and one button, to Work settings', async (t) => {
  const gone = 'Work data lives in the project "acme", which is not in the workspace\'s projects folder.';
  const [, top, content] = await open(t, { problem: gone, settings: { place: 'project', path: 'docs/plans', project: 'acme' }, projects: [], items: [] });
  const buttons = [...byClass(top, 'btn'), ...byClass(content, 'btn')];
  assert.equal(buttons.length, 1);
  assert.equal(texts(buttons[0]).join(''), 'Open Work settings');
  assert.equal([...texts(top), ...texts(content)].join(' ').split('Work data lives').length - 1, 1);
});

const access = { tokens: [], webhooks: [], limits: { perMinute: 60, perDay: 100 }, events: [] };
const newToken = (root) => byClass(root, 'btn').find((b) => texts(b).join('').includes('New token'));

test('SETTINGS-10: Work without a place for its list: one line above New token, and New token is off', async (t) => {
  answering(t, { '/api/work/access': access });
  const p = accessPanel({ noList: true });
  await settle();
  assert.match(texts(p).join(' '), /Work has no place for its list yet/);
  assert.notEqual(newToken(p).getAttribute('disabled'), null, 'New token is off');
});

test('SETTINGS-10: Work with its list: no such line, New token on', async (t) => {
  answering(t, { '/api/work/access': access });
  const p = accessPanel();
  await settle();
  assert.doesNotMatch(texts(p).join(' '), /no place for its list/);
  assert.equal(newToken(p).getAttribute('disabled'), null);
});

test('SETTINGS-10: Work settings tell the panel when Work has no place', () => {
  const src = fs.readFileSync(new URL('../../web/work.js', import.meta.url), 'utf8');
  assert.match(src, /accessPanel\(\{ noList: /);
});

test('LBL-27: the panel Another program has the id its address names (#/work/tasks?show=work-access)', () => {
  const p = accessPanel();
  assert.equal(p.id ?? (p.attrs && p.attrs.id), 'work-access');
});
