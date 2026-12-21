// The round trip: alpha's own state in one sealed file, restored on beta, a fresh home. Every file a backup carries
// comes back byte for byte (or rewritten for beta's home); what git holds is a pointer; the dry run writes nothing; a
// file that is not right changes nothing; a restore that fails half way puts beta back as it was.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { dropWorld } from '../workspace/dropfix.mjs';
import { treeHash } from '../move/helpers.mjs';

const MARK = 'MARKVALUE-backup-61c0';
const W = await dropWorld('backup-rt', { labels: ['alpha', 'beta'] });
const [A, B] = W.computers;
test.after(() => W.cleanup());
const FAST = { N: 2 ** 14, r: 8, p: 1 };
const now = Date.UTC(2026, 11, 20, 3, 30, 0);
const seal = await import('../../src/backup/seal.mjs');
const { makeBackup } = await import('../../src/backup/make.mjs');
const { lookBackup, restoreBackup } = await import('../../src/backup/restore.mjs');
const key = seal.makeKey('passphrase', 'correct horse battery', FAST);
const out = path.join(W.root, 'out', 'one.hoprigbackup');

const w = (f, t) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t, { mode: 0o600 });
};
const cfgOf = (c) => c.env.HOPRIG_CONFIG_DIR;
const stOf = (c) => c.env.HOPRIG_STATE_DIR;
const slug = (h) => h.replace(/[^A-Za-z0-9]/g, '-');

