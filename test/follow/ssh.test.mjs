// A computer that cannot dial the new hub lets it in by SSH: the key comes inside the signed grant, goes into authorized_keys
// with Hoprig's mark, and the new hub finishes the swap over SSH (hoprig machines follow). Nothing changes until that swap.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { followWorld } from './world.mjs';

const w = await followWorld('ssh');
const { A, B, N } = w;
test.after(() => w.cleanup());
const F = await import('../../src/machines/follow.mjs');
const Gr = await import('../../src/machines/grants.mjs');
const T = await import('../../src/machines/tokens.mjs');
const S = await import('../../src/machines/store.mjs');
const { loadConfig, saveConfig } = await import('../../src/config.mjs');

const KEY = `ssh-ed25519 ${'AAAAC3NzaC1lZDI1NTE5AAAAI'}${'x'.repeat(30)}`;
const authorized = () => path.join(B.home, '.ssh', 'authorized_keys');
const read = () => (fs.existsSync(authorized()) ? fs.readFileSync(authorized(), 'utf8') : '');

const notice = (ssh = KEY) => {
  N.use();
  const grant = Gr.issueGrant({ to: { label: 'beta', id: B.id }, epoch: 1, ssh });
  A.use();
  const b = F.makeNotice({ to: { label: 'nova', id: N.id, url: 'https://nova.example.com' }, target: { label: 'beta', id: B.id }, epoch: 1, grant });
  B.use();
  return b;
};
const offline = async () => { throw Object.assign(new Error('nova is offline'), { code: 'offline' }); };

test('the key line is added once with the mark, and only lines with the mark are taken out again', () => {
  B.use();
  fs.mkdirSync(path.dirname(authorized()), { recursive: true });
  fs.writeFileSync(authorized(), 'ssh-ed25519 AAAAOWNERKEYOWNERKEYOWNERKEY owner@laptop');
  assert.equal(F.addAuthorizedKey(KEY), true);
  assert.equal(F.addAuthorizedKey(KEY), false, 'once');
  assert.match(read(), /owner@laptop\nssh-ed25519 .* hoprig-follow\n$/, 'the owner line is kept, ours is on its own line');
  F.removeAuthorizedKeys();
  assert.equal(read(), 'ssh-ed25519 AAAAOWNERKEYOWNERKEYOWNERKEY owner@laptop\n');
  if (process.platform !== 'win32') assert.equal((fs.statSync(authorized()).mode & 0o777).toString(8), '600');
});

test('nova cannot be reached: the key is allowed, the old hub keeps working, the state says it waits for nova by SSH', async () => {
  B.use();
  saveConfig({ server: { tokens: [] }, follow: { epoch: 0, hub: null } });
  fs.rmSync(authorized(), { force: true });
  const old = T.createToken('alpha', { hub: true });
  const r = await F.applyNotice(notice(), { dir: B.ws, callerTokenId: old.id, claim: offline });
  assert.deepEqual(r, { waiting: 'ssh', hub: 'nova' });
  assert.ok(T.verifyToken(old.token), 'nothing changed');
  assert.match(read(), / hoprig-follow\n$/);
  assert.deepEqual(F.followState().ssh, { hub: 'nova' });
  // Without a key in the grant there is no way in: the refusal is plain.
  fs.rmSync(authorized(), { force: true });
  await assert.rejects(F.applyNotice(notice(null), { dir: B.ws, callerTokenId: old.id, claim: offline }), (e) => e.code === 'offline');
  assert.equal(read(), '');
});

test('then nova runs hoprig machines follow: one swap, the key is taken out, the answer holds the token beta made', async () => {
  B.use();
  fs.rmSync(authorized(), { force: true });
  saveConfig({ server: { tokens: [] }, follow: { epoch: 0, hub: null } });
  const old = T.createToken('alpha', { hub: true });
  await F.applyNotice(notice(), { dir: B.ws, callerTokenId: old.id, claim: offline });
  const states = [];
  const r = F.acceptBySsh({ dashboard: { host: '127.0.0.1', port: 7433 }, beforeSwap: ({ made }) => states.push(!!T.verifyToken(old.token), !!T.verifyToken(made.token)) });
  assert.deepEqual(states, [true, false]);
  assert.equal(r.ok, true);
  assert.equal(T.verifyToken(old.token), null);
  assert.ok(T.verifyToken(r.token), 'the token handed back works at beta');
  assert.equal(read(), '', 'the key is gone again');
  assert.equal(loadConfig().follow.epoch, 1);
  assert.equal(F.acceptBySsh({}).ok, false, 'nothing waits any more');
});

test('nova finishes the computers it expects by SSH and lists them once, with the token each one made', async () => {
  N.use();
  S.saveMachines([]);
  F.expectFollowers({ computers: [{ label: 'beta', id: B.id, name: 'beta-box', target: 'user@example.com' }, { label: 'gamma', id: w.G.id }], epoch: 1 });
  const asked = [];
  const run = async (target) => (asked.push(target), { ok: true, token: `hop_${'d'.repeat(43)}`, tokenId: 'abcdefabcdef', host: '127.0.0.1', port: 7433 });
  assert.equal(await F.followBySsh({ run }), 1);
  assert.deepEqual(asked, ['user@example.com']);
  const list = S.loadMachines();
  assert.deepEqual(list.map((m) => [m.name, m.via, m.target]), [['beta-box', 'ssh', 'user@example.com']]);
  assert.deepEqual(F.followState().expecting.map((e) => e.label), ['gamma'], 'gamma still has to follow');
  assert.equal(await F.followBySsh({ run }), 0, 'asked once');
});

test('an address of nova that is plain http cannot be dialled by beta either: the same way in by SSH, not a refusal', async () => {
  B.use();
  saveConfig({ server: { tokens: [] }, follow: { epoch: 0, hub: null } });
  fs.rmSync(authorized(), { force: true });
  const old = T.createToken('alpha', { hub: true });
  const plain = async () => { throw Object.assign(new Error('http://nova.example.test is not encrypted'), { code: 'insecure', status: 400 }); };
  const r = await F.applyNotice(notice(), { dir: B.ws, callerTokenId: old.id, claim: plain });
  assert.deepEqual(r, { waiting: 'ssh', hub: 'nova' });
  assert.ok(T.verifyToken(old.token), 'nothing changed');
  F.removeAuthorizedKeys();
});

test('a computer marked not the owner own stays marked when nova finishes it by SSH', async () => {
  N.use();
  S.saveMachines([]);
  F.expectFollowers({ computers: [{ label: 'beta', id: B.id, name: 'beta-box', target: 'user@example.com', own: false }], epoch: 1 });
  const run = async () => ({ ok: true, token: `hop_${'e'.repeat(43)}`, tokenId: 'abcdefabcdee', host: '127.0.0.1', port: 7433 });
  assert.equal(await F.followBySsh({ run }), 1);
  assert.equal(S.loadMachines()[0].own, false, 'not given the providers and the move of a computer of his own');
});
