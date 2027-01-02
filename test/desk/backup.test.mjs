// Desk in Hoprig's backup (group `desk`, src/backup/desk.mjs, content.mjs, restore.mjs): the store as a copy the
// running Desk made (or SQLite's own backup when it does not run), its media and its API numbers' keys, all inside the
// seal; never a QR number's WhatsApp link, the local key or a device sign-in. A restore stops a running Desk, puts the
// store back whole (the replaced one's -wal and -shm go with it) and starts Desk again, which then asks for a relink.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-bk-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'cfg'), HOPRIG_STATE_DIR: path.join(home, 'st'), HOPRIG_TOOLS_DIR: path.join(home, 'tools'), CLAUDE_CONFIG_DIR: path.join(home, '.claude') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const P = await import('../../src/desk/paths.mjs');
const C = await import('../../src/backup/content.mjs');
const BD = await import('../../src/backup/desk.mjs');
const seal = await import('../../src/backup/seal.mjs');
const { makeBackup } = await import('../../src/backup/make.mjs');
const { lookBackup, restoreBackup } = await import('../../src/backup/restore.mjs');
const { keyDirs } = await import('../../src/paths.mjs');
const { openStore, SYSTEM } = await import('../../src/desk/store.mjs');

const dir = path.join(home, 'Workspace');
fs.mkdirSync(dir, { recursive: true });
const w = (f, t) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t, { mode: 0o600 });
};
const NUM = 'n_abcd1234';
const LINK = path.join(P.linksDir(), NUM, 'auth.sqlite');
const API = P.apiKeyFile('n_api98765');
const MEDIA = path.join(P.mediaDir(), 'm_1.jpg');
w(LINK, 'whatsapp-link-keys');
w(path.join(P.linksDir(), NUM, 'lock'), '{"pid":1}');
w(P.localKeyFile(), `${'k'.repeat(43)}\n`);
w(P.signinFile(), 'device-sign-ins');
w(API, `WHATSAPP_TOKEN=${['EAAG', 'x'.repeat(30)].join('')}\nWHATSAPP_APP_SECRET=${['ab', 'c'.repeat(30)].join('')}\n`);
w(path.join(P.apiKeysDir(), 'notes.txt'), 'not a key file Inbox writes');
w(MEDIA, 'jpeg-bytes');
// One key file of each kind another channel keeps, a post's file, and what a restore must not take.
const ACCOUNTS = { n_social1234: 'keys.json', n_mail12345: 'mail.json', n_vendor123: 'key' };
for (const [n, file] of Object.entries(ACCOUNTS)) w(path.join(P.accountDir(n), file), `made-up key of ${n}`);
w(path.join(P.accountDir('n_social1234'), 'keys.json.new'), 'half written');
w(path.join(P.mediaDir(), 'posts', 'pm_1'), 'post-picture');
const ACCOUNT_ENTRIES = Object.entries(ACCOUNTS).map(([n, file]) => `accounts/${n}/${file}`);
const STORE = Buffer.from('SQLite format 3\u0000 the copy Inbox made');
const fakeSeam = (data = STORE) => async () => ({ included: true, data });
const FAST = { N: 2 ** 14, r: 8, p: 1 };
const key = seal.makeKey('passphrase', 'correct horse battery', FAST);

test('both Inbox folders are key folders', () => {
  assert.ok(keyDirs().includes(P.deskKeyDir()) && keyDirs().includes(P.deskDataDir()));
});

test('the group desk: the store copy, media, the keys of numbers and accounts; never a QR link, the local key or a sign-in', async () => {
  const { files, manifest } = await C.gatherBackup({ dir, desk: fakeSeam(), gateway: null });
  const desk = files.filter((f) => f.g === 'desk').map((f) => f.p).sort();
  assert.deepEqual(desk, [...ACCOUNT_ENTRIES, 'api/n_api98765.env', 'desk.sqlite', 'media/m_1.jpg', 'media/posts/pm_1'].sort());
  assert.deepEqual(manifest.desk, { included: true });
  const all = JSON.stringify(files.map((f) => [f.g, f.p, f.file || '']));
  for (const never of ['links', 'auth.sqlite', 'local.key', 'signin.sqlite', 'notes.txt']) assert.ok(!all.includes(never), never);
  for (const f of files) assert.ok(!f.file || !f.file.startsWith(P.linksDir()), f.file);
});

