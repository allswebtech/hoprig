// K3: Work → Today says, for what runs by itself, what kind it is and how it is stopped (web/byitself.js): a row's
// kind line (the kind, who started it, the model), its Stop, the one line "Runs by itself" over the rows (only while
// something is on) and the sheet "What runs by itself" with its three blocks, each with its one stop.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

globalThis.location = { hash: '#/work/today', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerWidth = 393;

const posted = [];
const answers = {};
globalThis.fetch = async (u, o = {}) => {
  const p = String(u).replace(/^https?:\/\/[^/]+/, '');
  if (o.method === 'POST') posted.push([p, JSON.parse(o.body || '{}')]);
  const data = typeof answers[p] === 'function' ? answers[p]() : answers[p];
  return { ok: data !== undefined, status: data === undefined ? 404 : 200, json: async () => (data === undefined ? { error: 'not here' } : structuredClone(data)) };
};
const B = await import('../../web/byitself.js');
const text = (n) => texts(n).join(' ').replace(/\s+/g, ' ').trim();
const all = (n, out = []) => {
  if (n instanceof FakeElement) {
    out.push(n);
    for (const c of n.children) all(c, out);
  }
  return out;
};
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const click = (el) => el.listeners.click({ currentTarget: el, preventDefault() {}, stopPropagation() {} });

const sched = { type: 'run', id: 'run:r1', run: '20261204-080000-aaaaaaaa', title: 'Morning check', project: 'shop', does: 'job', startedBy: 'the schedule "Morning check"', model: 'sonnet', stop: 'run' };
const mission = { type: 'run', id: 'run:r2', run: '20261204-080000-bbbbbbbb', title: 'Add the cart', project: 'shop', does: 'agent', startedBy: "Tia's team", model: 'opus', stop: 'mission' };
const session = { type: 'session', id: 'session:11111111-2222-3333-4444-555555555555', title: 'A session in shop', project: 'shop', does: 'agent', startedBy: 'you', model: null, stop: 'open' };
const other = { ...sched, id: 'run:r3', stop: 'elsewhere' };

test('K3: a row\'s kind line says the kind, who started it and the model', () => {
  // The row's title already names the schedule, and the model stands on the time line: one line beside Stop at 393 px.
  assert.equal(B.kindLine(sched), 'AI automation · by its schedule');
  assert.equal(B.kindLine({ ...sched, title: 'Fix the cart', startedBy: 'a schedule' }), 'AI automation · by a schedule');
  assert.equal(B.kindLine(mission), "AI agent · by Tia's team");
  assert.equal(B.kindLine(session), 'AI agent · by you');
  for (const u of [sched, mission, session]) assert.ok(B.kindLine(u).length <= 31, B.kindLine(u));
  assert.equal(B.kindLine({ type: 'run', does: null }), null, 'no kind: no line');
});

test('K3: Stop on a row: a schedule\'s run by its route; a mission\'s on its card; a session where it runs; another dashboard\'s there', async () => {
  let again = 0;
  answers['/api/work/alone/stop'] = { run: { state: 'stopped' }, said: 'You stopped it. What it did stays on its branch work/x.' };
  const b = B.stopControl(sched, { after: () => again++ });
  assert.equal(b.tag, 'button');
  assert.equal(text(b), 'Stop');
  await click(b);
  await settle();
  assert.deepEqual(posted.at(-1), ['/api/work/alone/stop', { run: sched.run }]);
  assert.equal(again, 1, 'Progress is read again');
  const m = B.stopControl(mission, {});
  assert.equal(m.tag, 'a');
  assert.equal(m.getAttribute('href'), '#/work/team');
  assert.match(text(m), /Stop it on its mission/);
  const s = B.stopControl(session, { sessions: [{ kind: 'chat', chatId: 'c1', sessionId: '11111111-2222-3333-4444-555555555555' }] });
  assert.equal(s.tag, 'a');
  assert.equal(s.getAttribute('href'), '#/chat/c1');
  assert.equal(text(s), 'Open');
  assert.equal(B.stopControl(session, { sessions: [] }), null, 'a session not known here: no control that leads nowhere');
  assert.match(text(B.stopControl(other, {})), /another dashboard; stop it there/);
});

test('K3 (F28): every running row has Open: a terminal session too, a run its card beside its Stop', () => {
  const term = B.runningControls(session, { sessions: [{ kind: 'shell', name: 'shop-1', sessionId: '11111111-2222-3333-4444-555555555555' }] });
  assert.equal(term.length, 1);
  assert.equal(term[0].tag, 'a');
  assert.equal(term[0].getAttribute('href'), '#/s/shop-1');
  assert.equal(text(term[0]), 'Open');
  const run = B.runningControls(sched, {});
  assert.deepEqual(run.map(text), ['Open', 'Stop']);
  const doIt = B.runningControls({ ...sched, stop: 'open', does: null }, { sessions: [] });
  assert.deepEqual(doIt.map(text), ['Open'], 'a Do it run: Open, its Stop is in its session');
});

test('K3 (F27): the line Runs by itself is a row with a chevron, as every other way on to a sheet', async () => {
  answers['/api/automation'] = automation();
  answers['/api/operator/settings'] = operator();
  answers['/api/work/missions'] = team();
  answers['/api/automation/log?limit=50'] = { entries: [] };
  const slot = new FakeElement('div');
  await B.paintByItself(slot);
  const row = all(slot).find((x) => x.tag === 'button');
  assert.ok(row.className.split(' ').includes('row'), row.className);
  assert.match(text(row), /^Runs by itself: 3 rules · 2 schedules · Tia's team$/);
  assert.ok(all(row).some((x) => /\brow-end\b/.test(x.className)), 'a chevron at its end');
});

const automation = (o = {}) => ({ settings: { paused: false, retry: { enabled: true }, idle: { shells: false, gateway: false }, schedules: { enabled: true, atOnce: 1 }, ...o }, restoreOn: true, schedules: [{ id: 'a', enabled: true, nextAt: Date.parse('2026-12-04T18:00:00Z') }, { id: 'b', enabled: true, nextAt: Date.parse('2026-12-05T08:30:00Z') }, { id: 'c', enabled: false, nextAt: null }] });
const operator = (o = {}) => ({ mends: true, acts: true, active: true, decide: { on: true, perDay: 30, today: { calls: 4 } }, ...o });
const team = (o = {}) => ({ settings: { on: true, capUsd: 5 }, missions: [{ face: 'running' }, { face: 'done' }], spent: { usd: 1.2, tokens: 0, unknown: 0 }, ...o });

test('K3: nothing on, no line; with things on, one line with what is on', () => {
  const off = { automation: automation({ retry: { enabled: false } }), operator: operator({ mends: false, decide: { on: false } }), team: team({ settings: { on: false, capUsd: 5 } }) };
  off.automation.restoreOn = false;
  off.automation.schedules = [];
  assert.equal(B.byItselfWords(off), null);
  assert.equal(B.byItselfWords({ automation: automation(), operator: operator(), team: team() }), 'Runs by itself: 3 rules · 2 schedules · Tia\'s team');
  assert.equal(B.byItselfWords({ automation: automation({ paused: true }), operator: operator(), team: team() }), 'Runs by itself: 1 rule · Tia\'s team', 'paused: only the mends, which have their own switch');
  // A one-time schedule that already ran is still switched on, but has no next run: it is not counted as on.
  const past = automation();
  past.schedules.push({ id: 'd', enabled: true, nextAt: null });
  assert.equal(B.byItselfWords({ automation: past, operator: operator(), team: team() }), 'Runs by itself: 3 rules · 2 schedules · Tia\'s team');
});

test('K3: the sheet: three blocks in the fixed order, each with its sentence, what is on, its stop and its page', async () => {
  const body = B.byItselfBody({ automation: automation(), operator: operator(), team: team(), lastAt: Date.now() - 12 * 60_000, now: Date.parse('2026-12-04T17:00:00Z'), tz: 'UTC' }, { after: () => {} });
  const blocks = all(body).filter((x) => x.className.split(' ').includes('bi-block'));
  assert.equal(blocks.length, 3);
  assert.deepEqual(blocks.map((b) => text(all(b).find((x) => x.tag === 'h3'))), ['Automation', 'AI automation', 'AI agent']);
  const [a, j, g] = blocks.map(text);
  assert.match(a, /A fixed rule does the same steps every time\. No AI, no tokens\./);
  assert.match(a, /3 rules on · last 12 min ago/);
  assert.match(a, /Pause all automations/);
  assert.match(a, /Holds every automation of this computer: Automations, the schedules, queued messages, the workspace's By itself and updates\. Mend known problems and Tia's team are not held by it\./);
  assert.match(j, /2 schedules on · next today 18:00 · Tia decides: 4 of 30 calls today/);
  assert.match(j, /Run schedules/);
  assert.match(g, /Tia's team: on, 1 mission working, \$1\.20 of \$5\.00 today/);
  assert.match(g, /Tia OFF/);
  const hrefs = all(body).filter((x) => x.tag === 'a').map((x) => x.getAttribute('href'));
  assert.deepEqual(hrefs, ['#/settings/automations', '#/work/schedules', '#/work/team']);
  // The three stops reach today's routes.
  const inputs = all(body).filter((x) => x.tag === 'input');
  answers['/api/automation/settings'] = {};
  answers['/api/automation'] = automation();
  answers['/api/operator/off'] = { said: 'Tia is off.' };
  inputs[0].checked = true;
  await inputs[0].listeners.change({ target: inputs[0] });
  inputs[1].checked = false;
  await inputs[1].listeners.change({ target: inputs[1] });
  await click(all(body).find((x) => x.tag === 'button' && text(x) === 'Tia OFF'));
  await settle();
  assert.deepEqual(posted.slice(-3), [['/api/automation/settings', { paused: true }], ['/api/automation/settings', { schedules: { enabled: false } }], ['/api/operator/off', {}]]);
});

test('K3: a running row on Today carries its kind line and its Stop; the slot for the line sits over the rows', async () => {
  const { progressParts } = await import('../../web/workpulse.js');
  const unit = { ...sched, state: 'running', sinceText: 'since 08:00', basis: { count: 0, text: 'no time estimate yet' }, eta: { text: '', past: false }, steps: null };
  const slot = new FakeElement('div');
  const p = { running: [unit], waiting: [], done: [], failed: [], counts: { running: 1, waiting: 0, done: 0, failed: 0 }, line: '1 running' };
  const el = progressParts(p, { byItself: slot, after: () => {} });
  const row = all(el).find((x) => x.className.split(' ').includes('wk-pulse-row'));
  assert.match(text(row), /Since 08:00 · sonnet/, 'the model on the time line');
  assert.match(text(row), /AI automation · by its schedule/);
  assert.ok(all(row).some((x) => x.tag === 'button' && text(x) === 'Stop'), 'its Stop');
  assert.ok(all(row).some((x) => x.tag === 'button' && text(x) === 'Open'), 'and its Open, as every running row (F28)');
  const kids = el.children;
  assert.ok(kids.indexOf(slot) > -1 && kids.indexOf(slot) < kids.findIndex((x) => x.className && x.className.includes('wk-pulse-part')), 'the line over the rows');
  // A row is at most three lines: its title, its time, its kind line.
  assert.ok(all(row).filter((x) => x.className.split(' ').some((c) => c === 'row-title' || c === 'row-sub')).length <= 3);
});

test('K3: Stop and the sheet\'s Tia OFF follow the one press rule (web/lib.js press): busy at once, a second press does nothing', async () => {
  for (const [path, make] of [['/api/work/alone/stop', () => B.stopControl(sched, {})], ['/api/operator/off', () => all(B.byItselfBody({ automation: automation(), operator: operator(), team: team() }, {})).find((x) => x.tag === 'button' && text(x) === 'Tia OFF')]]) {
    // The request stays open until release(): the button is seen while it works.
    let release;
    const real = globalThis.fetch;
    globalThis.fetch = (u, o = {}) => {
      if (!String(u).endsWith(path)) return real(u, o);
      posted.push([path, JSON.parse(o.body || '{}')]);
      return new Promise((r) => (release = () => r({ ok: true, status: 200, json: async () => ({ said: 'ok' }) })));
    };
    const holder = new FakeElement('div');
    const b = make();
    holder.append(b);
    document.body.append(holder);
    const before = posted.filter(([p]) => p === path).length;
    b.listeners.click({ currentTarget: b, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
    await settle();
    assert.equal(b.getAttribute('aria-busy'), 'true', `${path}: busy while it works`);
    b.listeners.click({ currentTarget: b, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
    await settle();
    assert.equal(posted.filter(([p]) => p === path).length, before + 1, `${path}: one request for two presses`);
    assert.notEqual(b.disabled, true, `${path}: not disabled by hand (the rule holds it)`);
    release();
    await settle();
    assert.equal(b.getAttribute('aria-busy'), null, `${path}: not busy once it answered`);
    globalThis.fetch = real;
    holder.remove();
  }
});
