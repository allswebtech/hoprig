// `hoprig store` as a person uses it: the doctor's next steps on a bare folder and on a ready app, the keys given once,
// an upload, a promote and a submit only on a typed yes (refused with no terminal and in a coding tool's shell), the
// status and the review. Play is the mock of its discovery document, Apple the fake asc: nothing real is sent.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { playMock } from './playmock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { main, parse } = await import('../../src/store/cli.mjs');
const { playClient } = await import('../../src/store/play.mjs');
const { ascEnv } = await import('../../src/store/asc.mjs');
const { readState } = await import('../../src/store/state.mjs');
const { resolveApp, appsIn } = await import('../../src/store/apps.mjs');

const PKG = 'com.example.shop';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-storecli-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const write = (root, rel, text) => {
  const f = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  return f;
};
function app(root) {
  write(root, 'pubspec.yaml', 'name: shop\nversion: 2.0.1+7\n');
  write(root, 'store/store.json', JSON.stringify({ android: { package: PKG }, ios: { appId: '1234567890', groups: [] } }));
  write(root, 'store/android/en-US/title.txt', 'Shop');
  write(root, 'store/android/en-US/changelogs/default.txt', 'Faster start.');
  write(root, 'store/ios/en-US/description.txt', 'A shop.');
  write(root, 'build/app/outputs/bundle/release/app-release.aab', `versionCode=7;${'x'.repeat(1000)}`);
  write(root, 'build/ios/ipa/shop.ipa', 'ipa');
  return root;
}
const run = async (args, deps) => {
  const lines = [];
  const errs = [];
  const code = await main(args, { out: (l) => lines.push(l), err: (l) => errs.push(l), ask: null, ...deps });
  return { code, out: lines.join('\n'), err: errs.join('\n') };
};
function fakeAsc() {
  const rec = path.join(fs.mkdtempSync(path.join(tmp, 'asc-')), 'release.json');
  const j = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'asc-7.21.2', 'release.json'), 'utf8'));
  // This app's version and build: the recording's answers say 2.0.1, build 7.
  fs.writeFileSync(rec, JSON.stringify(j).replaceAll('1.4.0', '2.0.1').replaceAll('"buildNumber":"45"', '"buildNumber":"7"'));
  return { cmd: [process.execPath, path.join(HERE, 'fakeasc.mjs'), rec], env: ascEnv({ keyId: 'ABCDE12345', issuerId: '0a1b2c3d-0000-4000-8000-000000000001', file: path.join(tmp, 'k.p8') }, { configPath: path.join(tmp, 'none.json') }) };
}

test('the words of a command: options with values, flags, and anything else refused with the usage', () => {
  assert.deepEqual(parse(['shop', '--share', '10', '--json']), { pos: ['shop'], opts: { share: '10', json: true } });
  assert.throws(() => parse(['--yes']), /--yes is not an option of hoprig store\nusage: hoprig store doctor/);
  assert.throws(() => parse(['--share']), /--share needs a value/);
});

