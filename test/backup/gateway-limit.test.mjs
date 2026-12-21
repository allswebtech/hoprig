// The gateway's part of a backup through its seam, with a stand-in gateway that follows the gateway's own settings
// backup (TRouteAI 1.3.0: POST /api/settings/backup/export and /import, operator only, secrets sealed under a
// passphrase of 12 characters or more): the export taken while it runs with a passphrase made for this backup, the
// import handed that passphrase back, a gateway without the route or not running listed as not included, never a
// stop. And the size limit of a backup: what does not fit is said, oldest first, never left out in silence.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EXPORT_PATH, IMPORT_PATH, PASSPHRASE_MIN, WHY, WHY_IMPORT, gatewayImportSeam, gatewaySeam } from '../../src/backup/gateway.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-bkgw-')));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const folder = path.join(root, 'gw');
fs.mkdirSync(folder, { recursive: true });
const TOKEN = 'c'.repeat(64);
fs.writeFileSync(path.join(folder, 'cli-token'), TOKEN, { mode: 0o600 });
fs.chmodSync(path.join(folder, 'cli-token'), 0o600);

// ---- the stand-in: the request and answer shapes of the gateway's routes and of its own check ----
// Values in the shape of credentials, written as joined parts.
const API_KEY = 'sk-' + 'backupcheck' + 'A1B2C3D4E5F6';
const ACCESS = 'fake-access-' + 'token-' + 'Q1W2E3R4';
const FORMAT = 'trouteai-settings-backup';
const AAD = `${FORMAT}/1/secrets`;
const SEAL = { N: 2 ** 14, r: 8, p: 1 };
const sealJson = (value, pass) => {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const k = crypto.scryptSync(pass, salt, 32, SEAL);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  c.setAAD(Buffer.from(AAD));
  const data = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
  return { alg: 'aes-256-gcm', kdf: 'scrypt', n: SEAL.N, r: 8, p: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
};
const openJson = (env, pass) => {
  const k = crypto.scryptSync(pass, Buffer.from(env.salt, 'base64'), 32, { N: env.n, r: env.r, p: env.p });
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(env.iv, 'base64'));
  d.setAAD(Buffer.from(AAD));
  d.setAuthTag(Buffer.from(env.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(env.data, 'base64')), d.final()]).toString('utf8'));
};
const strict = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k));
const invalid = (field, message) => ({ error: { message: 'Invalid request', details: [{ field, message }] } });

/** A gateway: `version` '1.3.0' has the routes, '1.2.2' answers 404 for them. Its accounts live in `db`. */
function standIn({ version = '1.3.0' } = {}) {
  const db = { settings: { stickyRoundRobinLimit: 7 }, providers: [{ id: 'p1', provider: 'openai', apiKey: API_KEY }, { id: 'p2', provider: 'kiro', accessToken: ACCESS }], combos: [{ id: 'c1', name: 'backup-combo' }] };
  const seen = [];
  const s = http.createServer((req, res) => {
    const parts = [];
    req.on('data', (b) => parts.push(b));
    req.on('end', () => {
      const text = Buffer.concat(parts).toString('utf8');
      seen.push({ method: req.method, url: req.url, token: req.headers['x-trouteai-cli-token'], type: req.headers['content-type'], body: text });
      const json = (status, value, headers = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(value, null, 2));
      };
      const routes = version === '1.3.0' ? [EXPORT_PATH, IMPORT_PATH] : [];
      if (!routes.includes(req.url)) return json(404, { error: { message: 'Not found' } });
      if (req.method !== 'POST') return (res.writeHead(405), res.end());
      if (req.headers['x-trouteai-cli-token'] !== TOKEN) return json(401, { error: { message: 'Authentication required' } });
      let body;
      try {
        body = text.trim() ? JSON.parse(text) : req.url === EXPORT_PATH ? {} : undefined;
      } catch {
        return json(400, { error: { message: 'Invalid JSON body' } });
      }
      if (req.url === EXPORT_PATH) {
        if (!strict(body, ['includeSecrets', 'passphrase'])) return json(400, invalid('', 'Unrecognized key'));
        if (body.passphrase !== undefined && (typeof body.passphrase !== 'string' || body.passphrase.length < 12)) return json(400, invalid('passphrase', 'Passphrase must be at least 12 characters'));
        if (body.includeSecrets && typeof body.passphrase !== 'string') return json(400, invalid('passphrase', 'A passphrase is needed to seal the secrets'));
        const file = {
          format: FORMAT, version: 1, exportedAt: new Date().toISOString(), appVersion: version,
          summary: { providers: db.providers.length, providerNodes: 0, combos: db.combos.length, apiKeys: 0, teams: 0, secrets: body.includeSecrets === true },
          settings: db.settings, secretSettings: [], providerNodes: [],
          providers: db.providers.map(({ apiKey, accessToken, ...m }) => ({ ...m, hasApiKey: !!apiKey, hasAccessToken: !!accessToken })),
          combos: db.combos, teams: [], apiKeys: [],
          ...(body.includeSecrets ? { secrets: sealJson({ settings: {}, providerConnections: db.providers, apiKeys: [] }, body.passphrase) } : {}),
        };
        return json(200, file, { 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="trouteai-settings-backup-x.json"' });
      }
      if (!strict(body, ['backup', 'passphrase']) || !body.backup || body.backup.format !== FORMAT || body.backup.version !== 1) return json(400, invalid('backup', 'Invalid input'));
      let secrets = null;
      let state = body.backup.secrets ? 'skipped' : 'none';
      if (body.backup.secrets && body.passphrase) {
        try {
          secrets = openJson(body.backup.secrets, body.passphrase);
        } catch {
          return json(400, { error: { message: 'The passphrase is wrong or the file was modified.', type: 'invalid_request' }, requestId: crypto.randomUUID() });
        }
        state = 'restored';
      }
      db.settings = { ...body.backup.settings };
      db.combos = body.backup.combos;
      if (secrets) db.providers = secrets.providerConnections;
      return json(200, { success: true, settings: Object.keys(db.settings).length, ignoredSettings: [], providerNodes: 0, combos: db.combos.length, teams: 0, providers: secrets ? secrets.providerConnections.length : 0, apiKeys: 0, secrets: state });
    });
  });
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve({ port: s.address().port, seen, db, close: () => new Promise((r) => s.close(r)) })));
}
const addonOn = (port, calls) => () => ({ gateway: { port: () => port }, stop: async () => calls.push('stop'), start: async () => calls.push('start') });
const seam = (g, calls, o = {}) => gatewaySeam({ addon: addonOn(g.port, calls), folder: () => folder, ...o });
const importSeam = (g, calls, o = {}) => gatewayImportSeam({ addon: addonOn(g.port, calls), folder: () => folder, ...o });

