// Email on the running server: adding an account, writing a new mail, send later and taking it back, drafts, a file in
// pieces, a member's walls, the formatted view. Stand-ins for the libraries and the servers; no password comes back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mails-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { kit, clock } = await import('../server/kit.mjs');
const { createTransport } = await import('../../../src/desk/mail/transport.mjs');
const { accountFile } = await import('../../../src/desk/mail/account.mjs');
const { installMail } = await import('../../../src/desk/mail/install.mjs');
const { mailInstalled, stageMail } = await import('../../../src/desk/mail/libs.mjs');
const { fakeLibs } = await import('./fakelibs.mjs');

const PASSWORD = ['made', 'up', 'mail', 'password'].join('-');
const ACCOUNT = { label: 'Shop mail', address: 'shop@mail.example.test', password: PASSWORD, imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls' };

async function desk() {
  const libs = fakeLibs();
  const now = clock(Date.now());
  const R = await import('../../../src/desk/features/registry.mjs');
  const lists = await R.loadLists();
  // Every feature on disk, each with its own list, as the running Inbox has them.
  const k = await kit(tmp, { now, features: (await R.loadFeatures()).map((f) => ({ ...lists.find((l) => l.name === f.name), ...f })) });
  const make = k.desk.parts.makeTransport;
  k.desk.parts.makeTransport = (o) => (o.kind === 'email' ? createTransport({ ...o, store: k.store }, { load: libs.load, now }) : make(o));
  k.desk.parts.mailCheck = async () => {};
  const owner = await k.owner();
  return { k, libs, now, owner };
}

test('the libraries are asked for once, and the dashboard installs them from the exact lock with no script', async () => {
  const dir = path.join(tmp, 'libs');
  const runs = [];
  const got = await installMail({ dir, run: async (argv) => {
    runs.push(argv.join(' '));
    return { ok: true };
  } });
  assert.deepEqual([got.ok, runs.length], [false, 1], 'an npm that installed nothing is not a success');
  assert.match(runs[0], /\bci --ignore-scripts\b/);
  stageMail(dir);
  assert.equal(mailInstalled(dir), false);
});

test('an account is added, its password kept only in its key file; mail is read, shown and answered', async () => {
  const s = await desk();
  const { k, owner, libs } = s;
  try {
    const call = (method, p, body, cookie = owner) => k.call(method, p, { cookie, ...(body ? { body } : {}) });
    // No libraries here and a dashboard without that route: said, nothing added.
    assert.equal((await call('POST', '/api/mail/accounts', ACCOUNT)).json.error, 'mail-libs');
    const { stageMail: stage, MAIL_DEPS, mailLibsDir } = await import('../../../src/desk/mail/libs.mjs');
    stage();
    const lock = JSON.parse(fs.readFileSync(path.join(mailLibsDir(), 'package-lock.json'), 'utf8'));
    for (const [rel, w] of Object.entries(lock.packages)) {
      if (!rel) continue;
      fs.mkdirSync(path.join(mailLibsDir(), rel), { recursive: true });
      fs.writeFileSync(path.join(mailLibsDir(), rel, 'package.json'), JSON.stringify({ version: w.version }));
    }
    assert.deepEqual(Object.keys(MAIL_DEPS), ['imapflow', 'nodemailer']);
    assert.equal((await call('POST', '/api/mail/accounts', { ...ACCOUNT, imapSecurity: 'none' })).json.error, 'mail-insecure');
    const added = await call('POST', '/api/mail/accounts', ACCOUNT);
    assert.equal(added.status, 200, added.text);
    const number = added.json.number;
    assert.equal((await call('POST', '/api/mail/accounts', ACCOUNT)).json.error, 'mail-exists');
    assert.equal(JSON.parse(fs.readFileSync(accountFile(number), 'utf8')).password, PASSWORD);
    if (process.platform !== 'win32') assert.equal(fs.statSync(accountFile(number)).mode & 0o777, 0o600);
    for (const p of ['/api/me', '/api/mail/accounts', `/api/mail/accounts/${number}`, '/api/export']) assert.ok(!(await call('GET', p)).text.includes(PASSWORD), p);

    const t = k.desk.transports.get(number);
    await t.sync();
    libs.arrive({ html: '<b>Hello</b><img src=//evil.test/p>', files: [{ name: '../.order.pdf', data: 'PDF' }], headers: 'Authentication-Results: mx; dmarc=fail\r\n' });
    await t.sync();
    const row = (await call('GET', '/api/inbox')).json.rows[0];
    assert.deepEqual([row.channel, row.lastLine], ['email', 'What is the price?']);
    const msg = (await call('GET', `/api/chats/${row.chat}`)).json.messages[0];
    const view = (await call('GET', `/api/mail/messages/${msg.id}`)).json;
    assert.deepEqual([view.html, view.unverified, view.from.address], ['<b>Hello</b>', true, 'ravi@buyer.example.test']);
    const file = await call('GET', `/api/mail/messages/${msg.id}/files/${view.files[0].part}`);
    assert.deepEqual([file.status, file.text, file.headers['content-type']], [200, 'PDF', 'application/octet-stream']);
    assert.doesNotMatch(file.headers['content-disposition'], /\.\.\/|filename="\./);

    // A member sees nothing of the account until it is shared; then no settings of it.
    const ravi = await k.member('p_ravi', owner);
    assert.deepEqual((await call('GET', '/api/mail/accounts', null, ravi.cookie)).json.accounts, []);
    assert.equal((await call('GET', `/api/mail/messages/${msg.id}`, null, ravi.cookie)).status, 404);
    assert.equal((await call('GET', `/api/mail/accounts/${number}`, null, ravi.cookie)).status, 403);

    assert.equal((await call('POST', `/api/mail/chats/${row.chat}/block`, { blocked: true })).status, 200);
    assert.deepEqual((await call('GET', `/api/mail/accounts/${number}`)).json.blocked, ['ravi@buyer.example.test']);
  } finally {
    await k.close();
  }
});

test('a new mail: a draft, a file in pieces, send later taken back, then sent once', async () => {
  const s = await desk();
  const { k, owner, libs, now } = s;
  try {
    const call = (method, p, body) => k.call(method, p, { cookie: owner, ...(body ? { body } : {}) });
    const added = await call('POST', '/api/mail/accounts', { ...ACCOUNT, address: 'two@mail.example.test' });
    assert.equal(added.status, 200, added.text);
    const number = added.json.number;
    await k.desk.transports.get(number).sync();
    assert.equal((await call('POST', '/api/mail/send', { key: 'a', number, to: 'nobody', body: 'x' })).json.error, 'mail-address');
    assert.equal((await call('POST', '/api/mail/send', { key: 'a', number, to: 'a@b.test', from: 'other@b.test', body: 'x' })).json.error, 'mail-address');
    const draft = (await call('POST', '/api/mail/drafts', { number, to: 'new@buyer.example.test', subject: 'Offer', body: 'Draft' })).json.id;
    assert.equal((await call('GET', '/api/mail/drafts')).json.drafts[0].subject, 'Offer');
    const one = await call('POST', '/api/mail/attach', { name: 'a.txt', type: 'text/plain', data: Buffer.from('ab').toString('base64') });
    const file = one.json.file;
    await call('POST', '/api/mail/attach', { file, name: 'a.txt', type: 'text/plain', data: Buffer.from('cd').toString('base64') });
    const mail = { number, to: 'new@buyer.example.test, second@buyer.example.test', bcc: 'hidden@buyer.example.test', subject: 'Offer', body: 'Here', file };
    const later = (await call('POST', '/api/mail/send', { ...mail, key: 'one', draft, sendAt: now() + 3_600_000 })).json;
    await k.settle();
    assert.equal(libs.sent.length, 0);
    const waiting = (await call('GET', '/api/mail/drafts')).json;
    assert.deepEqual([waiting.drafts.length, waiting.waiting[0].to], [0, 'new@buyer.example.test']);
    const back = await call('POST', `/api/mail/waiting/${later.outbox}/cancel`, {});
    assert.equal(back.status, 200, back.text);
    const [taken] = (await call('GET', '/api/mail/drafts')).json.drafts;
    assert.equal(taken.bcc, 'hidden@buyer.example.test');
    assert.deepEqual(taken.file, { id: file, name: 'a.txt' }, 'Undo keeps the file with its draft');
    k.desk.cleanUploads();
    assert.equal((await call('POST', '/api/mail/drafts', { number, id: taken.id, to: taken.to, bcc: taken.bcc, subject: 'Offer', body: 'Here', file: taken.file.id })).status, 200);
    assert.equal((await call('POST', `/api/mail/waiting/${later.outbox}/cancel`, {})).status, 404);

    const sent = await call('POST', '/api/mail/send', { ...mail, key: 'two' });
    assert.equal(sent.status, 200, sent.text);
    assert.deepEqual((await call('POST', '/api/mail/send', { ...mail, key: 'two' })).json, sent.json);
    await k.settle();
    assert.equal(libs.sent.length, 1);
    assert.deepEqual(libs.sent[0].envelope.to, ['new@buyer.example.test', 'second@buyer.example.test', 'hidden@buyer.example.test']);
    assert.deepEqual([libs.sent[0].mail.attachments, libs.sent[0].mail.bcc], [['a.txt'], undefined]);
    const chat = (await call('GET', `/api/chats/${sent.json.chat}`)).json;
    assert.equal(chat.messages.at(-1).subject, 'Offer');
  } finally {
    await k.close();
  }
});