// ---- alpha's state ----
A.use();
const { saveConfig, loadConfig } = await import('../../src/config.mjs');
w(path.join(A.env.HOPRIG_PROFILES_DIR, 'shop-api.env'), `LABEL="Shop API"\nANTHROPIC_API_KEY=${MARK}-api\nANTHROPIC_BASE_URL=https://api.example.test\n`);
saveConfig({ claudeArgs: ['--verbose'], sessionDefaults: { effort: 'high' }, automation: { schedules: { enabled: true, lateHours: 6, list: [{ id: 's1', enabled: true, label: 'Morning', when: { kind: 'daily', time: '09:00' }, since: 0, action: { type: 'start', dir: path.join(A.home, 'Workspace', 'projects', 'shop'), profile: 'shop-api' } }] } }, server: { tokens: [{ id: 'aaaaaaaaaaaa', hash: 'a'.repeat(64), name: 'own' }] } });
w(path.join(cfgOf(A), 'connectors.json'), `${JSON.stringify({ v: 1, list: [{ name: 'shopdb', kind: 'program', command: 'shop-mcp', args: [], secrets: [{ name: 'TOKEN', env: 'SHOP_TOKEN' }], scope: { project: path.join(A.home, 'Workspace', 'projects', 'shop') }, off: [] }], removed: [] })}\n`);
w(path.join(cfgOf(A), 'connectors', 'shopdb.env'), `TOKEN="${MARK}-connector"\n`);
w(path.join(cfgOf(A), 'hubprov.json'), '{"on":true}\n');
// the team (its bot, people and linked chats), what was sent to whom and approved, and the calendar's private address
const TEAM = [['team', 'bot.json'], ['team', 'team.json'], ['calendar', 'ical.json']];
w(path.join(cfgOf(A), 'team', 'bot.json'), `{"token":"${MARK}-bot","username":"desk_bot","id":1}\n`);
w(path.join(cfgOf(A), 'team', 'team.json'), '{"v":1,"people":[{"id":"ravi","name":"Ravi","role":"","chat":{"id":"5","user":"5","name":"Ravi","at":"2026-12-20"}}],"code":null,"offset":7}\n');
w(path.join(cfgOf(A), 'team', 'team.json.9.tmp'), 'a cut write\n');
w(path.join(cfgOf(A), 'calendar', 'ical.json'), `{"url":"https://calendar.example.com/${MARK}-ical.ics"}\n`);
w(path.join(stOf(A), 'team-sent.json'), '{"v":1,"sent":[{"item":"t1","person":"ravi","chat":"5","msg":4,"key":"0123456789"}]}\n');
w(path.join(stOf(A), 'team-ok.json'), '{"v":1,"ok":[{"item":"t1","by":"ravi"}]}\n');
// the server and store keys: carried, sealed (a .p8 cannot be downloaded from Apple twice)
const APPLE = ['AuthKey_', 'ABCDE', '12345', '.p8'].join('');
w(path.join(cfgOf(A), 'host', 'links.json'), '{"links":[{"name":"shop","panel":"cpanel"}]}\n');
w(path.join(cfgOf(A), 'host', 'shop.env'), `TOKEN="${MARK}-panel"\n`);
w(path.join(cfgOf(A), 'host', 'shop.db-bob.env'), `PASSWORD="${MARK}-db"\n`);
w(path.join(cfgOf(A), 'host', 'links.json.123.tmp'), 'a cut write\n');
w(path.join(cfgOf(A), 'store', 'play.json'), `{"type":"service_account","k":"${MARK}-play"}\n`);
w(path.join(cfgOf(A), 'store', 'apple.json'), '{"keyId":"ABCDE12345"}\n');
w(path.join(cfgOf(A), 'store', APPLE), `${MARK}-apple\n`);
w(path.join(cfgOf(A), 'assistant', 'skills', 'mine', 'SKILL.md'), '# mine\n');
w(path.join(stOf(A), 'assistant', 'conversations', 'c1', 'turns.jsonl'), '{"t":1}\n');
w(path.join(stOf(A), 'assistant', 'watches.json'), '[]\n');
w(path.join(stOf(A), 'assistant', 'jobs', 'j1.json'), '{"running":true}\n');
w(path.join(stOf(A), 'assistant-audit.jsonl'), '{"a":1}\n');
w(path.join(stOf(A), 'chats.json'), JSON.stringify([{ id: 'c1', folder: path.join(A.home, 'Workspace') }, { id: 'c2' }]));
w(path.join(stOf(A), 'automation', 'schedules.json'), JSON.stringify({ s1: { last: now - 3600_000 } }));
w(path.join(stOf(A), 'work-alone', 'modes.json'), '{"x":1}\n');
w(path.join(stOf(A), 'work-alone', 'trees.json'), '{"tree":1}\n');
w(path.join(stOf(A), 'work-history', 'h1.json'), '{"run":1}\n');
for (const n of ['web-sessions.json', 'assistant-token', 'transfer-keys.json']) w(path.join(stOf(A), n), `${MARK}-never\n`);
const conv = path.join(A.claude, 'projects', `${slug(A.home)}-Workspace-projects-shop`);
w(path.join(conv, 'new.jsonl'), '{"m":1}\n');
w(path.join(conv, 'old.jsonl'), '{"m":0}\n');
fs.utimesSync(path.join(conv, 'old.jsonl'), new Date(now - 30 * 86400_000), new Date(now - 30 * 86400_000));
w(path.join(A.claude, '.credentials.json'), `{"token":"${MARK}-signin"}\n`);
const gwData = Buffer.from(JSON.stringify({ accounts: 2, secret: `${MARK}-gateway` }));
const gwPass = `${MARK}-passphrase`;
/** Every file below a folder that holds a text. */
const holding = (root, text) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.isFile() && fs.readFileSync(f, 'latin1').includes(text)) out.push(f);
    }
  };
  walk(root);
  return out;
};
const theirCommit = W.sh(A.brain, 'rev-parse', 'HEAD');

let made;
test('alpha makes one sealed file: no value of its state outside the seal, the left-out and the pointers said', async () => {
  A.use();
  made = await makeBackup({ outFile: out, key, now, dir: A.ws, projects: A.projects, home: A.home, gateway: async () => ({ included: true, data: gwData, passphrase: gwPass }) });
  const raw = fs.readFileSync(out, 'latin1');
  assert.ok(!raw.includes(MARK), 'nothing in clear');
  assert.ok(!raw.includes('alpha'), 'no computer name outside the seal');
  const m = made.manifest;
  assert.deepEqual(m.pointers.find((p) => p.what === 'brain'), { what: 'brain', remote: W.u.brain, commit: theirCommit });
  assert.ok(m.pointers.some((p) => p.what === 'project' && p.name === 'shop' && p.remote === W.u.shop));
  assert.deepEqual(m.gateway, { included: true });
  assert.ok(!JSON.stringify(m).includes(gwPass), 'the passphrase is no part of the list');
  assert.deepEqual(made.manifest.counts.gateway, 2, 'the gateway file and its passphrase');
  assert.deepEqual(holding(A.home, gwPass), [], 'the passphrase is nowhere on alpha but inside the sealed file');
  const old = m.left.find((l) => /older than 7 days/.test(l.what));
  assert.equal(old.count, 1, 'the old conversation is said, not silently dropped');
  assert.equal(m.counts.connectors, 2);
  assert.equal(m.counts.host, 3, 'the links, the token and the made password; not a cut write');
  assert.equal(m.counts.store, 3);
});