test('the doctor on a bare folder says each next step, the first upload in the Play Console and the 12 testers among them', async () => {
  const bare = path.join(tmp, 'bare');
  fs.mkdirSync(bare);
  const r = await run(['doctor'], { cwd: bare, projectsDir: path.join(tmp, 'none'), tools: path.join(tmp, 'tools') });
  assert.equal(r.code, 1);
  assert.match(r.out, /^Google Play: not ready yet\n {2}NO {2}the Android package in store\/store\.json\n {6}next: Write the app ids into store\/store\.json/);
  assert.match(r.out, /NO {2}a Play key given to Hoprig\n {6}next: Give Hoprig a Play key once: hoprig store key play <file>/);
  assert.match(r.out, /note: A new personal Play account needs a closed test with 12 testers for 14 days before production/);
  assert.match(r.out, /App Store: not ready yet/);
  assert.match(r.out, /next: Create the app in App Store Connect once \(Apps, the \+ button, New App; Apple has no API for it\)/);
  assert.match(r.out, /next: Build the \.ipa on a Mac \(flutter build ipa\): your own, or GitHub's Mac runner\. Hoprig never asks for an Apple ID/);
  assert.match(r.out, /note: The App Privacy answers are given on the website once/);
  const j = JSON.parse((await run(['doctor', '--json'], { cwd: bare, projectsDir: path.join(tmp, 'none') })).out);
  assert.deepEqual(j.ready, { play: false, apple: false });
});

test('online, the doctor makes one dry edit: an app with no first upload is told to make it in the Play Console, with the link', async (t) => {
  const mock = await playMock({ apps: { [PKG]: { uploaded: false } } });
  t.after(() => mock.close());
  const root = app(path.join(tmp, 'first'));
  const play = playClient({ token: async () => mock.token, base: mock.url });
  const r = await run(['doctor', root, '--online'], { play });
  assert.match(r.out, /NO {2}Play takes the key for this app\n {6}next: The first upload must be made in the Play Console once: create the app there and upload this bundle by hand to a testing track\. After that every upload is Hoprig's\. If it was made: Play refused the key for this app/);
  assert.match(r.out, /https:\/\/play\.google\.com\/console\n/);
  mock.app(PKG).uploaded = true;
  const r2 = await run(['doctor', root, '--online'], { play });
  assert.match(r2.out, /ok {2}Play takes the key for this app/);
  assert.equal(mock.edits.size, 1);
  assert.equal([...mock.edits.values()][0].gone, true, 'the dry edit was dropped again');
});

test('an upload, a promote and a submit run only on a typed yes; with no terminal, or in a coding tool\'s shell, nothing is sent', async (t) => {
  const mock = await playMock({ apps: { [PKG]: { uploaded: true } } });
  t.after(() => mock.close());
  const root = app(path.join(tmp, 'shop'));
  const play = playClient({ token: async () => mock.token, base: mock.url });
  const asc = fakeAsc();
  const none = await run(['upload', root, '--play'], { play, asc, ask: null });
  assert.equal(none.code, 1);
  assert.match(none.err, /this sends your app to a store, so it is yours alone: run it in your own terminal, or tap the card Tia shows you\. nothing was sent/);
  const inTool = await run(['upload', root, '--play'], { play, asc, ask: async () => { throw new Error('a coding tool'); } });
  assert.match(inTool.err, /yours alone/);
  const no = await run(['upload', root, '--play'], { play, asc, ask: async () => 'no' });
  assert.match(no.err, /nothing was sent/);
  assert.equal(mock.calls.length, 0, 'nothing reached Play');
  const asked = [];
  const ask = async (q) => (asked.push(q), 'yes');
  const up = await run(['upload', root], { play, asc, ask });
  assert.equal(up.code, 0, up.err);
  assert.equal(asked[0], 'Upload shop 2.0.1 to Google Play and App Store (Play: the internal testing track) (App Store: TestFlight).\nType yes to send it: ');
  assert.match(up.out, /Uploaded shop 2\.0\.1 to Google Play and App Store/);
  assert.deepEqual(mock.app(PKG).tracks.internal[0].releaseNotes, [{ language: 'en-US', text: 'Faster start.' }]);
  // The same build again: nothing is sent, and the line says so instead of Uploaded.
  const sent = mock.calls.length;
  const twice = await run(['upload', root], { play, asc, ask });
  assert.equal(twice.code, 0, twice.err);
  assert.equal(twice.out.trim(), 'Google Play already has shop 2.0.1 as build 7; nothing was sent.\nApp Store already has shop 2.0.1 as build 7; nothing was sent.');
  assert.equal(mock.calls.length, sent);
  asked.pop();
  const pr = await run(['promote', root, '--share', '20'], { play, asc, ask });
  assert.equal(pr.code, 0, pr.err);
  assert.equal(asked[1], 'Put shop 2.0.1 on Google Play for 20 % of its users (production).\nType yes to send it: ');
  assert.equal(mock.app(PKG).tracks.production[0].userFraction, 0.2);
  assert.match((await run(['promote', root, '--share', '0'], { play, asc, ask })).err, /the share of users is a whole number from 1 to 100/);
  const sub = await run(['submit', root], { play, asc, ask });
  assert.equal(sub.code, 0, sub.err);
  assert.equal(asked.at(-1), 'Send shop 2.0.1 to App Review.\nType yes to send it: ');
  const s = readState(root, '2.0.1');
  assert.equal(s.apple.steps['submit.send'].state, 'done');
  const st = await run(['status', root], {});
  assert.match(st.out, /^shop 2\.0\.1\n {2}Google Play: upload\.edit done, upload\.bundle done, upload\.track done, upload\.commit done, promote\.20\.edit done/);
  assert.match(st.out, / {2}App Store: upload\.build done, submit\.stage done, submit\.create done, submit\.item done, submit\.send done\n {4}review: sent, waiting for the store to say/);
  const rv = await run(['review', root], { play, asc });
  assert.match(rv.out, /^Google Play: shop 2\.0\.1 in review\n {2}https:\/\/play\.google\.com\/console\/developers\/app\/policy-status\?package=com\.example\.shop\nApp Store: shop 2\.0\.1 in review/);
  assert.equal(readState(root, '2.0.1').apple.review.state, 'in-review');
});

test('the app is found by folder, by project or by app name in the workspace; two apps are named, not guessed', () => {
  const ws = path.join(tmp, 'ws');
  app(path.join(ws, 'phone', 'code', 'phone-app'));
  app(path.join(ws, 'two', 'code', 'a'));
  app(path.join(ws, 'two', 'code', 'b'));
  assert.deepEqual(appsIn(ws).map((a) => `${a.project}/${a.name}`), ['phone/phone-app', 'two/a', 'two/b']);
  assert.equal(resolveApp('phone', { projectsDir: ws }).name, 'phone-app');
  assert.equal(resolveApp('b', { projectsDir: ws }).root, path.join(ws, 'two', 'code', 'b'));
  assert.throws(() => resolveApp('two', { projectsDir: ws }), /two has 2 apps \(a, b\): name one/);
  assert.equal(resolveApp(undefined, { cwd: path.join(ws, 'phone', 'code', 'phone-app', 'lib') }).name, 'phone-app');
  assert.equal(resolveApp(undefined, { cwd: path.join(ws, 'phone') }).name, 'phone-app');
  assert.throws(() => resolveApp('nothing', { projectsDir: ws }), /no app for the stores is named nothing/);
});

test('the keys are given once by command, and said by kind only', async () => {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const f = write(tmp, 'keys/sa.json', JSON.stringify({ type: 'service_account', client_email: 'r@p.iam.gserviceaccount.com', private_key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  const r = await run(['key', 'play', f], {});
  assert.equal(r.code, 0);
  assert.equal(r.out, 'The Play key of the service account r@p.iam.gserviceaccount.com is kept in Hoprig\'s key folder.');
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const p8 = write(tmp, 'keys/AuthKey_ABCDE12345.p8', ec);
  const a = await run(['key', 'apple', p8, '--issuer', '0a1b2c3d-0000-4000-8000-000000000001'], {});
  assert.equal(a.out, 'The App Store Connect key ABCDE12345 is kept in Hoprig\'s key folder. You may delete the file you gave.');
  assert.ok(!a.out.includes('PRIVATE KEY') && !r.out.includes('PRIVATE KEY'));
  assert.equal((await run(['key', 'apple', p8], {})).code, 2);
});
