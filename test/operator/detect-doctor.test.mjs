// Home → Needs you's one Health row (src/operator/detect/machine.mjs, from src/machines/doctornote.mjs): a row only for
// fixes that wait for the owner's yes, what only he can do, or an update that was undone; never for what Hoprig fixes
// by itself, and never from a look older than a day.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { detectMachine } from '../../src/operator/detect/machine.mjs';
import { NOTE_MAX_AGE_MS, noteFile, readDoctorNote, writeDoctorNote } from '../../src/machines/doctornote.mjs';
import { stateDir } from '../../src/paths.mjs';

const T = Date.parse('2026-12-10T12:00:00Z');
const board = (doctor, keeper = null) => ({ machine: { cpus: 4, load1: 0.1, memTotal: 8e9, memAvailable: 6e9, disks: [], tmp: null, units: [], keeper, doctor } });
const healthRows = (b) => detectMachine(b).filter((i) => i.subject === 'Health');
const job = (results, running = false) => {
  const f = path.join(stateDir(), 'automation', 'update-job.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ runId: 'r', ids: Object.keys(results), running, results }));
};
const clean = () => {
  fs.rmSync(noteFile(), { force: true });
  fs.rmSync(path.join(stateDir(), 'automation', 'update-job.json'), { force: true });
};

test('one row for asks-once fixes and only-you items, opening Health; none for fixes by itself only', () => {
  const [row] = healthRows(board({ at: T, ask: ['Claude Code address', 'TRouteAI copy'], owner: ['Clock'], undone: null }));
  assert.equal(row.facts[0], '2 need your yes: Claude Code address, TRouteAI copy');
  assert.equal(row.facts[1], '1 only you can do: Clock');
  assert.deepEqual(row.acts.map((a) => a.href), ['#/computer/health']);
  assert.match(row.why, /asks once/);
  assert.equal(healthRows(board(null)).length, 0);
  assert.equal(healthRows(board({ at: T, ask: [], owner: [], undone: null })).length, 0);
});

test('an undone update is a row that says Automatic does not try it again; Hoprig\'s own is said by the keeper\'s row, not twice', () => {
  const undone = { id: 'trouteai', title: 'TRouteAI', from: '1.1.11', to: '1.1.12', at: T };
  const [row] = healthRows(board({ at: null, ask: [], owner: [], undone }));
  assert.equal(row.facts[0], 'the update of TRouteAI to 1.1.12 was undone: 1.1.11 is back');
  assert.equal(row.facts[1], 'Automatic does not try 1.1.12 again; a newer version goes by itself');
  assert.equal(row.why, 'Update again on Health when you are ready.');
  const own = { ...undone, id: 'hoprig', title: 'Hoprig' };
  assert.equal(healthRows(board({ at: null, ask: [], owner: [], undone: own }, { kind: 'rollback', text: 'Hoprig 0.4.28 did not start; 0.4.27 is back.' })).length, 0);
});

test('the gateway\'s update that went after a day without a quiet moment is a row that says how long and why', () => {
  const overdue = { id: 'trouteai', title: 'TRouteAI', hours: 26, why: 'TRouteAI answered a request 3 s ago', to: '1.2.1', ok: true, at: T };
  const [row] = healthRows(board({ at: null, ask: [], owner: [], undone: null, overdue }));
  assert.deepEqual(row.facts, ['the update of TRouteAI waited 26 h for a quiet moment: TRouteAI answered a request 3 s ago', 'then it went when no session here was working: now 1.2.1']);
  assert.equal(row.why, 'Something kept TRouteAI busy all that time: another computer, an open page of it, or anyone who can reach its address.');
  const [bad] = healthRows(board({ at: null, ask: [], owner: [], undone: { id: 'trouteai', title: 'TRouteAI', from: '1.1.13', to: '1.2.1', at: T }, overdue: { ...overdue, ok: false } }));
  assert.deepEqual(bad.facts.slice(2), ['the update of TRouteAI waited 26 h for a quiet moment: TRouteAI answered a request 3 s ago', 'then it went when no session here was working, and did not update']);
  assert.notEqual(bad.rev, row.rev, 'a new state shows again');
});

test('the note: only labels kept, a look older than a day says nothing, an undone update comes from the update\'s job', () => {
  clean();
  assert.equal(readDoctorNote({ now: () => T }), null);
  assert.equal(writeDoctorNote({ plan: null, checks: [] }), false, 'no plan, nothing kept');
  writeDoctorNote({ plan: { self: ['a'], ask: ['b'], owner: ['c'] }, checks: [{ id: 'b', label: 'Bee', detail: 'a secret detail' }, { id: 'c', label: 'Sea' }], now: () => T });
  const raw = fs.readFileSync(noteFile(), 'utf8');
  assert.doesNotMatch(raw, /secret detail/, 'no detail is kept');
  assert.deepEqual(readDoctorNote({ now: () => T + 1000 }), { at: T, ask: ['Bee'], owner: ['Sea'], failed: [], undone: null, overdue: null });
  assert.equal(readDoctorNote({ now: () => T + NOTE_MAX_AGE_MS + 1 }), null, 'a day old: nothing');
  job({ trouteai: { ok: false, rolledBack: true, from: '1.1.11', to: '1.1.12', at: T, error: 'it did not become ready' } });
  assert.deepEqual(readDoctorNote({ now: () => T + NOTE_MAX_AGE_MS + 1 }).undone, { id: 'trouteai', title: 'TRouteAI', from: '1.1.11', to: '1.1.12', at: T });
  job({ trouteai: { ok: false, rolledBack: true, at: T } }, true);
  assert.equal(readDoctorNote({ now: () => T + NOTE_MAX_AGE_MS + 1 }), null, 'while an update runs, nothing is said of the last one');
  clean();
});

// The updater's notes (src/automation/updater.mjs notesFile) outlive the next run: a later run of another item must
// not make Needs you forget that an update was undone, and an update of it that worked ends the record there.
test('with the updater\'s notes, the undone update and the long wait come from them, not from the last job', () => {
  clean();
  const notes = (n) => {
    const f = path.join(stateDir(), 'automation', 'update-notes.json');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(n));
  };
  job({ claude: { ok: true, version: '2.1.342', at: T } });
  notes({ undone: { trouteai: { version: '1.2.0', from: '1.1.13', at: T - 3600_000 } }, waiting: {}, overdue: {} });
  assert.deepEqual(readDoctorNote({ now: () => T }).undone, { id: 'trouteai', title: 'TRouteAI', from: '1.1.13', to: '1.2.0', at: T - 3600_000 }, 'a later run of Claude Code alone does not hide it');
  job({ trouteai: { ok: false, rolledBack: true, from: '1.1.11', to: '1.1.12', at: T } });
  notes({ undone: {}, waiting: {}, overdue: {} });
  assert.equal(readDoctorNote({ now: () => T }), null, 'the record ended (an update of it worked): the old job says nothing');
  notes({ undone: {}, waiting: { trouteai: { since: T - 3 * 3600_000, at: T, why: 'x' } }, overdue: { trouteai: { since: T - 26 * 3600_000 - 60_000, at: T, why: 'TRouteAI is answering 1 request', to: '1.2.1', ok: true } } });
  assert.deepEqual(readDoctorNote({ now: () => T + 1000 }).overdue, { id: 'trouteai', title: 'TRouteAI', hours: 26, why: 'TRouteAI is answering 1 request', to: '1.2.1', ok: true, at: T });
  assert.equal(readDoctorNote({ now: () => T + 8 * 24 * 3600_000 }), null, 'a week later it is not said any more');
  fs.rmSync(path.join(stateDir(), 'automation', 'update-notes.json'), { force: true });
  clean();
});
