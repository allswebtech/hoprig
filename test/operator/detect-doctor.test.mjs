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

test('an undone update is a row; Hoprig\'s own is said by the keeper\'s row, not twice', () => {
  const undone = { id: 'trouteai', title: 'TRouteAI', from: '1.1.11', to: '1.1.12', at: T };
  const [row] = healthRows(board({ at: null, ask: [], owner: [], undone }));
  assert.equal(row.facts[0], 'the update of TRouteAI to 1.1.12 was undone: 1.1.11 is back');
  const own = { ...undone, id: 'hoprig', title: 'Hoprig' };
  assert.equal(healthRows(board({ at: null, ask: [], owner: [], undone: own }, { kind: 'rollback', text: 'Hoprig 0.4.28 did not start; 0.4.27 is back.' })).length, 0);
});

test('the note: only labels kept, a look older than a day says nothing, an undone update comes from the update\'s job', () => {
  clean();
  assert.equal(readDoctorNote({ now: () => T }), null);
  assert.equal(writeDoctorNote({ plan: null, checks: [] }), false, 'no plan, nothing kept');
  writeDoctorNote({ plan: { self: ['a'], ask: ['b'], owner: ['c'] }, checks: [{ id: 'b', label: 'Bee', detail: 'a secret detail' }, { id: 'c', label: 'Sea' }], now: () => T });
  const raw = fs.readFileSync(noteFile(), 'utf8');
  assert.doesNotMatch(raw, /secret detail/, 'no detail is kept');
  assert.deepEqual(readDoctorNote({ now: () => T + 1000 }), { at: T, ask: ['Bee'], owner: ['Sea'], failed: [], undone: null });
  assert.equal(readDoctorNote({ now: () => T + NOTE_MAX_AGE_MS + 1 }), null, 'a day old: nothing');
  job({ trouteai: { ok: false, rolledBack: true, from: '1.1.11', to: '1.1.12', at: T, error: 'it did not become ready' } });
  assert.deepEqual(readDoctorNote({ now: () => T + NOTE_MAX_AGE_MS + 1 }).undone, { id: 'trouteai', title: 'TRouteAI', from: '1.1.11', to: '1.1.12', at: T });
  job({ trouteai: { ok: false, rolledBack: true, at: T } }, true);
  assert.equal(readDoctorNote({ now: () => T + NOTE_MAX_AGE_MS + 1 }), null, 'while an update runs, nothing is said of the last one');
  clean();
});
