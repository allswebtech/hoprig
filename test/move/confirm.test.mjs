// The whole move with the sign-in switch off: alpha's four providers, gateway, schedules, chats, conversations and
// credentials arrive on gamma, rewritten for it; what belongs to one computer never travels; alpha is no hub afterwards.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { GWSECRET, LOGIN, MARK, TOKENS, fullMove, moveWorld } from './world.mjs';
import { allText } from './helpers.mjs';

const W = await moveWorld('hmove-confirm');
const { A, N } = W;
test.after(() => W.cleanup());
const slug = (p) => p.replace(/[^A-Za-z0-9]/g, '-');
const aKeys = (await import('node:fs')).readFileSync(path.join(A.home, '.state', 'transfer-keys.json'), 'utf8');
const aWriter = fs.readFileSync(path.join(A.home, '.state', 'work-writer'), 'utf8');
let done;

test('Make this my hub by Tia, a token or the hub token is refused; the owner\'s own page does it', async () => {
  const look = await W.page(A, 'POST', '/api/move/look', {});
  const start = await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma', seen: look.json.seen });
  assert.equal(start.status, 200, JSON.stringify(start));
  for (const [who, r] of [['Tia', await W.tia(N, 'POST', '/api/move/confirm', {})], ['a token', await W.token(N, 'POST', '/api/move/confirm', {})], ['the hub token', await W.hub(N, 'POST', '/api/move/confirm', {})]]) {
    assert.equal(r.status, 403, `${who}: ${JSON.stringify(r)}`);
  }
  assert.equal((await W.page(N, 'GET', '/api/move/state')).json.incoming.status, 'staged', 'still waiting');
  N.use();
  assert.equal(fs.existsSync(path.join(N.home, '.profiles', 'shop-api.env')), false, 'nothing is placed before the press');
  const c = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(c.status, 200, JSON.stringify(c));
  done = c.json;
  assert.equal(done.follow, 2);
  assert.ok((await import('../../src/move/swapped.mjs')).generation() >= 1, 'what the automations cached is read again after the swap');
  assert.match(done.kept, /^kept-20261127$/);
});

test('the providers, schedules, chats, conversations, credentials and gateway arrive rewritten for gamma', async () => {
  N.use();
  const read = (...p) => fs.readFileSync(path.join(N.home, ...p), 'utf8');
  for (const n of ['shop-api', 'shop-sub', 'shop-gw', 'shop-oai']) assert.ok(fs.existsSync(path.join(N.home, '.profiles', `${n}.env`)), n);
  assert.match(read('.profiles', 'shop-api.env'), new RegExp(`${MARK}-api`));
  assert.match(read('.profiles', 'shop-sub.env'), new RegExp(`${MARK}-sub`), 'a setup-token subscription moves with the providers');
  const cfg = JSON.parse(read('.config', 'hoprig', 'config.json'));
  assert.deepEqual(cfg.claudeArgs, ['--verbose']);
  assert.equal(cfg.automation.schedules.list.length, 2);
  assert.ok(cfg.automation.schedules.list.every((s) => s.computer === undefined), 'no schedule points at another computer by id any more');
  assert.equal(cfg.hubEpoch, 1);
  assert.equal(cfg.computer.label, 'gamma', 'its own label');
  assert.equal((cfg.server || {}).machineLabel, undefined);
  assert.equal(cfg.publicLink, undefined, 'the public address stays bound to alpha\'s tunnel');
  assert.equal(JSON.stringify(cfg.server || {}).includes(TOKENS), false, 'alpha\'s tokens did not come');
  const chats = read('.state', 'chats.json');
  const inJson = (p) => JSON.stringify(p).slice(1, -1); // a path as a JSON file holds it (a Windows backslash doubled)
  assert.ok(chats.includes(inJson(N.home)) && !chats.includes(inJson(A.home)), 'the home path of the chats is gamma\'s');
  assert.ok(fs.existsSync(path.join(N.claude, 'projects', `${slug(N.home)}-Workspace-projects-shop`, 'a.jsonl')), 'the conversation folder is named for gamma\'s home');
  assert.equal(fs.existsSync(path.join(N.claude, 'projects', `${slug(A.home)}-Workspace-projects-shop`)), false);
  assert.equal(fs.readFileSync(path.join(N.ws, 'credentials', 'shop', 'shop.env'), 'utf8'), `API_KEY=${MARK}-cred\n`);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(N.ws, 'credentials', 'shop', 'shop.env')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(N.home, '.trouteai')).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(N.home, '.profiles', 'shop-api.env')).mode & 0o777, 0o600);
  }
  assert.equal(JSON.parse(read('.state', 'automation', 'schedules.json')).s1.last, W.clock.t, 'what each schedule handled last came along');
  assert.equal(read('.state', 'work-history', 'h1.json'), '{"run":1}\n');
});

