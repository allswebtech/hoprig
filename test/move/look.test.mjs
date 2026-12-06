// The dry run of a move: groups, names, counts and sizes; never a value, a hash or the name of a credentials file; what
// stays and why; the sign-in switch off; the advanced fold; the 2 GB limit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { GWSECRET, LOGIN, MARK, TOKENS, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-look');
const { A } = W;
test.after(() => W.cleanup());
const look = async (options) => (await W.page(A, 'POST', '/api/move/look', { options })).json;

test('the dry run names groups with counts and sizes, and no value, hash or credentials file name', async () => {
  const v = await look();
  assert.equal(v.ok, true);
  const g = Object.fromEntries(v.groups.map((x) => [x.id, x]));
  assert.deepEqual(g.providers.rows.map((r) => r.kind).sort(), ['api', 'api', 'openai', 'subscription']);
  assert.deepEqual(g.providers.rows.map((r) => r.name).sort(), ['shop-api', 'shop-gw', 'shop-oai', 'shop-sub']);
  assert.deepEqual(g.gateway.rows.filter((r) => ['Accounts', 'Combos', 'Keys'].includes(r.name)).map((r) => [r.name, r.count]), [['Accounts', 2], ['Combos', 1], ['Keys', 3]]);
  assert.deepEqual(g.links.rows.map((r) => [r.name, r.own]).sort(), [['delta', false], ['gamma', true]]);
  assert.deepEqual(g.records.rows.map((r) => [r.name, r.count]), [['Chats', 3], ['Claude Code conversations', 2], ['Schedules', 2], ['Work history', 1]]);
  assert.equal(g.map.rows[0].count, 1);
  assert.equal(g.credentials.rows[0].count, 1);
  assert.ok(g.records.rows[1].size > 0, 'a size');
  const text = JSON.stringify(v);
  for (const secret of [MARK, GWSECRET, LOGIN, TOKENS, 'shop.env', 'storage.sqlite']) assert.equal(text.includes(secret), false, `${secret} is not in the dry run`);
  assert.equal(/[0-9a-f]{32}/.test(text.replace(/"seen":"[0-9a-f]+"/, '')), false, 'no hash of anything');
});

test('it says what does not move and why', async () => {
  const v = await look();
  const text = v.stays.map((s) => `${s.what} ${s.why}`).join('\n');
  for (const must of [/id, name and Work writer id/, /Transfer keys/, /browsers signed in/, /join secrets/, /Tia/, /public address/, /Project files/, /logs, backups/]) assert.match(text, must);
  assert.ok(v.stays.every((s) => s.what && s.why));
});

test('the sign-in switch is off, and the advanced fold has its defaults', async () => {
  const v = await look();
  assert.equal(v.signIn.on, false);
  assert.equal(v.signIn.files, 1);
  assert.equal(v.signIn.words, 'Also move the Claude sign-in (this computer signs out)');
  assert.deepEqual([v.advanced.gatewayLogs.on, v.advanced.conversations.on, v.advanced.credentials.on], [false, true, true]);
  assert.ok(v.advanced.gatewayLogs.size > 0);
  const off = await look({ conversations: false, credentials: false });
  assert.equal(off.groups.find((x) => x.id === 'credentials'), undefined);
  assert.equal(off.groups.find((x) => x.id === 'records').rows.some((r) => r.name === 'Claude Code conversations'), false);
});

test('the bundle holds the login file only with the switch', async () => {
  const { lookNow } = await import('../../src/move/look.mjs');
  A.use();
  const off = await lookNow({ dir: A.ws, projects: A.projects, gw: W.gwA });
  assert.equal(off.plan.files.some((f) => f.g === 'signin'), false);
  const on = await lookNow({ dir: A.ws, projects: A.projects, gw: W.gwA, options: { signIn: true } });
  assert.deepEqual(on.plan.files.filter((f) => f.g === 'signin').map((f) => f.p), ['claude/.credentials.json']);
});

test('a bad option is refused', async () => {
  for (const options of [{ nonsense: true }, { signIn: 'yes' }]) assert.equal((await W.page(A, 'POST', '/api/move/look', { options })).status, 400);
});

test('more than 2 GB is said in the dry run and refused at the start', async () => {
  const big = path.join(A.claude, 'projects', 'big-folder', 'big.jsonl');
  fs.mkdirSync(path.dirname(big), { recursive: true });
  const fd = fs.openSync(big, 'w');
  fs.ftruncateSync(fd, 2 * 1024 ** 3 + 10);
  fs.closeSync(fd);
  try {
    const v = await look();
    assert.equal(v.tooBig, true);
    assert.match(v.tooBigWords, /more than a move carries \(2 GB\)/);
    const r = await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: v.seen });
    assert.equal(r.status, 413);
    const lean = await look({ conversations: false });
    assert.equal(lean.tooBig, false, 'leaving the conversations out brings it under');
  } finally {
    fs.rmSync(path.dirname(big), { recursive: true, force: true });
  }
});

test('a look that is out of date is refused at the start', async () => {
  const v = await look();
  fs.writeFileSync(path.join(A.home, '.profiles', 'shop-new.env'), 'LABEL=New\nANTHROPIC_API_KEY=x\n');
  try {
    const r = await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: v.seen });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'stale');
  } finally {
    fs.rmSync(path.join(A.home, '.profiles', 'shop-new.env'));
  }
});