let before;
test('the dry run on beta reads every group and writes not one byte', async () => {
  B.use();
  before = treeHash(B.home);
  const v = await lookBackup({ file: out, secret: 'correct horse battery', dir: B.ws, home: B.home });
  assert.deepEqual(treeHash(B.home), before, 'nothing written');
  assert.equal(v.from, 'alpha');
  const ids = v.groups.map((g) => g.id);
  for (const id of ['settings', 'providers', 'connectors', 'host', 'store', 'assistant', 'records', 'schedules', 'work', 'gateway']) assert.ok(ids.includes(id), id);
  assert.equal(v.groups.find((g) => g.id === 'gateway').count, 1, 'the passphrase is not shown as a file');
  assert.ok(v.pointers.length >= 2);
  assert.ok(v.stays.some((s) => /Claude sign-in/.test(s.what)));
  assert.ok(!JSON.stringify(v).includes(MARK), 'the dry run names no value');
});

test('a wrong passphrase and a changed file change nothing on beta', async () => {
  B.use();
  await assert.rejects(restoreBackup({ file: out, secret: 'not the passphrase', dir: B.ws, home: B.home }), (e) => e.code === 'wrong-secret');
  const bad = path.join(W.root, 'out', 'bad.hoprigbackup');
  const b = fs.readFileSync(out);
  b[b.length - 30] ^= 1;
  fs.writeFileSync(bad, b);
  await assert.rejects(restoreBackup({ file: bad, secret: 'correct horse battery', dir: B.ws, home: B.home }));
  assert.deepEqual(treeHash(B.home), before);
});

