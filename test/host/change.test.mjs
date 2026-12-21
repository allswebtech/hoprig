// The changes on a hosting panel (src/host/change.mjs) against a made-up panel: every field checked again, a read-only
// token and a link of the other panel refused before anything is sent, every value in a POST body, a password made by
// Hoprig kept in the key folder and never in an answer or the journal, the deploy's backup first and its way back, a
// removal only of what Hoprig made. Nothing real is touched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-change-')));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { ACT_NAMES, CHANGES, cardWords, checkFields, inputSchema, newPassword, runChange } = await import('../../src/host/change.mjs');
const { getLink, hostKeyDir, readSecret, saveLink } = await import('../../src/host/links.mjs');
const { journalDir, listJournal } = await import('../../src/host/journal.mjs');
const { loadActs, rowAnswer } = await import('../../src/assistant/acts.mjs');
const { TOKEN, startPanel } = await import('./fakepanel.mjs');

const link = (p, over = {}) => ({ name: 'shop', panel: 'cpanel', host: '127.0.0.1', port: p.port, user: 'bob', pin: null, token: { name: 'mine', kind: 'full', expires: null, made: 'pasted' }, linked: 'x', ...over });
const changes = (p) => p.requests.filter((r) => r.method === 'POST');
const fast = (p) => ({ ca: p.ca, pollMs: 5, waitMs: 2000 });

test('every act has its row in the acts file: a card route on the tia page, its input the same as the code checks', () => {
  const rows = loadActs().rows.filter((r) => r.id.startsWith('host.') && r.source.startsWith('POST '));
  assert.deepEqual(rows.map((r) => r.id.slice(5)).sort(), [...ACT_NAMES].sort());
  for (const r of rows) {
    const act = r.id.slice(5);
    assert.equal(r.source, `POST /api/host/<id>/${act}`);
    assert.equal(rowAnswer(r), 'card', `${act}: he confirms every change`);
    assert.equal(r.tool, undefined, `${act}: no tool of hers runs it, only his card`);
    assert.deepEqual(r.input, inputSchema(act), act);
    assert.ok(r.facts.seen && r.facts.other && !r.facts.reads, act);
  }
  for (const id of ['host.list', 'host.journal']) assert.equal(rowAnswer(loadActs().rows.find((r) => r.id === id)), 'read', id);
});

test('the fields are checked again: an unknown one, a folder out of the home, a password in a clone address each fail', () => {
  assert.deepEqual(checkFields('subdomain', { target: 'shop', name: 'blog', domain: 'example.com', dir: 'public_html/blog' }), { name: 'blog', domain: 'example.com', dir: 'public_html/blog' });
  assert.throws(() => checkFields('subdomain', { name: 'blog' }), /needs domain/);
  assert.throws(() => checkFields('subdomain', { name: 'blog', domain: 'example.com', other: 1 }), /takes no field other/);
  for (const dir of ['../etc', '/etc', 'public_html/../../x', 'a b', '.']) assert.throws(() => checkFields('docroot', { domain: 'a.example.com', dir }), /folder inside/, dir);
  assert.throws(() => checkFields('git-repo', { repo: 'site', dir: 'site', url: 'https://me:pw@git.example.com/r.git' }), /never a password/);
  assert.throws(() => checkFields('git-repo', { repo: 'site', dir: 'site', url: 'https://tok@git.example.com/r.git' }), /never a password/);
  assert.deepEqual(checkFields('git-repo', { repo: 'site', dir: 'site', url: 'git@git.example.com:me/site.git' }).url, 'git@git.example.com:me/site.git');
  assert.throws(() => checkFields('cron-add', { minute: '0', hour: '*', day: '*', month: '*', weekday: '*', command: 'a\nb' }), /one line/);
  assert.throws(() => checkFields('cron-add', { minute: '0; rm', hour: '*', day: '*', month: '*', weekday: '*', command: 'x' }), /cron time/);
  assert.throws(() => checkFields('php', { domain: 'example.com', version: '8.3' }), /PHP version/);
  assert.throws(() => checkFields('deploy', { dir: 'site', backup: 'no' }), /true or false/);
  assert.throws(() => checkFields('database', { database: 'Bob-Shop', user: 'bob_shop' }), /database name/);
  // A password field is no field of any act: Hoprig makes the password itself.
  for (const act of ACT_NAMES) assert.ok(!Object.keys(inputSchema(act).properties).some((k) => /pass|token|secret|key/i.test(k)), act);
  assert.match(newPassword(), /^[A-Za-z0-9]{32}$/);
});

