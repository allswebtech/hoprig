// Work's own messages reach a paired phone (H5-17): a phone that gave its push address (devices.mjs) counts as
// somewhere to tell, also when the owner set no push address of his own; and Settings keeps Work's choices then.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempWork } from './helpers.mjs';
import '../chat/fakedom.mjs';

const t = tempWork('work-tellphones');
test.after(() => t.cleanup());
const { newRunId, writeRun, writerId } = await import('../../src/work/runs.mjs');
const { teller } = await import('../../src/work/tell.mjs');
const { tellOn, tellSettings } = await import('../../src/work/tellsettings.mjs');
const { cleanNotify } = await import('../../src/server/notify.mjs');
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
const { notifySetting } = await import('../../web/worktell.js');

const M = 60_000;
let NOW = Date.parse('2026-12-21T12:00:00Z');
const place = { folder: path.join(t.root, 'workdata'), label: 'ai_brain/work' };
fs.mkdirSync(place.folder, { recursive: true });
fs.mkdirSync(path.join(process.env.HOPRIG_STATE_DIR, 'runs'), { recursive: true });
const items = [];
function finish(title) {
  const item = `task-${items.length + 1}`;
  const end = NOW - M;
  writeRun(place, {
    v: 1, id: newRunId(new Date(end - 20 * M)), item, title, writer: writerId(), by: 'owner', startedAt: new Date(end - 20 * M).toISOString(), endedAt: new Date(end).toISOString(),
    project: 'shop', folder: '.', tool: 'claude', provider: 'sub', model: 'opus', effort: 'medium', session: null, conversation: null, message: null, brief: 'Do it',
    state: 'done', reason: null, answer: '', commits: [], changed: [], more: 0, was: 'open', statusError: null,
  });
  items.push({ id: item, status: 'review' });
}
const PHONE = { id: 'd_1', name: 'Phone', push: { url: 'https://push.example.com/up/abc', format: 'json', events: ['attention'] } };

test('a phone with a push address is somewhere to tell; none, and no address of his own, is nowhere', () => {
  const cfg = { server: { notify: { work: { finished: true } } } };
  assert.equal(tellOn(tellSettings(cfg)), false, 'no address and no phone');
  assert.equal(tellOn(tellSettings(cfg, { phones: 0 })), false);
  assert.equal(tellOn(tellSettings(cfg, { phones: 1 })), true, 'a paired phone');
  assert.equal(tellOn(tellSettings({ server: { notify: { url: 'https://ntfy.sh/x', work: { finished: true } } } })), true, 'his own address, as before');
  assert.equal(tellOn(tellSettings({ server: { notify: {} } }, { phones: 1 })), false, 'every item still off until he turns it on');
});

test('the teller tells a finished task when only a phone can take it', async () => {
  const cfg = { work: { timeZone: 'UTC' }, server: { notify: { work: { finished: true, gapMinutes: 0 } } } };
  const sent = [];
  let phones = [];
  const mk = () => teller({ cfg: () => cfg, place: () => place, items: () => items, phones: () => phones, now: () => NOW, alive: () => true, send: async (m) => (sent.push(m), { sent: true }) });
  await mk().tick();
  NOW += M;
  finish('Cart fix');
  await mk().tick();
  assert.deepEqual(sent, [], 'no phone yet: nothing is sent');
  phones = [PHONE];
  const a = mk();
  await a.tick(); // turned on now: it starts from now
  NOW += M;
  finish('Menu fix');
  await a.tick();
  assert.deepEqual(sent.map((m) => m.title), ['Done: Menu fix']);
});

test('Settings keeps Work\'s choices without an address of his own, and the server takes them', () => {
  const st = { url: '', format: 'auto', events: ['waiting'], work: { finished: true } };
  assert.deepEqual(notifySetting(st), { work: { finished: true } });
  assert.deepEqual(cleanNotify(notifySetting(st)), { work: { finished: true } });
  assert.equal(notifySetting({ ...st, work: {} }), null, 'nothing chosen: nothing kept');
  assert.deepEqual(notifySetting({ ...st, url: 'https://ntfy.sh/x' }), { url: 'https://ntfy.sh/x', events: ['waiting'], work: { finished: true } });
  assert.deepEqual(notifySetting({ ...st, url: 'https://ntfy.sh/x', format: 'json', work: {} }), { url: 'https://ntfy.sh/x', events: ['waiting'], format: 'json' });
});

test('the Work feature gives its teller the paired phones', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../../src/work/feature.mjs'), 'utf8');
  assert.match(src.slice(src.indexOf('const tell = teller({')), /^const tell = teller\(\{[\s\S]{0,400}phones: \(\) => \(sctx\.phones \? sctx\.phones\(\) : \[\]\)/);
});

// Last review of 0.5.0, should-fix 3: Work's messages went to every phone with force. Now his own address only takes
// them by force; a phone counts, and gets them, only when its events hold "automation".
test('Work sends with force for his own address only, and counts only the phones that take "automation"', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../../src/work/feature.mjs'), 'utf8');
  const part = src.slice(src.indexOf('const tell = teller({'), src.indexOf('word: opts.word'));
  assert.match(part, /phones: \(\) => \(sctx\.phones \? sctx\.phones\(\) : \[\]\)\.filter\(\(p\) => phoneTakes\(p, 'automation'\)\)/);
  assert.match(part, /sctx\.notify\(\{ force: 'own', status: 'automation'/);
  assert.doesNotMatch(part, /force: true/);
});
