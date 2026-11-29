// Previews on the owner's own domain (src/addons/previewdomain.mjs and the preview steps of fixedlink.mjs): the pure
// parts (zone, name, config file), and the whole flow against a stand-in cloudflared: the one-time turn-on adds one
// wildcard rule and restarts the tunnel once; a project's name adds one DNS record and restarts nothing; a taken name
// becomes -2; a tunnel made with a token is told in words. No real Cloudflare account, tunnel or DNS record is touched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const STANDIN = { skip: process.platform === 'win32' && 'the stand-in is started through its #! line' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-previewdomain-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.HOPRIG_HOSTNAME = 'Dev-Office.home.example';

const mark = (name) => path.join(tmp, name);
const LOG = mark('calls.jsonl');
const ID = '00000000-0000-4000-8000-00000000c0de';
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
// Prints what cloudflared 2026.10.1 prints. A name listed in the file "taken-hosts" answers like a record that exists.
fs.writeFileSync(path.join(bin, 'cloudflared'), `#!${process.execPath}
const fs = require('fs');
const path = require('path');
const a = process.argv.slice(2);
const val = (f) => (a.includes(f) ? a[a.indexOf(f) + 1] : null);
const has = (f) => fs.existsSync(${JSON.stringify(tmp)} + '/' + f);
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ a }) + '\\n');
if (a[0] === '--version') { console.log('cloudflared version 2026.10.1'); process.exit(0); }
const cmd = ['login', 'create', 'route', 'delete', 'run'].find((c) => a.includes(c));
const err = (t) => { process.stderr.write('2026-11-28T10:00:00Z ERR ' + t + '\\n'); process.exit(1); };
if (cmd === 'login') {
  const cert = path.join(process.env.HOME, '.cloudflared', 'cert.pem');
  fs.mkdirSync(path.dirname(cert), { recursive: true, mode: 0o700 });
  process.stdout.write('Please open the following URL:\\n\\nhttps://dash.cloudflare.com/argotunnel?aud=\\n');
  setInterval(() => { if (!has('approve')) return; fs.writeFileSync(cert, 'stand-in'); process.exit(0); }, 100);
} else if (cmd === 'create') {
  fs.writeFileSync(val('--cred-file'), JSON.stringify({ AccountTag: 'acc', TunnelSecret: 'c2VjcmV0', TunnelID: '${ID}' }));
  process.stdout.write('\\nCreated tunnel ' + a[a.length - 1] + ' with id ${ID}\\n');
} else if (cmd === 'route') {
  const host = a[a.length - 1];
  const taken = has('taken-hosts') ? fs.readFileSync(${JSON.stringify(mark('taken-hosts'))}, 'utf8').split('\\n') : [];
  if (taken.includes(host)) err('Failed to add route: code: 1003, reason: An A, AAAA, or CNAME record with that host already exists.');
  process.stderr.write('2026-11-28T10:00:01Z INF Added CNAME ' + host + ' which will route to this tunnel tunnelID=${ID}\\n');
} else if (cmd === 'delete') {
} else if (cmd === 'run') {
  fs.copyFileSync(val('--config'), ${JSON.stringify(mark('last-config.yml'))});
  process.stderr.write('2026-11-28T10:00:02Z INF Starting tunnel tunnelID=${ID}\\n');
  setTimeout(() => process.stderr.write('2026-11-28T10:00:03Z INF Registered tunnel connection connIndex=0 connection=0000aaaa event=0 ip=198.51.100.7 location=example01 protocol=quic\\n'), 150);
  setInterval(() => {}, 1000);
  process.on('SIGTERM', () => process.exit(0));
}
`, { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const D = await import('../../src/addons/previewdomain.mjs');
const F = await import('../../src/addons/fixedlink.mjs');
const S = await import('../../src/addons/linkswitch.mjs');
const { publicLink } = await import('../../src/addons/linkaddon.mjs');
const { saveConfig } = await import('../../src/config.mjs');
const { hashTag } = await import('../../src/server/strength.mjs');
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const runs = () => calls().filter((c) => c.a.includes('run')).length;
const routes = () => calls().filter((c) => c.a.includes('route')).map((c) => c.a.at(-1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  for (let t = 0; t < ms; t += 50) {
    if (fn()) return true;
    await sleep(50);
  }
  return false;
}
const act = async (name, body = {}, opts = {}) => {
  const lines = [];
  const r = await publicLink.actions[name](body, { onLine: (l) => lines.push(l), ...opts });
  return { ...r, lines };
};
const lastConfig = () => fs.readFileSync(mark('last-config.yml'), 'utf8');

test.after(async () => {
  F.resetForTests();
  await S.resetForTests();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the zone is the dashboard name without its first label; a name with two labels is its own zone', () => {
  assert.equal(D.zoneOf('pc.example.com'), 'example.com');
  assert.equal(D.zoneOf('Deck.Home.Example.COM'), 'home.example.com');
  assert.equal(D.zoneOf('example.com'), 'example.com');
  assert.equal(D.zoneOf('example.co.uk'), 'example.co.uk');
  assert.equal(D.zoneOf('pc.example.co.uk'), 'example.co.uk');
});

test('the name: project-computer-preview, one label, lower case, at most 63, -2 and -3 when taken', () => {
  assert.equal(D.previewLabel({ project: 'Shop', computer: 'DESK' }), 'shop-desk-preview');
  assert.equal(D.previewLabel({ project: 'My Shop_App!', computer: 'dev office' }), 'my-shop-app-dev-office-preview');
  assert.deepEqual(D.previewLabels({ project: 'shop', computer: 'desk' }), ['shop-desk-preview', 'shop-desk-preview-2', 'shop-desk-preview-3']);
  assert.equal(D.previewLabel({ project: '***', computer: '' }), 'project-pc-preview', 'nothing usable: a plain word');
  for (const n of [1, 2, 3]) {
    const l = D.previewLabel({ project: 'a'.repeat(100), computer: 'b'.repeat(100) }, n);
    assert.ok(l.length <= 63, l);
    assert.match(l, /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/);
    assert.ok(l.endsWith(n > 1 ? `-preview-${n}` : '-preview'), l);
  }
  assert.equal(new Set(D.previewLabels({ project: 'x'.repeat(100), computer: 'pc' })).size, 3);
});

test('the config file: the wildcard rule comes after every exact name and before the 404; none when previews are off', () => {
  const base = { tunnelId: ID, creds: '/s/tunnel.json', hostname: 'office.example.com', port: 7433, extra: [{ hostname: 'files.example.com', port: 9000 }] };
  const y = F.configYaml({ ...base, wildcard: { zone: 'example.com', port: 7435 } });
  const rules = [...y.matchAll(/hostname: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(rules, ['office.example.com', 'files.example.com', '*.example.com']);
  assert.ok(y.endsWith('  - hostname: "*.example.com"\n    service: "http://127.0.0.1:7435"\n  - service: "http_status:404"\n'), y);
  assert.ok(!F.configYaml(base).includes('*.'), 'off: no wildcard');
});

test('the wildcard rule follows the proxy port setting, preview.port, the one the proxy listens on', () => {
  saveConfig({ server: { port: 7433 }, preview: { port: 7611, proxyPort: 7622 } });
  assert.equal(D.previewPort(), 7611);
  saveConfig({ preview: {} });
  assert.equal(D.previewPort(), 7435);
});

async function setUpNamed() {
  saveConfig({ server: { port: 7433 } });
  assert.equal((await act('fixed-sign-in')).ok, true);
  fs.writeFileSync(mark('approve'), '');
  assert.ok(await until(() => F.fixedStatus().state === 'signed-in'));
  saveConfig({ server: { passwordHash: 'scrypt$x', passwordCheck: { tag: hashTag('scrypt$x'), strong: true } } });
  const made = await act('fixed-create', { hostname: 'pc.example.com' });
  assert.equal(made.ok, true, made.error);
  assert.ok(await until(() => S.status().state === 'on'), 'connected');
}

test('on your domain: one wildcard rule and one restart, then a name per project with no restart; taken becomes -2; off', STANDIN, async () => {
  await setUpNamed();
  assert.equal(F.fixedStatus().previews.on, false);
  assert.equal(F.previewsWanted(), false);
  assert.match((await act('fixed-preview-name', { project: 'shop', computer: 'desk' })).error, /Turn on previews/, 'a name before the turn-on is refused');
  assert.deepEqual(routes(), ['pc.example.com'], 'nothing made before the turn-on');

  // The one-time turn-on: one rule, one restart, said in words.
  const before = runs();
  const on = await act('fixed-previews-on');
  assert.equal(on.ok, true, on.error);
  assert.equal(F.previewsWanted(), true, 'the dashboard is told to hold the proxy port');
  assert.ok(on.lines.some((l) => /reconnects in a few seconds/.test(l)), on.lines.join('\n'));
  assert.ok(await until(() => runs() === before + 1 && S.status().state === 'on' && /\*\.example\.com/.test(lastConfig())), 'the tunnel started once more');
  assert.ok(lastConfig().endsWith('  - hostname: "*.example.com"\n    service: "http://127.0.0.1:7435"\n  - service: "http_status:404"\n'), lastConfig());
  assert.equal((await act('fixed-previews-on')).ok, true, 'a second press is harmless');
  await sleep(300);
  assert.equal(runs(), before + 1, 'a second press restarts nothing');

  // A project: one exact name, one DNS record, no restart.
  const pid = S.readRecord().pid;
  const cfg = lastConfig();
  const one = await act('fixed-preview-name', { project: 'Shop', computer: 'DESK' });
  assert.equal(one.ok, true, one.error);
  assert.deepEqual([one.hostname, one.url], ['shop-desk-preview.example.com', 'https://shop-desk-preview.example.com']);
  assert.equal(routes().at(-1), 'shop-desk-preview.example.com');
  assert.ok(!routes().some((h) => h.startsWith('*')), 'never a wildcard DNS record');
  assert.equal(calls().filter((c) => c.a.includes('route')).at(-1).a.includes('dns'), true);
  const again = await act('fixed-preview-name', { project: 'Shop', computer: 'DESK' });
  assert.deepEqual([again.hostname, routes().length], ['shop-desk-preview.example.com', 2], 'the same project keeps its name: no second record');

  // A taken name becomes -2, then -3; the words say so.
  fs.writeFileSync(mark('taken-hosts'), 'blog-desk-preview.example.com\nblog-desk-preview-2.example.com\n');
  const blog = await act('fixed-preview-name', { project: 'blog', computer: 'desk' });
  assert.equal(blog.hostname, 'blog-desk-preview-3.example.com');
  assert.ok(blog.lines.some((l) => /blog-desk-preview\.example\.com is already used on your domain: Hoprig will use blog-desk-preview-3\.example\.com/.test(l)), blog.lines.join('\n'));
  fs.writeFileSync(mark('taken-hosts'), ['x', 1, 2, 3].map((n) => `many-desk-preview${n > 1 ? `-${n}` : ''}.example.com`).join('\n'));
  assert.match((await act('fixed-preview-name', { project: 'many', computer: 'desk' })).error, /all used/);
  fs.rmSync(mark('taken-hosts'));
  assert.match((await act('fixed-preview-name', { project: '', computer: 'desk' })).error, /project/);
  await sleep(400);
  assert.deepEqual([runs(), S.readRecord().pid, lastConfig()], [before + 1, pid, cfg], 'adding names: the same cloudflared, the same file');

  // The page's state lists them; an exact service cannot take a preview name.
  const st = F.fixedStatus().previews;
  assert.deepEqual([st.on, st.zone, st.wildcard, st.port, st.names.map((n) => n.hostname)], [true, 'example.com', '*.example.com', 7435, ['shop-desk-preview.example.com', 'blog-desk-preview-3.example.com']]);
  const svc = http.createServer((q, r) => r.writeHead(302, { Location: '/login' }).end());
  await new Promise((r) => svc.listen(0, '127.0.0.1', r));
  try {
    assert.match((await act('fixed-add-service', { port: svc.address().port, hostname: 'shop-desk-preview.example.com' })).error, /in use already/);
  } finally {
    svc.close();
  }

  // Off: the rule goes (one restart), the names are listed for Cloudflare, the kept names are forgotten.
  const off = await act('fixed-previews-off');
  assert.equal(off.ok, true, off.error);
  assert.match(off.lines.join(' '), /shop-desk-preview\.example\.com, blog-desk-preview-3\.example\.com.*Delete/);
  assert.ok(await until(() => runs() === before + 2 && S.status().state === 'on' && !lastConfig().includes('*.')), 'one more start, with no wildcard');
  assert.deepEqual([F.fixedStatus().previews.on, F.fixedStatus().previews.names], [false, []]);
  assert.equal((await act('fixed-previews-off')).ok, true, 'off twice is harmless');
  await act('fixed-off');
});

test('a tunnel made with a token: the card says what to add in Cloudflare; Check asks the proxy; a name needs no record', STANDIN, async () => {
  await act('fixed-forget');
  await S.resetForTests();
  const token = Buffer.from(JSON.stringify({ a: 'acc', t: ID, s: 'c2VjcmV0' })).toString('base64');
  assert.equal((await act('fixed-token', { token, hostname: 'pc.example.com' })).ok, true);
  const before = routes().length;
  const words = F.fixedStatus().previews;
  assert.equal(words.tokenMode, true);
  assert.equal(words.words, 'Your address was made in the Cloudflare dashboard. There, add one public hostname: *.example.com → http://127.0.0.1:7435. Then press Check.');
  const on = await act('fixed-previews-on');
  assert.deepEqual([on.ok, on.code, on.error], [false, 'token-mode', words.words]);
  assert.match((await act('fixed-preview-name', { project: 'shop', computer: 'desk' })).error, /Turn on previews/);

  // Check: the proxy answers on a made-up name under the zone (its header), or it does not.
  const asked = [];
  const stub = (answer) => async (url, o) => { asked.push([url, o.redirect]); return answer(url); };
  const no = await act('fixed-previews-check', {}, { fetchImpl: stub(() => new Response('', { status: 404, headers: { server: 'cloudflare' } })) });
  assert.equal(no.ok, false);
  assert.match(no.error, /did not answer/);
  assert.equal(F.fixedStatus().previews.on, false);
  const down = await act('fixed-previews-check', {}, { fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND'); } });
  assert.match(down.error, /did not answer/);
  const yes = await act('fixed-previews-check', {}, { fetchImpl: stub(() => new Response('', { status: 404, headers: { 'x-hoprig-preview': '1' } })) });
  assert.equal(yes.ok, true, yes.error);
  assert.match(asked.at(-1)[0], /^https:\/\/hoprig-check\.example\.com\/__hoprig\/ping$/);
  assert.equal(asked.at(-1)[1], 'manual');
  assert.equal(F.fixedStatus().previews.on, true);

  const name = await act('fixed-preview-name', { project: 'shop', computer: 'desk' });
  assert.deepEqual([name.ok, name.hostname], [true, 'shop-desk-preview.example.com']);
  assert.equal(routes().length, before, 'the Cloudflare dashboard\'s wildcard makes the record: Hoprig runs nothing');
  const off = await act('fixed-previews-off');
  assert.match(off.lines.join(' '), /Cloudflare dashboard/);
  assert.equal(F.fixedStatus().previews.on, false);
  await act('fixed-forget');
});

test('before the Custom address is set up: previews need it first, in words', async () => {
  await S.resetForTests();
  assert.match((await act('fixed-previews-on')).error, /Custom address first/);
  assert.match((await act('fixed-preview-name', { project: 'a', computer: 'b' })).error, /Turn on previews|Custom address first/);
  assert.deepEqual([F.fixedStatus().previews.on, F.fixedStatus().previews.names], [false, []]);
});