test('the restore on beta: every carried file comes back, rewritten for beta\'s home; nothing of alpha\'s identity', async () => {
  B.use();
  const asked = [];
  const r = await restoreBackup({ file: out, secret: 'correct horse battery', dir: B.ws, home: B.home, now, gateway: async (...a) => (asked.push(a), { imported: false, why: 'the gateway is not running' }) });
  assert.equal(r.ok, true);
  const same = (rel, base = (c) => c.home) => assert.equal(fs.readFileSync(path.join(base(B), rel), 'utf8'), fs.readFileSync(path.join(base(A), rel), 'utf8'), rel);
  same('shop-api.env', (c) => c.env.HOPRIG_PROFILES_DIR);
  same(path.join('connectors', 'shopdb.env'), cfgOf);
  same('hubprov.json', cfgOf);
  for (const f of [['host', 'links.json'], ['host', 'shop.env'], ['host', 'shop.db-bob.env'], ['store', 'play.json'], ['store', 'apple.json'], ['store', APPLE]]) {
    same(path.join(...f), cfgOf);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(cfgOf(B), ...f)).mode & 0o777, 0o600, f.join('/'));
  }
  if (process.platform !== 'win32') for (const d of ['host', 'store']) assert.equal(fs.statSync(path.join(cfgOf(B), d)).mode & 0o777, 0o700, d);
  assert.ok(!fs.existsSync(path.join(cfgOf(B), 'host', 'links.json.123.tmp')), 'a cut write is not carried');
  same(path.join('assistant', 'skills', 'mine', 'SKILL.md'), cfgOf);
  same(path.join('assistant', 'conversations', 'c1', 'turns.jsonl'), stOf);
  same('assistant-audit.jsonl', stOf);
  same(path.join('work-alone', 'modes.json'), stOf);
  same(path.join('work-history', 'h1.json'), stOf);
  for (const f of TEAM) {
    same(path.join(...f), cfgOf);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(cfgOf(B), ...f)).mode & 0o777, 0o600, f.join('/'));
  }
  if (process.platform !== 'win32') for (const d of ['team', 'calendar']) assert.equal(fs.statSync(path.join(cfgOf(B), d)).mode & 0o777, 0o700, d);
  assert.ok(!fs.existsSync(path.join(cfgOf(B), 'team', 'team.json.9.tmp')), 'a cut write is not carried');
  same('team-sent.json', stOf);
  same('team-ok.json', stOf);
  assert.ok(!fs.existsSync(path.join(stOf(B), 'assistant', 'jobs')), 'running jobs stay');
  assert.ok(!fs.existsSync(path.join(stOf(B), 'work-alone', 'trees.json')), 'work trees stay');
  // rewritten for beta's home
  const list = JSON.parse(fs.readFileSync(path.join(cfgOf(B), 'connectors.json'), 'utf8'));
  assert.equal(list.list[0].scope.project, path.join(B.home, 'Workspace', 'projects', 'shop'));
  const chats = JSON.parse(fs.readFileSync(path.join(stOf(B), 'chats.json'), 'utf8'));
  assert.deepEqual(chats.map((c) => c.id), ['c1', 'c2']);
  assert.equal(chats[0].folder, path.join(B.home, 'Workspace'));
  const bconv = path.join(B.claude, 'projects', `${slug(B.home)}-Workspace-projects-shop`);
  assert.equal(fs.readFileSync(path.join(bconv, 'new.jsonl'), 'utf8'), '{"m":1}\n');
  assert.ok(!fs.existsSync(path.join(bconv, 'old.jsonl')), 'the old conversation was left out, as the backup said');
  const cfg = loadConfig();
  assert.deepEqual(cfg.claudeArgs, ['--verbose']);
  assert.equal(cfg.automation.schedules.list[0].action.dir, path.join(B.home, 'Workspace', 'projects', 'shop'));
  assert.ok(!(cfg.server && cfg.server.tokens && cfg.server.tokens.length), 'no token of alpha');
  assert.equal(JSON.parse(fs.readFileSync(path.join(stOf(B), 'automation', 'schedules.json'), 'utf8')).s1.last, now - 3600_000);
  // the gateway was handed its file and the passphrase; it did not run, so the file waits, owner-only
  assert.equal(asked.length, 1);
  assert.equal(asked[0][0].toString(), gwData.toString());
  assert.equal(asked[0][1], gwPass);
  assert.deepEqual(r.gateway, { imported: false, why: 'the gateway is not running' });
  assert.equal(fs.readFileSync(r.gatewayExport, 'utf8'), gwData.toString());
  assert.deepEqual(holding(B.home, gwPass), [], 'the passphrase is written nowhere on beta');
  // never: identity, tokens, the sign-in
  for (const n of ['web-sessions.json', 'assistant-token', 'transfer-keys.json']) {
    const f = path.join(stOf(B), n);
    assert.ok(!fs.existsSync(f) || !fs.readFileSync(f, 'utf8').includes(MARK), n);
  }
  assert.ok(!fs.existsSync(path.join(B.claude, '.credentials.json')));
  assert.ok(r.pointers.some((p) => p.what === 'brain' && p.commit === theirCommit));
});

test('a restore that fails half way puts beta back as it was', async () => {
  B.use();
  const was = treeHash(B.home, ['.state/move-kept']);
  // A file where a folder must be made: the swap cannot write the Tia conversation there.
  const block = path.join(stOf(B), 'assistant', 'conversations');
  fs.rmSync(block, { recursive: true, force: true });
  fs.writeFileSync(block, 'in the way\n');
  const blocked = treeHash(B.home, ['.state/move-kept']);
  const asked = [];
  await assert.rejects(restoreBackup({ file: out, secret: 'correct horse battery', dir: B.ws, home: B.home, now: now + 1000, gateway: async (...a) => (asked.push(a), { imported: true, secrets: 'restored' }) }), (e) => e.code === 'swap');
  assert.deepEqual(treeHash(B.home, ['.state/move-kept']), blocked);
  assert.deepEqual(asked, [], 'the gateway is asked only once this computer\'s own files are in');
  void was;
});

test('a restore cut by a kill in the middle is put back at the next restore\'s start', async () => {
  B.use();
  const { healRestore } = await import('../../src/backup/restore.mjs');
  const { journal } = await import('../../src/move/kept.mjs');
  const kept = path.join(stOf(B), 'move-kept', 'kept-20990101');
  const made = path.join(stOf(B), 'made-by-the-cut.json');
  const replaced = path.join(stOf(B), 'replaced.json');
  fs.writeFileSync(made, 'new\n');
  fs.writeFileSync(replaced, 'the backup\'s\n');
  fs.mkdirSync(path.join(kept, 'x'), { recursive: true });
  fs.writeFileSync(path.join(kept, 'x', 'replaced.json'), 'mine\n');
  journal(kept, { k: 'r', abs: replaced, to: path.join(kept, 'x', 'replaced.json') });
  journal(kept, { k: 'c', abs: made });
  fs.mkdirSync(path.join(stOf(B), 'backup-in'), { recursive: true });
  fs.writeFileSync(path.join(stOf(B), 'backup-in', 'state.json'), JSON.stringify({ status: 'restoring', kept }));
  assert.equal(healRestore(), true);
  assert.ok(!fs.existsSync(made));
  assert.equal(fs.readFileSync(replaced, 'utf8'), 'mine\n');
  assert.ok(!fs.existsSync(path.join(stOf(B), 'backup-in')));
  assert.equal(healRestore(), false, 'once');
});