test('a running gateway: its settings are asked with POST and its command token, the secrets sealed under a passphrase made for this backup', async () => {
  const g = await standIn();
  const calls = [];
  const r = await seam(g, calls)();
  const r2 = await seam(g, calls)();
  await g.close();
  assert.equal(r.included, true);
  assert.equal(g.seen.length, 2);
  const ask = g.seen[0];
  assert.deepEqual([ask.method, ask.url, ask.token, ask.type], ['POST', EXPORT_PATH, TOKEN, 'application/json']);
  const body = JSON.parse(ask.body);
  assert.deepEqual(Object.keys(body).sort(), ['includeSecrets', 'passphrase']);
  assert.equal(body.includeSecrets, true);
  assert.equal(body.passphrase, r.passphrase, 'the passphrase the seam gives back is the one the gateway sealed with');
  assert.ok(r.passphrase.length >= PASSPHRASE_MIN && r.passphrase.length >= 12);
  assert.notEqual(r.passphrase, r2.passphrase, 'a new passphrase for every backup');
  const file = JSON.parse(r.data.toString('utf8'));
  assert.equal(file.format, FORMAT);
  assert.ok(file.secrets && file.summary.secrets === true, 'the accounts and keys are in it, sealed');
  for (const v of [API_KEY, ACCESS, r.passphrase]) assert.ok(!r.data.toString('utf8').includes(v), 'no credential and no passphrase in clear');
  assert.deepEqual(calls, [], 'never stopped, never started');
});

test('a gateway older than 1.3.0, one that is not running, none at all, one that refuses: said, never an error, never a stop', async () => {
  const old = await standIn({ version: '1.2.2' });
  const calls = [];
  assert.deepEqual(await seam(old, calls)(), { included: false, why: WHY.noExport });
  await old.close();
  assert.deepEqual(await seam(old, calls)(), { included: false, why: WHY.notRunning });
  assert.deepEqual(await gatewaySeam({ addon: addonOn(old.port, calls), folder: () => path.join(root, 'none') })(), { none: true });
  // a 405 (the path is there, not for POST) is the same as no route
  const g405 = http.createServer((req, res) => (res.writeHead(405), res.end()));
  await new Promise((r) => g405.listen(0, '127.0.0.1', r));
  assert.deepEqual(await gatewaySeam({ addon: addonOn(g405.address().port, calls), folder: () => folder })(), { included: false, why: WHY.noExport });
  await new Promise((r) => g405.close(r));
  // a passphrase the gateway refuses: its own words come back
  const g = await standIn();
  const short = await seam(g, calls, { passphrase: () => 'short' })();
  await g.close();
  assert.equal(short.included, false);
  assert.match(short.why, /^the gateway answered 400 when it was asked for its settings: Invalid request$/);
  assert.deepEqual(calls, []);
});

