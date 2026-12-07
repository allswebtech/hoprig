// "Make like this computer": the hub's route sends its settings to a linked computer over its token with the page mark,
// and the computer's route takes them only from a hub of the owner's. Both dashboards run in this process (the
// computer's route on a real listener); every key, name and computer is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { machineEntry } from '../hubprov/helpers.mjs';
import { COOKIE, asBrowser, miniDashboard } from './harness.mjs';

const box = sandbox('level');
const { writeProfile } = await import('../../src/profiles.mjs');
const { saveRows } = await import('../../src/hubprov/rows.mjs');
const { getAutoSwitch } = await import('../../src/autoswitch.mjs');
const { loadConfig, saveConfig } = await import('../../src/config.mjs');
const { createToken } = await import('../../src/machines/tokens.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');
const { createMachines } = await import('../../src/machines/index.mjs');
const { applyLevel, levelFeature, levelPayload } = await import('../../src/machines/level.mjs');
const { cleanHelpers } = await import('../../src/models/helpers.mjs');
const { OWNER_PAGE_HEADER, SELF_HEADER } = await import('../../src/machines/relay.mjs');

// The linked computer: one own sign-in file (sub2), and the hub's api row (no key file of the hub's here).
writeProfile('sub2', { label: 'Own', env: { CLAUDE_CODE_OAUTH_TOKEN: 'own-token-of-the-test' } });
saveRows({ port: 9, rows: [{ name: 'hub-api', hubRow: 'api', label: 'Main gateway', kind: 'api', place: 0 }] });
const RULES = path.join(box.claude, 'rules', 'hoprig-working-rules.md');
const HUB_RULES = '# Working rules\n\nThe long text of the main computer.\n';
const body = () => ({
  sessionDefaults: { permissionMode: 'bypassPermissions', effort: 'xhigh', lead: true, helpers: { provider: 'api', models: { coder: 'claude-opus-5-5' } }, others: ['api', 'gone'] },
  autoSwitch: { enabled: false, order: ['api', 'sub2', 'gone'] },
  allowBypass: true,
  rules: HUB_RULES,
});
const ctxOf = () => ({ config: loadConfig, saveConfig, HttpError: class extends Error { constructor(s, m) { super(m); this.status = s; } }, readJson: async (req) => req.body, caller: () => 'computer' });

test('the payload names the hub\'s own values and its rules file', () => {
  fs.mkdirSync(path.dirname(RULES), { recursive: true });
  fs.writeFileSync(RULES, HUB_RULES);
  const p = levelPayload({ sessionDefaults: { effort: 'high' }, allowBypass: true });
  assert.deepEqual([p.sessionDefaults, p.allowBypass, p.rules], [{ effort: 'high' }, true, HUB_RULES]);
  assert.ok(Array.isArray(p.autoSwitch.order));
  fs.rmSync(RULES);
});

