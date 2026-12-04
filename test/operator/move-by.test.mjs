// TIAACTS-8 moved-by: a move of Tia's own (the limit rule) reaches the dashboard's move with by 'tia', so the Home card
// can say "Tia moved it to …" (src/server/deck.mjs movedBy). The owner's own tap on the same item is not hers. Made-up
// providers and a stand-in move: nothing here moves anything.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { NOW, ago, session } from './fixtures/cases.mjs';

const box = sandbox('operator-move-by');
test.after(() => box.cleanup());

const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { operatorFeature } = await import('../../src/operator/feature.mjs');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const projects = path.join(box.workspace, 'projects');
fs.mkdirSync(path.join(projects, 'alpha'), { recursive: true });

function rig({ rule }) {
  fs.rmSync(path.join(box.state, 'operator'), { recursive: true, force: true });
  saveConfig({ projectsDir: projects, assistant: { enabled: true, level: 'work', accounts: ['plan-a', 'plan-b'] }, operator: { acts: true, rules: rule ? { limit: true } : {}, notes: {} } });
  const world = { sessions: [session({ name: 'alpha', state: 'waiting', folder: path.join(projects, 'alpha'), nextProvider: 'plan-b', limit: { at: ago(3), text: 'Usage limit reached', source: 'hook' } })] };
  const moves = [];
  const ctx = { HttpError, caller: () => 'page', readJson: async (req) => req.body ?? {}, config: () => loadConfig(), saveConfig, state: async () => ({}), onTick: () => () => {} };
  const f = operatorFeature(ctx, {
    sources: { sessions: () => world.sessions, gateways: () => [], live: () => null, leftovers: () => [], machine: () => null },
    now: () => NOW,
    cacheMs: 0,
    accounts: async () => ({ profiles: [{ name: 'plan-a', kind: 'subscription' }, { name: 'plan-b', kind: 'subscription' }], autoSwitch: { enabled: false } }),
    session: {
      nudge: async () => {},
      stop: async () => {},
      move: async (name, to, by) => {
        moves.push([name, to, by]);
        world.sessions = world.sessions.map((s) => (s.name === name ? { ...s, provider: to, limit: null, nextProvider: s.provider } : s));
      },
    },
    acts: {},
  });
  const call = (method, p, body) => f.routes.find(([m, re]) => m === method && re.test(p))[2]({ url: p, body, socket: {} });
  return { f, moves, call };
}

test('TIAACTS-8 moved-by: a move by Tia\'s limit rule reaches the dashboard\'s move as hers', async () => {
  const r = rig({ rule: true });
  await r.f.reflex.round();
  r.f.close();
  assert.deepEqual(r.moves, [['alpha', 'plan-b', 'tia']]);
});

test('TIAACTS-8 moved-by: the owner\'s own tap on Continue on the next provider is not hers', async () => {
  const r = rig({ rule: false });
  const it = (await r.f.list()).items.find((i) => i.kind === 'limit');
  await r.call('POST', '/api/operator/act', { item: it.id, act: 'switch', seen: it.rev });
  r.f.close();
  assert.equal(r.moves.length, 1, JSON.stringify(r.moves));
  assert.deepEqual(r.moves[0].slice(0, 2), ['alpha', 'plan-b']);
  assert.notEqual(r.moves[0][2], 'tia');
});

test('TIAACTS-8 moved-by: the Undo of Tia\'s move is the owner\'s press, not a move of hers', async () => {
  const r = rig({ rule: true });
  await r.f.reflex.round();
  const acts = JSON.parse(fs.readFileSync(path.join(box.state, 'operator', 'reflexes.json'), 'utf8')).acts || [];
  const id = (acts.find((a) => a.move) || {}).id;
  assert.ok(id, JSON.stringify(acts));
  await r.f.reflex.undo(id);
  r.f.close();
  assert.deepEqual(r.moves, [['alpha', 'plan-b', 'tia'], ['alpha', 'plan-a', undefined]]);
});