test('the import: the file and its passphrase go back to the running gateway, which takes its accounts with their credentials', async () => {
  const g = await standIn();
  const calls = [];
  const made = await seam(g, calls)();
  g.db.providers = [];
  g.db.settings = {};
  const r = await importSeam(g, calls)(made.data, made.passphrase);
  assert.deepEqual(r, { imported: true, secrets: 'restored', providers: 2, apiKeys: 0 });
  const ask = g.seen.at(-1);
  assert.deepEqual([ask.method, ask.url, ask.token, ask.type], ['POST', IMPORT_PATH, TOKEN, 'application/json']);
  const body = JSON.parse(ask.body);
  assert.deepEqual(Object.keys(body).sort(), ['backup', 'passphrase']);
  assert.deepEqual(body.backup, JSON.parse(made.data.toString('utf8')));
  assert.equal(g.db.providers.find((p) => p.id === 'p1').apiKey, API_KEY);
  assert.equal(g.db.settings.stickyRoundRobinLimit, 7);
  // a wrong passphrase: the gateway's own words, nothing written
  g.db.providers = [];
  const wrong = await importSeam(g, calls)(made.data, 'not the passphrase at all');
  assert.deepEqual(wrong, { imported: false, why: 'the gateway answered 400 to the import: The passphrase is wrong or the file was modified.' });
  assert.deepEqual(g.db.providers, []);
  // no passphrase: settings back, the accounts wait
  const none = await importSeam(g, calls)(made.data, null);
  assert.equal(none.secrets, 'skipped');
  assert.ok(!('passphrase' in JSON.parse(g.seen.at(-1).body)));
  await g.close();
  assert.deepEqual(await importSeam(g, calls)(made.data, made.passphrase), { imported: false, why: WHY_IMPORT.notRunning });
  const old = await standIn({ version: '1.2.2' });
  assert.deepEqual(await importSeam(old, calls)(made.data, made.passphrase), { imported: false, why: WHY_IMPORT.noImport });
  await old.close();
  assert.deepEqual(await gatewayImportSeam({ addon: () => null, folder: () => folder })(made.data, made.passphrase), { imported: false, why: WHY_IMPORT.none });
  assert.deepEqual(await importSeam(old, calls)(Buffer.from('not json'), made.passphrase), { imported: false, why: WHY_IMPORT.notJson });
  assert.deepEqual(calls, [], 'never stopped, never started');
});

test('a backup and its restore with a running gateway: the gateway takes everything back, the passphrase is written nowhere', async () => {
  const { gitWorld } = await import('../workspace/gitfix.mjs');
  const w = gitWorld('bk-gw');
  const c = w.computer('alpha');
  c.use();
  const g = await standIn();
  try {
    const seal = await import('../../src/backup/seal.mjs');
    const { makeBackup } = await import('../../src/backup/make.mjs');
    const { restoreBackup, gatewayExportDir } = await import('../../src/backup/restore.mjs');
    const { restoredLines } = await import('../../src/backup/cli.mjs');
    const key = seal.makeKey('passphrase', 'correct horse battery', { N: 2 ** 14, r: 8, p: 1 });
    const out = path.join(root, 'bk-gw.hoprigbackup');
    const calls = [];
    let pass = null;
    let data = null;
    const made = await makeBackup({ outFile: out, key, dir: c.ws, projects: c.projects, home: c.home, gateway: async () => {
      const r = await seam(g, calls)();
      pass = r.passphrase;
      data = r.data;
      return r;
    } });
    assert.deepEqual(made.manifest.gateway, { included: true });
    assert.ok(!fs.readFileSync(out, 'latin1').includes(pass), 'sealed');
    g.db.providers = [];
    const r = await restoreBackup({ file: out, secret: 'correct horse battery', dir: c.ws, home: c.home, gateway: importSeam(g, calls) });
    assert.deepEqual(r.gateway, { imported: true, secrets: 'restored' });
    assert.equal(r.gatewayExport, null);
    assert.ok(!fs.existsSync(gatewayExportDir()), 'no file waits: the gateway has it');
    assert.equal(JSON.parse(g.seen.at(-1).body).passphrase, pass);
    assert.equal(g.db.providers.length, 2);
    assert.ok(restoredLines(r).includes('The gateway took its settings back, with its accounts and keys.'));
    assert.ok(!restoredLines(r).join('\n').includes('wait in'));
    // a gateway older than 1.3.0 at the restore: the file waits, and the steps say how it goes in
    const old = await standIn({ version: '1.2.2' });
    const r2 = await restoreBackup({ file: out, secret: 'correct horse battery', dir: c.ws, home: c.home, gateway: importSeam(old, calls) });
    await old.close();
    assert.deepEqual(r2.gateway, { imported: false, why: WHY_IMPORT.noImport });
    assert.equal(path.dirname(r2.gatewayExport), gatewayExportDir());
    assert.equal(fs.readFileSync(r2.gatewayExport, 'utf8'), data.toString('utf8'), 'the gateway\'s file as it answered');
    const step = restoredLines(r2).find((l) => l.includes(r2.gatewayExport));
    assert.ok(step.includes(WHY_IMPORT.noImport) && /restore this backup again/.test(step), step);
    // the passphrase: nowhere in the home, the state or the settings, only inside the sealed file
    const holding = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.isFile() && fs.readFileSync(f, 'latin1').includes(pass)) holding.push(f);
      }
    };
    for (const d of new Set([c.home, c.env.HOPRIG_STATE_DIR, c.env.HOPRIG_CONFIG_DIR].filter((x) => x && fs.existsSync(x)))) walk(d);
    assert.deepEqual(holding, []);
    assert.deepEqual(calls, []);
  } finally {
    await g.close();
    w.cleanup();
  }
});