test('the gateway came whole, checked first, without its address, command token, logs or backups', async () => {
  const g = path.join(N.home, '.trouteai');
  for (const f of ['storage.sqlite', 'storage.sqlite-wal', 'storage.sqlite-shm', 'server.env', 'initial-admin-password.txt']) assert.ok(fs.existsSync(path.join(g, f)), f);
  const env = fs.readFileSync(path.join(g, 'server.env'), 'utf8');
  assert.match(env, new RegExp(`API_KEY_SECRET=${GWSECRET}`), 'the key that opens the accounts moved');
  assert.doesNotMatch(env, /HOST=|NEXT_PUBLIC_BASE_URL=|old\.example/, 'the old address is not carried');
  for (const f of ['cli-token', 'db_backups', 'logs']) assert.equal(fs.existsSync(path.join(g, f)), false, `${f} is left`);
  const calls = W.gwN.calls;
  assert.ok(calls.indexOf('check') >= 0 && calls.indexOf('check') < calls.indexOf('start'), `check before start: ${calls}`);
});

test('what belongs to one computer never travelled: file by file', async () => {
  N.use();
  const text = allText(N.home);
  assert.equal(text.includes(TOKENS), false, 'no token, secret or run file of alpha is anywhere on gamma');
  assert.equal(text.includes(LOGIN), false, 'the sign-in file stays: its switch is off');
  const nKeys = fs.readFileSync(path.join(N.home, '.state', 'transfer-keys.json'), 'utf8');
  assert.notEqual(nKeys, aKeys, 'its own transfer keys');
  if (fs.existsSync(path.join(N.home, '.state', 'work-writer'))) assert.notEqual(fs.readFileSync(path.join(N.home, '.state', 'work-writer'), 'utf8'), aWriter, 'its own Work writer id');
  for (const f of ['web-sessions.json', 'assistant-token', 'work-command-token', 'project-command-token', 'token-use.json', 'dashboard.json', 'server.json', 'joined.json', 'machines.json', 'join-reservations.json']) {
    for (const dir of [path.join(N.home, '.state'), path.join(N.home, '.config', 'hoprig')]) assert.equal(fs.existsSync(path.join(dir, f)), false, `${f} is not on gamma`);
  }
  assert.equal(fs.existsSync(path.join(N.home, '.state', 'runs', 'r.json')), false);
  assert.equal(fs.existsSync(path.join(N.claude, '.credentials.json')), false);
});

test('gamma revoked the old hub\'s token, kept its own files, and lists the computers that have to follow', async () => {
  assert.deepEqual(W.revoked, ['hubtok']);
  assert.ok(fs.existsSync(path.join(N.home, '.state', 'move-kept', 'kept-20261127')));
  const follow = JSON.parse(fs.readFileSync(path.join(N.home, '.state', 'move-follow.json'), 'utf8'));
  assert.equal(follow.from, 'alpha');
  assert.deepEqual(follow.computers.map((c) => c.label).sort(), ['delta', 'gamma']);
  assert.equal(JSON.stringify(follow).includes(TOKENS), false, 'the list of links holds no token');
  const st = await W.page(N, 'GET', '/api/move/state');
  assert.equal(st.json.hub, true);
  assert.equal(st.json.follow, 0, "the count is the follow duty: this world has no follow wire, so nothing is expected");
  assert.equal(st.json.incoming, null);
});