test('the card says the panel, the account, what changes, and a danger in its own words only where it cannot be taken back', () => {
  const l = { name: 'shop', panel: 'cpanel', host: 'example.com', port: 2083, user: 'bob' };
  const w = cardWords('subdomain', { target: 'shop', name: 'blog', domain: 'example.com' }, l);
  assert.equal(w.question, 'Change cPanel account bob at example.com?');
  assert.deepEqual(w.changes, ['Make the subdomain blog.example.com.']);
  assert.equal(w.danger, null);
  const danger = ACT_NAMES.filter((act) => CHANGES[act].danger && CHANGES[act].danger({ user: 'u', line: '1', account: 'a', dir: 'd' }));
  assert.deepEqual(danger.sort(), ['cron-remove', 'db-reset', 'test-account-remove']);
  assert.match(cardWords('deploy', { dir: 'site', backup: false }, l).danger, /No backup is made first/);
  assert.equal(cardWords('deploy', { dir: 'site' }, l).danger, null);
  assert.match(cardWords('deploy', { dir: 'site' }, l).changes[0], /First a full backup/);
  assert.equal(cardWords('test-account-remove', { account: 'hoptest1' }, { ...l, panel: 'whm', user: 'root' }).question, 'Change WHM as root at example.com?');
  // A link on another computer: the card names the link.
  assert.equal(cardWords('autossl', { target: 'shop' }, null).question, 'Change the panel linked as shop?');
});

test('a read-only token, a link of the other panel and a missing link are refused before anything is sent or written', async () => {
  const p = await startPanel({ trusted: true });
  try {
    saveLink(link(p, { token: { kind: 'read-only' } }), TOKEN);
    assert.throws(() => runChange('shop', 'autossl', {}, fast(p)), (e) => e.code === 'read-only' && /can look, never change/.test(e.message));
    saveLink(link(p), TOKEN);
    assert.throws(() => runChange('shop', 'test-account', { account: 'hoptest1', domain: 'test.example.com' }, fast(p)), (e) => e.code === 'panel');
    assert.throws(() => runChange('nope', 'autossl', {}, fast(p)), (e) => e.code === 'no-link');
    assert.equal(p.requests.length, 0);
    assert.equal(listJournal().length, 0);
  } finally {
    await p.close();
  }
});

test('a subdomain: one POST with its values in the body, a journal entry with its way back', async () => {
  const p = await startPanel({ trusted: true });
  try {
    saveLink(link(p), TOKEN);
    const run = runChange('shop', 'subdomain', { target: 'shop', name: 'blog', domain: 'example.com', dir: 'public_html/blog' }, fast(p));
    assert.equal(run.entry.outcome, 'running');
    const e = await run.done;
    assert.equal(e.outcome, 'done');
    assert.match(e.back, /Remove it in cPanel/);
    const [q] = changes(p);
    assert.equal(q.inAddress, '/execute/SubDomain/addsubdomain');
    assert.deepEqual(q.form, { domain: 'blog', rootdomain: 'example.com', dir: 'public_html/blog' });
    assert.equal(q.auth, `cpanel bob:${TOKEN}`);
    assert.equal(listJournal({ link: 'shop' })[0].id, e.id);
    assert.ok(!JSON.stringify(listJournal()).includes(TOKEN), 'no token in the journal');
  } finally {
    await p.close();
  }
});

