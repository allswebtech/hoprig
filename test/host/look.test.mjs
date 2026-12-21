// The look at a site (src/host/look.mjs) from the spec's own example answers: each row in plain words, one domain
// alone, a row that fails says why and the look goes on, a refused token ends it; a WHM server and one account in it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ROW_IDS, bytes, findAccount, lookAccount, lookServer } from '../../src/host/look.mjs';
import { TOKEN, startPanel } from './fakepanel.mjs';

const NOW = Date.UTC(2026, 11, 20);
const row = (r, id) => r.rows.find((x) => x.id === id);

test('every row of a cPanel account, from the spec\'s examples', async () => {
  const p = await startPanel({ trusted: true, answers: {
    disk: { megabytes_used: 412, megabyte_limit: 1000 },
    ssl: [{ servername: 'example.com', domains: ['example.com'], certificate: { domains: ['example.com', 'www.example.com'], not_after: NOW / 1000 + 86400 * 40, is_self_signed: 0, is_autossl: 1 } }],
    backups: ['2026-12-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z'],
  } });
  const link = { panel: 'cpanel', user: 'bob', host: '127.0.0.1', port: p.port };
  try {
    const r = await lookAccount(link, TOKEN, { ca: p.ca, now: NOW });
    assert.deepEqual(r.rows.map((x) => x.id), ROW_IDS);
    assert.ok(r.rows.every((x) => x.ok), JSON.stringify(r.rows.filter((x) => !x.ok)));
    assert.equal(row(r, 'domains').text, 'example.com; 1 addon (addondomain.com); 1 subdomain; 1 parked');
    assert.equal(row(r, 'disk').text, '412 MB used of 1000 MB (41%)');
    assert.equal(row(r, 'bandwidth').text, '73.1 KB this month');
    assert.equal(row(r, 'databases').text, 'MySQL: 1 (user_db); PostgreSQL: 1 (user_db)');
    assert.equal(row(r, 'email').text, '1 account');
    assert.match(row(r, 'ssl').text, /^example\.com: until 2027-01-29 \(AutoSSL\); 1 AutoSSL problem: example\.com: /);
    assert.equal(row(r, 'php').text, 'ea-php72 (blee.com)');
    assert.equal(row(r, 'cron').text, '1 job: 0 * * * * php /home/example/public_html/cron.php');
    assert.equal(row(r, 'backups').text, '2 in the home folder, newest 2026-12-01');
    assert.match(row(r, 'webapps').text, /^1: /);
  } finally {
    await p.close();
  }
});

test('one domain alone; a domain of another account is refused with its own domains named', async () => {
  const p = await startPanel({ trusted: true });
  const link = { panel: 'cpanel', user: 'bob', host: '127.0.0.1', port: p.port };
  try {
    const r = await lookAccount(link, TOKEN, { domain: 'example.com', ca: p.ca, now: NOW });
    assert.equal(row(r, 'domains').text.startsWith('example.com, of this account'), true);
    assert.equal(row(r, 'php').text, 'not told', 'the example PHP row is for another vhost');
    await assert.rejects(lookAccount(link, TOKEN, { domain: 'other.org', ca: p.ca }), (e) => e.code === 'not-here' && /example\.com, addondomain\.com/.test(e.message));
  } finally {
    await p.close();
  }
});

test('a row that fails says the panel\'s line and the look goes on; a feature that is off says so; a refused token ends it', async () => {
  const p = await startPanel({ trusted: true, fail: { postgres: ['The PostgreSQL feature is not enabled.'], cron: ['Permission denied\u001b[31m'], 'email-count': ['You do not have the feature "popaccts".'] },
    answers: { 'webapp-feature': { has_feature: 0 } } });
  const link = { panel: 'cpanel', user: 'bob', host: '127.0.0.1', port: p.port };
  try {
    const r = await lookAccount(link, TOKEN, { ca: p.ca, now: NOW });
    assert.equal(row(r, 'databases').text, 'MySQL: 1 (user_db); PostgreSQL: not on this account');
    assert.equal(row(r, 'cron').ok, false);
    assert.equal(row(r, 'cron').text, 'not read: Permission denied [31m');
    assert.match(row(r, 'email').text, /^not read: You do not have the feature/);
    assert.equal(row(r, 'webapps').text, 'not offered on this account');
    assert.ok(row(r, 'disk').ok);
    await assert.rejects(lookAccount(link, `${TOKEN}X`, { ca: p.ca }), (e) => e.code === 'token-refused');
  } finally {
    await p.close();
  }
});

test('a WHM server: its name, version and accounts; one account looked at through WHM', async () => {
  const p = await startPanel({ panel: 'whm', user: 'root', trusted: true });
  const link = { name: 'whm-x', panel: 'whm', user: 'root', host: '127.0.0.1', port: p.port };
  try {
    const s = await lookServer(link, TOKEN, { ca: p.ca });
    assert.equal(row(s, 'server').text, 'hostname.example.com, cPanel & WHM 11.88.0.9999');
    assert.equal(s.accounts[0].domain, 'example.com');
    const a = await findAccount(link, TOKEN, 'example.com', { ca: p.ca });
    const r = await lookAccount(link, TOKEN, { as: a.user, ca: p.ca, now: NOW });
    assert.equal(row(r, 'disk').ok, true);
    assert.ok(p.requests.some((q) => q.path === '/json-api/uapi_cpanel' && q.query['cpanel.user'] === a.user));
    await assert.rejects(findAccount(link, TOKEN, 'nobody', { ca: p.ca }), (e) => e.code === 'not-here' && /hoprig host look whm-x/.test(e.message));
  } finally {
    await p.close();
  }
});

test('sizes are said as a person reads them', () => {
  assert.equal(bytes(0), '0 B');
  assert.equal(bytes(1536), '1.5 KB');
  assert.equal(bytes(5 * 1024 ** 3), '5.0 GB');
  assert.equal(bytes(300 * 1024 ** 2), '300 MB');
});