test('two names that differ only in case: on a disk that takes them as one, the dry run and the restore refuse in plain words, nothing staged', async () => {
  A.use();
  const twin = path.join(A.claude, 'projects', `${slug(A.home)}-Workspace-projects-Shop`);
  w(path.join(twin, 'new.jsonl'), '{"m":2}\n');
  const both = fs.readdirSync(path.join(A.claude, 'projects')).filter((n) => n.toLowerCase() === path.basename(conv).toLowerCase()).length;
  if (both < 2) return; // this disk takes the two names as one itself: such a backup is made only on a disk that tells them apart
  const two = path.join(W.root, 'out', 'case.hoprigbackup');
  try {
    await makeBackup({ outFile: two, key, now, dir: A.ws, projects: A.projects, home: A.home, gateway: async () => ({ included: false }) });
  } finally {
    fs.rmSync(twin, { recursive: true, force: true });
  }
  B.use();
  const was = treeHash(B.home, ['.state/move-kept']);
  const plain = (e) => e.code === 'case' && /differ only in case/.test(e.message) && e.message.includes('-Workspace-projects-Shop') && e.message.includes('-Workspace-projects-shop') && /nothing was changed/.test(e.message);
  const o = { file: two, secret: 'correct horse battery', dir: B.ws, home: B.home, foldsCase: true };
  await assert.rejects(lookBackup(o), plain);
  await assert.rejects(restoreBackup({ ...o, now: now + 2000, gateway: null }), plain);
  assert.deepEqual(treeHash(B.home, ['.state/move-kept']), was, 'nothing changed');
  assert.ok(!fs.existsSync(path.join(stOf(B), 'backup-in')), 'no stage left');
  // A disk that tells them apart takes the backup as it is.
  assert.ok((await lookBackup({ ...o, foldsCase: false })).groups.some((g) => g.id === 'records'));
});

test('a restore on the same computer never sends a task again: its newer ledger lines stay, its approvals stay; the dry run names the team bot', async () => {
  A.use();
  const sentA = path.join(stOf(A), 'team-sent.json');
  const okA = path.join(stOf(A), 'team-ok.json');
  // Since the backup alpha sent t2 too, and its approvals changed.
  const newer = { v: 1, sent: [{ item: 't1', person: 'ravi', chat: '5', msg: 4, key: '0123456789' }, { item: 't2', person: 'ravi', chat: '5', msg: 9, key: '9876543210' }] };
  w(sentA, `${JSON.stringify(newer)}\n`);
  const okNow = '{"v":1,"ok":[{"item":"t2","by":"ravi","m":"x","sig":"y"}]}\n';
  w(okA, okNow);
  const v = await lookBackup({ file: out, secret: 'correct horse battery', dir: A.ws, home: A.home });
  assert.equal(v.bot, true, 'the backup holds the team bot');
  const { lookLines } = await import('../../src/backup/cli.mjs');
  assert.ok(lookLines(v).some((l) => /only one computer reads a bot: stop Hoprig on the computer that runs it now, or remove the bot there \(Settings, Team chat\)/.test(l)), lookLines(v).join('\n'));
  const r = await restoreBackup({ file: out, secret: 'correct horse battery', dir: A.ws, home: A.home, now, gateway: null });
  assert.equal(r.ok, true);
  const sent = JSON.parse(fs.readFileSync(sentA, 'utf8')).sent;
  assert.deepEqual(sent.map((s) => `${s.item}|${s.person}`).sort(), ['t1|ravi', 't2|ravi'], 'the line sent after the backup stays');
  assert.equal(fs.readFileSync(okA, 'utf8'), okNow, 'this computer\'s approvals stay as they are');
});