test('in the backup: a gateway that is not included is listed with its reason, and the backup is made', async () => {
  const { gitWorld } = await import('../workspace/gitfix.mjs');
  const w = gitWorld('bk-limit');
  const c = w.computer('alpha');
  c.use();
  try {
    const { gatherBackup } = await import('../../src/backup/content.mjs');
    const r = await gatherBackup({ dir: c.ws, projects: c.projects, home: c.home, gateway: async () => ({ included: false, why: WHY.noExport }) });
    assert.deepEqual(r.manifest.gateway, { included: false, why: WHY.noExport });
    assert.ok(r.manifest.left.some((l) => l.what === 'The gateway\'s accounts and settings' && l.why === WHY.noExport));
    assert.ok(!r.files.some((f) => f.g === 'gateway'));
  } finally {
    w.cleanup();
  }
});

test('over the limit: the oldest conversations go first, then the oldest chat turns, each said with its count and size', async () => {
  const { gitWorld } = await import('../workspace/gitfix.mjs');
  const w = gitWorld('bk-limit2');
  const c = w.computer('alpha');
  c.use();
  try {
    const now = Date.UTC(2026, 11, 20);
    const conv = path.join(c.claude, 'projects', 'p');
    fs.mkdirSync(conv, { recursive: true });
    for (let i = 0; i < 5; i++) {
      const f = path.join(conv, `c${i}.jsonl`);
      fs.writeFileSync(f, 'x'.repeat(1000));
      const t = new Date(now - (5 - i) * 3600_000);
      fs.utimesSync(f, t, t);
    }
    const turns = path.join(c.env.HOPRIG_STATE_DIR, 'chat-turns');
    fs.mkdirSync(turns, { recursive: true });
    fs.writeFileSync(path.join(turns, 't1.json'), 'y'.repeat(1000));
    const { gatherBackup } = await import('../../src/backup/content.mjs');
    const base = (await gatherBackup({ dir: c.ws, projects: c.projects, home: c.home, now, conversations: 'none' })).manifest.size;
    // room for the rest, two conversations and the turns
    const r = await gatherBackup({ dir: c.ws, projects: c.projects, home: c.home, now, conversations: 'all', limit: base + 2500 });
    const kept = r.files.filter((f) => f.p.startsWith('claude/projects/')).map((f) => f.p);
    assert.deepEqual(kept, ['claude/projects/p/c3.jsonl', 'claude/projects/p/c4.jsonl'], 'the newest stay');
    const row = r.manifest.left.find((l) => l.what === 'Claude Code conversations, the oldest');
    assert.equal(row.count, 3);
    assert.equal(row.size, 3000);
    assert.ok(r.manifest.size <= base + 2500);
    // less room still: the conversations all go, then the chat turns
    const r2 = await gatherBackup({ dir: c.ws, projects: c.projects, home: c.home, now, conversations: 'all', limit: base - 1000 + 10 });
    assert.ok(r2.manifest.left.some((l) => l.what === 'Chat turns, the oldest' && l.count === 1));
    // nothing more to leave out: refused in words, not cut
    await assert.rejects(gatherBackup({ dir: c.ws, projects: c.projects, home: c.home, now, conversations: 'all', limit: 10 }), (e) => e.code === 'too-big' && /more than a backup holds/.test(e.message));
  } finally {
    w.cleanup();
  }
});