test('a restore takes only the names the group writes', () => {
  assert.equal(C.allowedBackupEntry('desk', 'desk.sqlite'), true);
  assert.equal(C.allowedBackupEntry('desk', 'media/m_1.jpg'), true);
  assert.equal(C.allowedBackupEntry('desk', 'api/n_api98765.env'), true);
  for (const p of [...ACCOUNT_ENTRIES, 'media/posts/pm_1']) assert.equal(C.allowedBackupEntry('desk', p), true, p);
  for (const p of ['accounts/n_mail12345', 'accounts/n_mail12345/other', 'accounts/x/keys.json', 'accounts/n_mail12345/../../local.key', 'accounts/key']) assert.equal(C.allowedBackupEntry('desk', p), false, p);
  assert.equal(C.placeOfBackup('desk', 'accounts/n_mail12345/mail.json', { dir }).abs, path.join(P.accountDir('n_mail12345'), 'mail.json'));
  for (const p of ['links/n_abcd1234/auth.sqlite', 'local.key', 'signin.sqlite', 'api/notes.txt', 'api/../local.key', 'desk.sqlite-wal', 'media']) assert.equal(C.allowedBackupEntry('desk', p), false, p);
  assert.deepEqual(C.placeOfBackup('desk', 'desk.sqlite', { dir }), { kind: 'file', abs: P.storeFile(), text: false, sqlite: true });
  assert.equal(C.placeOfBackup('desk', 'api/n_api98765.env', { dir }).abs, API);
});

test('Inbox that gives no store: said in the backup, never in silence; no Inbox at all: nothing', async () => {
  const none = await C.gatherBackup({ dir, desk: async () => ({ none: true }), gateway: null });
  assert.equal(none.files.some((f) => f.g === 'desk'), false);
  assert.equal(none.manifest.left.some((l) => /Desk/.test(l.what)), false);
  const fail = await C.gatherBackup({ dir, desk: async () => ({ included: false, why: 'Inbox\'s store could not be copied: disk full' }), gateway: null });
  assert.equal(fail.files.some((f) => f.g === 'desk'), false, 'no media or keys without their store');
  assert.deepEqual(fail.manifest.desk, { included: false, why: 'Inbox\'s store could not be copied: disk full' });
  assert.ok(fail.manifest.left.some((l) => l.what === 'Inbox\'s chats, contacts and numbers'));
});

test('the seam: the copy Inbox made is read and deleted at once; a copy outside its folder is not taken', async () => {
  w(P.storeFile(), 'the live store');
  const copy = path.join(P.backupCopyDir(), 'copy.sqlite');
  w(copy, 'desk made this copy');
  const r = await BD.deskSeam({ key: () => 'k'.repeat(43), call: async (route) => (route === 'POST /local/backup' ? { file: copy, bytes: 19 } : null) })();
  assert.deepEqual(r, { included: true, data: Buffer.from('desk made this copy') });
  assert.equal(fs.existsSync(copy), false);
  const outside = path.join(tmp, 'elsewhere.sqlite');
  w(outside, 'not Inbox\'s');
  const made = [];
  const r2 = await BD.deskSeam({ key: () => 'k'.repeat(43), call: async () => ({ file: outside, bytes: 1 }), open: async () => ({ backup: async (to) => (made.push(to), w(to, 'sqlite made this copy')), close() {} }) })();
  assert.deepEqual(r2, { included: true, data: Buffer.from('sqlite made this copy') });
  assert.equal(fs.existsSync(outside), true, 'left alone');
  assert.ok(made[0].startsWith(P.backupCopyDir() + path.sep) && !fs.existsSync(made[0]));
  fs.rmSync(P.storeFile());
  assert.deepEqual(await BD.deskSeam()(), { none: true });
});

test('Inbox off: the copy is made here with SQLite\'s own backup of the real store', async () => {
  const s = openStore(P.storeFile());
  const n = s.addNumber({ kind: 'qr', label: 'Shop' });
  s.close();
  const r = await BD.deskSeam({ key: () => null })();
  assert.equal(r.included, true);
  const back = path.join(tmp, 'back.sqlite');
  fs.writeFileSync(back, r.data);
  const again = openStore(back);
  assert.equal(again.view(SYSTEM).all('SELECT label FROM number WHERE id IN (SELECT id FROM seen)')[0].label, 'Shop');
  again.close();
  assert.ok(n);
  assert.deepEqual(fs.readdirSync(P.backupCopyDir()), [], 'no copy is left');
  for (const x of ['', '-wal', '-shm']) fs.rmSync(`${P.storeFile()}${x}`, { force: true });
});