test('a database: the password Hoprig makes goes once in a POST body, is kept in the key folder, and is in no answer', async () => {
  const p = await startPanel({ trusted: true });
  try {
    saveLink(link(p), TOKEN);
    const e = await runChange('shop', 'database', { database: 'bob_shop', user: 'bob_shop' }, fast(p)).done;
    assert.equal(e.outcome, 'done', e.said);
    const pw = readSecret('shop', 'db-bob_shop');
    assert.match(pw, /^[A-Za-z0-9]{32}$/);
    const sent = changes(p).map((r) => r.inAddress);
    assert.deepEqual(sent, ['/execute/Mysql/create_database', '/execute/Mysql/create_user', '/execute/Mysql/set_privileges_on_database']);
    assert.equal(changes(p)[1].form.password, pw);
    assert.ok(p.requests.every((r) => !r.inAddress.includes(pw)), 'never in an address');
    const files = fs.readdirSync(journalDir()).map((n) => fs.readFileSync(path.join(journalDir(), n), 'utf8')).join('\n');
    assert.ok(!files.includes(pw) && !JSON.stringify(e).includes(pw), 'never in the journal or the answer');
    assert.ok(fs.existsSync(path.join(hostKeyDir(), 'shop.db-bob_shop.env')));
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(hostKeyDir(), 'shop.db-bob_shop.env')).mode & 0o777, 0o600);
    // The done line names the file, so the owner can read the password in his own terminal; the value is not in it.
    assert.ok(e.said.includes(`Hoprig keeps its password in ${path.join(hostKeyDir(), 'shop.db-bob_shop.env')} and never shows it`), e.said);
    // A new password for that user: only for a user the account has, kept again.
    const fail = await runChange('shop', 'db-reset', { user: 'bob_none' }, fast(p)).done;
    assert.equal(fail.outcome, 'failed');
    assert.match(fail.said, /no database user bob_none/);
  } finally {
    await p.close();
  }
});

test('a new password for a database user: the done line names the file it is kept in, never the password', async () => {
  const p = await startPanel({ trusted: true, answers: { 'db-users': [{ user: 'bob_shop' }] } });
  try {
    saveLink(link(p), TOKEN);
    const e = await runChange('shop', 'db-reset', { user: 'bob_shop' }, fast(p)).done;
    assert.equal(e.outcome, 'done', e.said);
    assert.ok(e.said.includes(`Hoprig keeps its password in ${path.join(hostKeyDir(), 'shop.db-bob_shop.env')} and never shows it`), e.said);
    assert.ok(!e.said.includes(readSecret('shop', 'db-bob_shop')));
  } finally {
    await p.close();
  }
});

test('a deploy: the backup first, waited for, then the pull and the deploy; the journal says how to go back', async () => {
  const backups = ['2026-12-19T00:00:00.000Z'];
  const p = await startPanel({ trusted: true, answers: {
    backups: () => [...backups],
    backup: () => (setTimeout(() => backups.push('backup-12.20.2026_10-00-00_bob.tar.gz'), 20), { pid: '42' }),
    'git-update': { deployable: 1, last_update: { identifier: 'bbbbbbbbbbbbbbbb' }, last_deployment: { repository_state: { identifier: 'aaaaaaaaaaaaaaaa' } } },
  } });
  try {
    saveLink(link(p), TOKEN);
    const run = runChange('shop', 'deploy', { dir: 'repos/site', branch: 'main' }, fast(p));
    const e = await run.done;
    assert.equal(e.outcome, 'done', e.said);
    assert.deepEqual(e.parts.map((x) => [x.part, x.state]), [['backup', 'done'], ['deploy', 'done']]);
    assert.deepEqual(changes(p).map((r) => r.inAddress), ['/execute/Backup/fullbackup_to_homedir', '/execute/VersionControl/update', '/execute/VersionControlDeployment/create']);
    assert.equal(changes(p)[1].form.repository_root, '/home/user/repos/site');
    assert.equal(changes(p)[1].form.branch, 'main');
    assert.match(e.back, /Restore the backup backup-12\.20\.2026_10-00-00_bob\.tar\.gz/);
    assert.match(e.back, /deploy aaaaaaaaaaaa again/);
  } finally {
    await p.close();
  }
});

