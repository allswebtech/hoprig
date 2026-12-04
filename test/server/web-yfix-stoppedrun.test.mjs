// A schedule's run that stopped is said as stopped wherever it shows (lane yfix): the once schedule's own row on Work →
// Schedules (LOOK-WORKREST-4-ROW), Today's stopped and missed rows whole on a phone (LOOK-WORKREST-4-CUT,
// LOOK-WORKREST-8-CUT), and the coding tool's own last words named as its own under a stopped run (LOOK-WORKREST-4-SHEET).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, byClass, texts } from '../chat/fakedom.mjs';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const reply = (body, status = 200) => ({ status, ok: status < 400, json: async () => body, text: async () => JSON.stringify(body) });
const settle = () => new Promise((r) => setTimeout(r, 40));
const words = (n) => texts(n).join(' ').replace(/\s+/g, ' ');
const ALLOW = '. To allow such a step, change "What it may do without asking" on the schedule (Work → Schedules)';
const RUN = { id: '20261204-093409-065fac71', item: 'mx8sbxj5le7vhg', schedule: 'mx8sbxj5le7vhg', by: 'schedule', title: 'Readme look', state: 'stopped', startedAt: '2026-12-04T09:34:09.000Z', endedAt: '2026-12-04T09:34:11.000Z',
  project: 'shop', folder: '.', tool: 'claude', provider: 'plana', providerLabel: 'Plan A', model: null, session: null, here: true, branch: 'work/mx8sbxj5le7vhg',
  reason: `A step needed an OK and was refused (Bash): nobody was there to allow it${ALLOW}`, answer: 'Plan A here: the command finished (1 result). The work is done.', commits: [], changed: [], more: 0 };
let runs = [RUN];
const asked = [];
globalThis.fetch = async (u) => {
  const p = String(u);
  asked.push(p);
  if (p.startsWith('/api/work/runs?item=')) return reply({ runs });
  return reply({ error: 'no such route' }, 404);
};
const auto = await import('../../web/automation.js');
const { runCard } = await import('../../web/workdo.js');
const ONCE = { id: 'mx8sbxj5le7vhg', label: 'Readme look', enabled: true, when: { kind: 'once', time: '09:34', date: '2026-12-04' }, action: { type: 'alone', project: 'shop', prompt: 'look at the readme', provider: 'plana', minutes: 10 }, nextAt: null, lastAt: Date.parse('2026-12-04T09:34:00Z'), missedAt: null };
const ST = { settings: { paused: false, schedules: { enabled: true, lateHours: 2, atOnce: 1 } }, schedules: [ONCE], queues: {}, timeZone: 'UTC' };
const rowOf = (st) => {
  const box = new FakeElement('div');
  box.append(...[].concat(auto.schedulesPart(st, { reload() {}, addSchedule() {}, rows: [], computers: [] })).flat().filter(Boolean));
  return box;
};

test('LOOK-WORKREST-4-ROW: a once schedule whose run stopped at a step that needed an OK says so on its row, never Done', async () => {
  const box = rowOf(ST);
  await settle();
  const w = words(box);
  assert.match(w, /Ran once and stopped: a step needed your OK/);
  assert.doesNotMatch(w, /Done: it ran once/);
  assert.ok(asked.includes('/api/work/runs?item=mx8sbxj5le7vhg'), 'its runs are asked for by the schedule\'s id');
  assert.ok(texts(box).includes('Open the run'), 'the way to the run is on the row');
});

test('LOOK-WORKREST-4-ROW: a run that ended well still reads Done; another stop or a failure says it plainly', async () => {
  runs = [{ ...RUN, state: 'done', reason: null }];
  let box = rowOf(ST);
  await settle();
  assert.match(words(box), /Done: it ran once/);
  runs = [{ ...RUN, reason: 'Stopped at the time limit' }];
  box = rowOf(ST);
  await settle();
  assert.match(words(box), /Ran once and stopped/);
  assert.doesNotMatch(words(box), /Done: it ran once|needed your OK/);
  runs = [{ ...RUN, state: 'failed', reason: 'gone' }];
  box = rowOf(ST);
  await settle();
  assert.match(words(box), /Ran once and failed/);
  // Its runs could not be read (no Work folder): the row says only what is known, never Done.
  runs = [];
  box = rowOf(ST);
  await settle();
  assert.match(words(box), /Ran once/);
  assert.doesNotMatch(words(box), /Done: it ran once/);
  runs = [RUN];
});

test('LOOK-WORKREST-4-CUT and LOOK-WORKREST-8-CUT: Today\'s stopped and missed rows wrap, so the tool and the fix are read whole', () => {
  const css = read('web/page-work.css');
  const rule = /\.wk-asks \.row-title,\s*\.wk-asks \.row-sub\s*\{([^}]*)\}/.exec(css);
  assert.ok(rule, 'one rule for both lines of the row');
  assert.match(rule[1], /white-space:\s*normal/);
  assert.match(rule[1], /overflow-wrap:\s*anywhere/);
});

test('LOOK-WORKREST-4-SHEET: under a stopped run the coding tool\'s last words are named as its own, not as the outcome', () => {
  const said = (el, c) => byClass(el, c).map((n) => texts(n).join('')).join(' | ');
  const stopped = runCard(RUN, { title: true });
  assert.match(said(stopped, 'wk-run-label'), /The coding tool's last message/);
  const done = runCard({ ...RUN, state: 'done', reason: null });
  assert.doesNotMatch(said(done, 'wk-run-label'), /last message/, 'a run that ended well: its answer is the result');
});