test('the computer takes the hub\'s defaults with its names mapped to the hub rows; nothing else changes', () => {
  saveConfig({ server: { ...loadConfig().server }, sessionTitles: true });
  fs.mkdirSync(path.dirname(RULES), { recursive: true });
  fs.writeFileSync(RULES, 'a shorter text\n');
  const r = applyLevel(body(), { config: loadConfig, saveConfig, root: false });
  const c = loadConfig();
  assert.equal(c.allowBypass, true);
  assert.deepEqual(c.sessionDefaults, { permissionMode: 'bypassPermissions', effort: 'xhigh', lead: true, helpers: { provider: 'hub-api', models: { coder: 'claude-opus-5-5' } }, others: ['hub-api'] });
  assert.equal(c.sessionTitles, true, 'another setting stays');
  assert.deepEqual(getAutoSwitch().order, ['hub-api', 'sub2']);
  assert.deepEqual(r.left, ['gone']);
  assert.equal(fs.readFileSync(RULES, 'utf8'), HUB_RULES, 'one rules text: the hub\'s');
  const kept = fs.readdirSync(box.state).filter((n) => n.startsWith('rules-before-level-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(box.state, kept[0]), 'utf8'), 'a shorter text\n');
  // The helpers then run on the hub's row here: no key file was copied.
  assert.deepEqual(cleanHelpers(c.sessionDefaults.helpers, 'sub2'), { provider: 'hub-api', models: { coder: 'claude-opus-5-5' } });
  assert.deepEqual(fs.readdirSync(box.profiles).filter((n) => n.endsWith('.env')), ['sub2.env']);
});

test('as root, or with the switch off on the hub, bypass is not set and the default mode is left out', () => {
  for (const [root, allow] of [[true, true], [false, false]]) {
    const r = applyLevel({ ...body(), allowBypass: allow }, { config: loadConfig, saveConfig, root });
    assert.equal(loadConfig().allowBypass, false);
    assert.equal(loadConfig().sessionDefaults.permissionMode, undefined);
    assert.ok(r.said.some((l) => /bypass permissions mode left out/.test(l)));
  }
});

test('the computer\'s route: only the hub\'s token with its page mark; Tia, a plain token or no mark are refused', async () => {
  const hub = createToken('made-up-hub', { hub: true });
  const script = createToken('made-up-script');
  const call = (tokenId, headers) => {
    const route = levelFeature(ctxOf(), { tokenId: () => tokenId }).routes[0];
    return route[2]({ headers, body: { sessionDefaults: { effort: 'low' } } }, []);
  };
  saveConfig({ sessionDefaults: { effort: 'max' } });
  for (const [id, h, why] of [[hub.id, {}, 'no mark'], [hub.id, { [OWNER_PAGE_HEADER]: '1', [SELF_HEADER]: '1' }, 'Tia'], [script.id, { [OWNER_PAGE_HEADER]: '1' }, 'plain token'], [hub.id, { authorization: 'Bearer tia_x', [OWNER_PAGE_HEADER]: '1' }, 'Tia key']]) {
    await assert.rejects(call(id, h), (e) => e.status === 403, why);
    assert.equal(loadConfig().sessionDefaults.effort, 'max', `${why}: nothing changed`);
  }
  await call(hub.id, { [OWNER_PAGE_HEADER]: '1' });
  assert.equal(loadConfig().sessionDefaults.effort, 'low');
});

test('the hub\'s route sends its settings to the computer with its token and page mark', async () => {
  const hubTok = createToken('made-up-hub2', { hub: true });
  const seen = [];
  const feature = levelFeature(ctxOf(), { tokenId: () => hubTok.id });
  const pc = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    seen.push({ auth: req.headers.authorization, mark: req.headers[OWNER_PAGE_HEADER] });
    try {
      const out = await feature.routes[0][2]({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }, []);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(e.status || 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
  await new Promise((r) => pc.listen(0, '127.0.0.1', r));
  const m = machineEntry('bee', { via: 'join', joinId: 'a1b2c3d4e5f6', port: pc.address().port, token: 'hop_made-up-token' });
  putMachine(m);
  const dash = miniDashboard({ createMachines, opts: { levelBody: body } });
  await new Promise((r) => dash.server.listen(0, '127.0.0.1', r));
  const b = asBrowser(`http://127.0.0.1:${dash.server.address().port}`);
  try {
    const r = await b('/api/machines/bee/level', { body: {} });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.left, ['gone']);
    assert.deepEqual(seen, [{ auth: 'Bearer hop_made-up-token', mark: '1' }]);
    assert.equal(loadConfig().sessionDefaults.helpers.provider, 'hub-api');
    assert.equal((await b('/api/machines/nobody/level', { body: {} })).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${dash.server.address().port}/api/machines/bee/level`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: COOKIE, Origin: 'http://other.example' }, body: '{}' })).status, 403, 'another site');
  } finally {
    await new Promise((r) => pc.close(r));
    dash.close?.();
    dash.server.close();
  }
});
