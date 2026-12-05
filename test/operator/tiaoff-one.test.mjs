// K3: Tia OFF has one meaning on every page. The Operator's button (POST /api/operator/off) also turns her team off
// (Work → Team's master switch), and Team's (POST /api/work/missions/off) also does the Operator's off: her decisions,
// her rules that use providers, her hold. Both answer the same sentence; the server wires the two to each other.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempWork } from '../work/helpers.mjs';

const t = tempWork('operator-tiaoff');
test.after(() => t.cleanup());
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
const { operatorFeature, TIA_OFF_SAID } = await import('../../src/operator/feature.mjs');
const { readOperator } = await import('../../src/operator/rules.mjs');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

test('K3: the one sentence of Tia OFF', () => {
  assert.equal(TIA_OFF_SAID, 'Tia is off: her decisions, her team and her rules that use your providers start nothing new. Mends that cost nothing go on (Settings → While you are away). Her chat still answers you.');
});

test('K3: the Operator\'s Tia OFF turns her team off too, and says the one sentence', async () => {
  saveConfig({ assistant: { enabled: true }, operator: { acts: true } });
  const team = [];
  const ctx = { HttpError, caller: () => 'page', readJson: async (req) => req.body ?? {}, config: () => loadConfig(), saveConfig: (p) => saveConfig({ ...loadConfig(), ...p }), state: async () => ({}), onTick: () => () => {} };
  const f = operatorFeature(ctx, { sources: { sessions: () => [], gateways: () => [], live: () => ({}), leftovers: () => [] }, cacheMs: 0, team: () => ({ off: async () => team.push('off') }) });
  const route = f.routes.find(([m, re]) => m === 'POST' && re.test('/api/operator/off'))[2];
  const out = await route({ url: '/api/operator/off', body: {}, socket: {} });
  assert.deepEqual(team, ['off'], 'her team was turned off');
  assert.equal(readOperator(loadConfig()).acts, false, 'her master switch on the Operator is off');
  assert.equal(out.said, TIA_OFF_SAID);
  assert.equal(typeof f.off, 'function', 'the Operator gives its off to the server');
  ctx.caller = () => 'computer';
  await assert.rejects(route({ url: '/api/operator/off', body: {}, socket: {} }), (e) => e.status === 403, 'only from his page');
});

test('K3: Team\'s Tia OFF does the Operator\'s off too, and says the same sentence', async () => {
  const { missionPart } = await import('../../src/mission/feature.mjs');
  const { resolvePlace, projectNames } = await import('../../src/work/place.mjs');
  const { workStore } = await import('../../src/work/store.mjs');
  t.repo(path.join(t.projects, 'shop'), { 'README.md': '# shop\n', 'docs/plans/tasks.json': '{\n  "items": []\n}\n' });
  const cfg = { work: { place: 'project', project: 'shop', path: 'docs/plans', ownerId: 'alex' }, missions: { on: true, projects: {} } };
  const place = () => resolvePlace(cfg);
  const ops = [];
  const part = missionPart({
    sctx: { readJson: async (req) => req.body ?? {}, saveConfig: (p) => Object.assign(cfg, p) }, cfg: () => cfg, places: () => ({}), place,
    store: () => workStore(place(), { projects: projectNames() }), planner: {}, runner: { stop: () => false }, ownerOnly: () => {}, projects: () => [],
    tiaOff: async () => (ops.push('operator'), { said: TIA_OFF_SAID }),
  });
  try {
    const route = part.routes.find(([m, re]) => m === 'POST' && re.test('/api/work/missions/off'))[2];
    const out = await route({ body: {} });
    assert.equal(cfg.missions.on, false, 'her team is off');
    assert.deepEqual(ops, ['operator'], 'the Operator\'s off was done');
    assert.equal(out.said, TIA_OFF_SAID);
    assert.equal(out.settings.on, false);
    await part.off();
    assert.equal(cfg.missions.on, false);
  } finally {
    await part.close();
  }
});

test('K3: the server wires the two buttons to each other', () => {
  const server = fs.readFileSync(path.join(ROOT, 'src/server/server.mjs'), 'utf8');
  assert.match(server, /tiaOff: \(\) => features\.find\(\(f\) => f\.name === 'operator'\)\?\.off\(\)/);
  assert.match(server, /team: \(\) => \(\{ off: \(\) => work\.missionsOff\(\) \}\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'src/work/feature.mjs'), 'utf8'), /missionsOff: \(\) => missions\.off\(\)/);
});