test('backup and restore: Inbox stopped first and started again, the store back whole, a QR link never touched', async () => {
  const out = path.join(tmp, 'out', 'one.hoprigbackup');
  await makeBackup({ outFile: out, key, dir, desk: fakeSeam(), gateway: null });
  const look = await lookBackup({ file: out, key, dir });
  const g = look.groups.find((x) => x.id === 'desk');
  assert.deepEqual({ title: g.title, count: g.count }, { title: 'Inbox', count: 7 });
  assert.ok(look.stays.some((s) => /WhatsApp links/.test(s.what)));

  // this computer now: another store with its write-ahead files, changed keys and media, its own QR link
  w(P.storeFile(), 'a newer store');
  w(`${P.storeFile()}-wal`, 'wal of the newer store');
  w(`${P.storeFile()}-shm`, 'shm');
  w(API, 'WHATSAPP_TOKEN=changed\n');
  fs.rmSync(MEDIA);
  fs.rmSync(P.accountsDir(), { recursive: true });
  w(LINK, 'this computer\'s own link');
  const steps = [];
  const deskSide = { before: async () => steps.push('stop'), after: async (o) => (steps.push(`start ${o.restored}`), { said: 'Inbox runs again' }) };
  const r = await restoreBackup({ file: out, key, dir, desk: deskSide, gateway: null });
  assert.equal(r.ok, true);
  assert.deepEqual(steps, ['stop', 'start true']);
  assert.equal(r.desk, 'Inbox runs again');
  assert.deepEqual(fs.readFileSync(P.storeFile()), STORE);
  assert.equal(fs.existsSync(`${P.storeFile()}-wal`), false, 'the replaced store\'s write-ahead file went with it');
  assert.equal(fs.existsSync(`${P.storeFile()}-shm`), false);
  assert.match(fs.readFileSync(API, 'utf8'), /^WHATSAPP_TOKEN=EAAG/);
  assert.equal(fs.readFileSync(MEDIA, 'utf8'), 'jpeg-bytes');
  assert.equal(fs.readFileSync(path.join(P.mediaDir(), 'posts', 'pm_1'), 'utf8'), 'post-picture');
  for (const [n, file] of Object.entries(ACCOUNTS)) assert.equal(fs.readFileSync(path.join(P.accountDir(n), file), 'utf8'), `made-up key of ${n}`);
  assert.equal(fs.readFileSync(LINK, 'utf8'), 'this computer\'s own link', 'a QR link is never in a backup, never replaced');
  assert.ok(fs.existsSync(P.localKeyFile()) && fs.existsSync(P.signinFile()));
  if (process.platform !== 'win32') assert.equal(fs.statSync(P.storeFile()).mode & 0o777, 0o600);
});

test('a backup without Inbox restores without touching Inbox', async () => {
  const out = path.join(tmp, 'out', 'two.hoprigbackup');
  await makeBackup({ outFile: out, key, dir, desk: null, gateway: null });
  const steps = [];
  await restoreBackup({ file: out, key, dir, desk: { before: async () => steps.push('stop'), after: async () => steps.push('start') }, gateway: null });
  assert.deepEqual(steps, []);
});

test('the restore seam: a running Inbox is paused (never turned off) and started again; one that was off only gets the relink mark', async () => {
  const calls = [];
  const addon = (up, paused = { ok: true }) => ({ look: async () => (up ? { schema: 1 } : null), stop: async () => calls.push('stop'), pause: async () => (calls.push('pause'), paused), start: async () => (calls.push('start'), { ok: true }) });
  let marked = 0;
  const on = BD.deskRestoreSeam({ addon: addon(true), mark: async () => marked++ });
  await on.before();
  const a = await on.after({ restored: true });
  assert.deepEqual(calls, ['pause', 'start'], 'the owner\'s Turn off is never pressed for him');
  assert.equal(marked, 1);
  assert.match(a.said, /link each WhatsApp number again/);
  calls.length = 0;
  const off = BD.deskRestoreSeam({ addon: addon(false), mark: async () => marked++ });
  await off.before();
  const b = await off.after({ restored: true });
  assert.deepEqual(calls, []);
  assert.equal(marked, 2);
  assert.match(b.said, /when you turn Inbox on/);
  // A Desk that did not end: the restore stops before any file is replaced.
  calls.length = 0;
  const stuck = BD.deskRestoreSeam({ addon: addon(true, { ok: false, error: 'Inbox did not end within 13 seconds' }), mark: async () => marked++ });
  await assert.rejects(stuck.before(), /did not end/);
});
