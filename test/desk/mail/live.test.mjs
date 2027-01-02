// The real mail libraries against a fake IMAP and SMTP server on this computer. They are not part of Hoprig's own
// install, so this runs where they were installed into their lock's folder (`npm ci --ignore-scripts` in
// src/desk/mail/deps), and is skipped elsewhere.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-maill-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const deps = fileURLToPath(new URL('../../../src/desk/mail/deps', import.meta.url));
const skip = fs.existsSync(path.join(deps, 'node_modules')) ? false : 'the mail libraries are not installed here';

test('read and send over the real protocols', { skip }, async () => {
  const { importMail } = await import('../../../src/desk/mail/libs.mjs');
  const { createTransport } = await import('../../../src/desk/mail/transport.mjs');
  const { writeAccount } = await import('../../../src/desk/mail/account.mjs');
  const { openStore, SYSTEM } = await import('../../../src/desk/store.mjs');
  const { fakeMail, USER, PASS } = await import('./fakeservers.mjs');
  const load = (name) => importMail(name, deps);
  const server = await fakeMail();
  const store = openStore(':memory:');
  try {
    const number = store.addNumber({ kind: 'email', label: 'Shop mail' });
    const cfg = { address: USER, user: USER, password: PASS, saveSent: true, imap: { host: '127.0.0.1', port: server.imap, security: 'none' }, smtp: { host: '127.0.0.1', port: server.smtp, security: 'none' } };
    writeAccount(number, cfg);
    const t = createTransport({ number, kind: 'email', store }, { load });
    const events = [];
    await t.start(async (ev) => {
      events.push(ev.type);
      store.ingest(ev);
    });
    server.boxes.INBOX.push({ uid: 1, from: 'ravi@buyer.example.test', to: USER, subject: 'Old', id: 'one@buyer.example.test', date: Date.now() - 1000, text: 'Hello' });
    await t.sync();
    server.boxes.INBOX.push({ uid: 2, from: 'ravi@buyer.example.test', to: USER, subject: 'Price', id: 'two@buyer.example.test', date: Date.now(), text: 'What price?', html: '<p>What price?</p><script>x</script>', file: 'PDFDATA' });
    await t.sync();
    assert.deepEqual(events, ['linked', 'history', 'message'], server.log.join('\n'));
    const m = store.view(SYSTEM).get("SELECT message.* FROM message JOIN chat ON chat.id = message.chat_id WHERE message.external_id = 'two@buyer.example.test' AND chat.number_id IN (SELECT id FROM seen)");
    assert.deepEqual([m.body, m.html, m.subject], ['What price?', '<p>What price?</p>', 'Price']);
    const extra = JSON.parse(m.extra);
    assert.equal((await t.part(extra, extra.attachments[0].part, { maxBytes: 1000 })).bytes.toString(), 'PDFDATA');
    await t.send({ thread: 'ravi@buyer.example.test', kind: 'direct' }, { key: 'k', body: '100' });
    assert.deepEqual(server.sent[0].to, ['ravi@buyer.example.test']);
    assert.match(server.sent[0].raw, /Subject: Re: Price/);
    assert.match(server.sent[0].raw, /In-Reply-To: <two@buyer\.example\.test>/);
    assert.equal(server.appended.length, 1);
    server.password = 'changed';
    await t.sync();
    assert.equal(t.status().state, 'ended');
    await t.stop();
  } finally {
    store.close();
    await server.close();
  }
});