test('alpha is no hub: its providers and gateway are in one sealed backup, it refuses hub acts, also after a restart', async () => {
  A.use();
  const { loadConfig } = await import('../../src/config.mjs');
  const m = loadConfig().movedTo;
  assert.equal(m.label, 'gamma');
  assert.equal(m.epoch, 1);
  assert.equal(fs.readdirSync(path.join(A.home, '.profiles')).length, 0, 'the providers left their place');
  assert.equal(fs.existsSync(path.join(A.home, '.trouteai', 'storage.sqlite')), false);
  assert.equal(fs.existsSync(path.join(A.claude, '.credentials.json')), true, 'the sign-in file is left: its switch was off');
  const bak = path.join(A.home, '.state', 'move-backup');
  assert.ok(fs.existsSync(path.join(bak, 'backup.bin')));
  assert.equal(allText(bak).includes(MARK), false, 'the backup is sealed: no value in it in clear');
  assert.ok(W.gwA.calls.includes('autostart-off'));
  assert.deepEqual(W.publicStopped, [true]);
  // a restart: the routes are built again, the state is read from the files
  W.rebuild();
  const { movedGate } = await import('../../src/move/mode.mjs');
  for (const [method, p] of [['POST', '/api/sessions'], ['POST', '/api/chats'], ['POST', '/api/automation/schedules'], ['POST', '/api/automation/settings'], ['POST', '/m/gamma/api/sessions'], ['GET', '/m/gamma/api/state']]) {
    const g = movedGate(method, p);
    assert.equal(g && g.status, 409, `${method} ${p}`);
    assert.match(g.body.error, /^Hoprig moved to gamma on 27 Nov 2026\. This computer is no longer your hub\.$/);
  }
  assert.equal(movedGate('POST', '/m/gamma/api/follow/notice'), null, 'the one duty it keeps');
  assert.equal(movedGate('GET', '/api/state'), null);
  const start = await W.page(A, 'POST', '/api/move/start', { to: 'gamma', typed: 'gamma' });
  assert.equal(start.status, 409);
  assert.equal(start.json.code, 'moved');
  const st = (await W.page(A, 'GET', '/api/move/state')).json;
  assert.equal(st.hub, false);
  assert.equal(st.moved.words, 'Hoprig moved to gamma. This computer is no longer your hub and uses no provider.');
  assert.equal(st.backup.daysLeft, 7);
});

test('one schedule across the move fires once, on gamma, with a stand-in clock', async () => {
  const S = await import('../../src/automation/schedules.mjs');
  const { loadConfig } = await import('../../src/config.mjs');
  N.use();
  const list = loadConfig().automation.schedules.list.filter((s) => s.id === 's1');
  const data = JSON.parse(fs.readFileSync(path.join(N.home, '.state', 'automation', 'schedules.json'), 'utf8'));
  const t0 = W.clock.t + 30_000; // 09:00:30, the slot alpha already handled
  assert.equal(S.decide({ schedules: list, lateHours: 6, data, now: t0 }).actions.length, 0, 'the slot alpha ran does not run again');
  assert.equal(S.decide({ schedules: list, lateHours: 6, data: {}, now: t0 }).actions.length, 1, 'without the record it would have (the carry is what stops it)');
  const next = W.clock.t + 24 * 3600_000 + 5_000;
  const d = S.decide({ schedules: list, lateHours: 6, data, now: next });
  assert.equal(d.actions.length, 1, 'tomorrow it runs once');
  assert.equal(S.decide({ schedules: list, lateHours: 6, data: d.data, now: next + 60_000 }).actions.length, 0, 'and not twice');
  // alpha\'s own tick starts nothing: its scheduler is off in moved mode
  A.use();
  const { movedMode } = await import('../../src/move/mode.mjs');
  assert.ok(movedMode());
});
