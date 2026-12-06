// The automations after a move: a computer that handed Hoprig over starts nothing by itself (its scheduler is off), and
// a swap a move made is read again by the automations of the receiver, so a slot the old computer ran is not run twice.
process.env.TZ = 'America/New_York';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAutomation } from '../../src/automation/index.mjs';
import { fakeCtx, fakeDeck, tmpDir } from '../automation/helpers.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-tick-'));
process.env.HOPRIG_CONFIG_DIR = path.join(root, 'config');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const day = (n, h, m = 0, s = 0) => new Date(2026, 5, n, h, m, s).getTime();
const schedule = { id: 'morning1', label: 'Morning', enabled: true, since: day(1, 5), when: { kind: 'daily', time: '07:00' }, action: { type: 'start', dir: '/proj', profile: 'auto', prompt: 'go' } };
const automation = { schedules: { enabled: true, lateHours: 2, list: [schedule] } };

async function run(name, { moved = false, between = async () => {} } = {}) {
  const { saveConfig } = await import('../../src/config.mjs');
  saveConfig({ movedTo: moved ? { label: 'gamma', id: 'x', at: day(1, 9), epoch: 1 } : undefined });
  const t = tmpDir(name);
  let clock = day(2, 6);
  const deck = fakeDeck([]);
  const f = fakeCtx({ deck, automation, stateDir: t.dir, now: () => clock });
  const a = createAutomation(f.ctx);
  const at = async (d, h, m = 0, s = 0) => {
    clock = day(d, h, m, s);
    await a.tick();
  };
  return { a, at, deck, dir: t.dir, close: async () => { await a.close(); t.cleanup(); } };
}

test('control: a due schedule starts a session', async () => {
  const r = await run('tick-on');
  try {
    await r.at(2, 6, 59, 50);
    await r.at(2, 7, 0, 10);
    assert.equal(r.deck.started.length, 1);
  } finally {
    await r.close();
  }
});

test('after a move this computer\'s scheduler does not start a due schedule', async () => {
  const r = await run('tick-moved', { moved: true });
  try {
    await r.at(2, 6, 59, 50);
    await r.at(2, 7, 0, 10);
    await r.at(3, 7, 0, 10);
    assert.equal(r.deck.started.length, 0, 'nothing is started by a hub that handed over');
  } finally {
    await r.close();
  }
});

test('a swap made by a move is read again: the slot the old computer ran is not run here', async () => {
  const { bump } = await import('../../src/move/swapped.mjs');
  const r = await run('tick-swap');
  try {
    await r.at(2, 6, 59, 50); // the first look: nothing handled, the cache holds an empty record
    // the move swaps in the old computer's record: the 07:00 slot of day 2 was run there
    fs.mkdirSync(path.join(r.dir, 'automation'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, 'automation', 'schedules.json'), JSON.stringify({ morning1: { last: day(2, 7) } }));
    bump();
    await r.at(2, 7, 0, 30);
    assert.equal(r.deck.started.length, 0, 'it ran on the old computer: not again here');
    await r.at(3, 7, 0, 10);
    assert.equal(r.deck.started.length, 1, 'tomorrow it runs once, here');
  } finally {
    await r.close();
  }
});