test('a deploy whose backup does not come, or whose repository cannot be deployed, deploys nothing and says so', async () => {
  const p = await startPanel({ trusted: true, answers: { backups: () => [], backup: { pid: '1' } } });
  try {
    saveLink(link(p), TOKEN);
    const late = await runChange('shop', 'deploy', { dir: 'site' }, { ca: p.ca, pollMs: 5, waitMs: 40 }).done;
    assert.equal(late.outcome, 'failed');
    assert.match(late.said, /did not show up/);
    assert.ok(!changes(p).some((r) => /VersionControl/.test(r.inAddress)), 'nothing was pulled or deployed');
  } finally {
    await p.close();
  }
  const backups = [];
  const q = await startPanel({ trusted: true, answers: { backups: () => [...backups], backup: () => (backups.push('b1'), { pid: '1' }), 'git-update': { deployable: 0 } } });
  try {
    saveLink(link(q), TOKEN);
    const no = await runChange('shop', 'deploy', { dir: 'site' }, fast(q)).done;
    assert.equal(no.outcome, 'failed');
    assert.match(no.said, /cpanel\.yml/);
    assert.match(no.back, /Nothing was deployed; the backup b1 was made/);
    assert.ok(!changes(q).some((r) => r.inAddress === '/execute/VersionControlDeployment/create'));
  } finally {
    await q.close();
  }
});

test('a cron job: removed only when the crontab has its line, and the journal keeps the line to add it again', async () => {
  const p = await startPanel({ trusted: true });
  try {
    saveLink(link(p), TOKEN);
    const none = await runChange('shop', 'cron-remove', { line: '9' }, fast(p)).done;
    assert.equal(none.outcome, 'failed');
    assert.equal(changes(p).length, 0);
    const e = await runChange('shop', 'cron-remove', { line: '1' }, fast(p)).done;
    assert.equal(e.outcome, 'done', e.said);
    assert.equal(changes(p)[0].form.cpanel_jsonapi_func, 'remove_line');
    assert.equal(e.back, 'Add it again: 0 * * * * php /home/example/public_html/cron.php');
  } finally {
    await p.close();
  }
});

test('WHM: a test account is made and removed again; an account Hoprig did not make is never removed', async () => {
  const p = await startPanel({ panel: 'whm', user: 'root', trusted: true });
  try {
    saveLink(link(p, { name: 'whm-box', panel: 'whm', user: 'root' }), TOKEN);
    const other = await runChange('whm-box', 'test-account-remove', { account: 'customer' }, fast(p)).done;
    assert.equal(other.outcome, 'failed');
    assert.match(other.said, /Hoprig removes only those/);
    assert.equal(changes(p).length, 0, 'nothing was sent');
    const made = await runChange('whm-box', 'test-account', { account: 'hoptest1', domain: 'test.example.com' }, fast(p)).done;
    assert.equal(made.outcome, 'done', made.said);
    assert.equal(changes(p)[0].inAddress, '/json-api/createacct');
    assert.equal(changes(p)[0].form.password, readSecret('whm-box', 'account-hoptest1'));
    assert.deepEqual(getLink('whm-box').made, ['hoptest1']);
    const gone = await runChange('whm-box', 'test-account-remove', { account: 'hoptest1' }, fast(p)).done;
    assert.equal(gone.outcome, 'done', gone.said);
    assert.equal(changes(p)[1].inAddress, '/json-api/removeacct');
    assert.deepEqual(getLink('whm-box').made, []);
  } finally {
    await p.close();
  }
});

test('a refused change is an entry that failed, with the panel\'s own line and the next step', async () => {
  const p = await startPanel({ trusted: true, fail: { 'add-addon': ['The domain "example.org" already exists.'] } });
  try {
    saveLink(link(p), TOKEN);
    const e = await runChange('shop', 'addon', { domain: 'example.org' }, fast(p)).done;
    assert.equal(e.outcome, 'failed');
    assert.equal(e.said, 'cPanel refused add-addon: The domain "example.org" already exists.');
    assert.match(e.back, /Look at the panel/);
  } finally {
    await p.close();
  }
});
