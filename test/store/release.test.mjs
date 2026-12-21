// A release through both stores, step by step, with nothing real: Play through the mock of its discovery document
// (playmock.mjs), Apple through a fake asc that replays what asc 7.21.2 prints (fakeasc.mjs). The listing comes from
// files with fastlane's names; the state file makes a cut run go on from the step it reached; the journal says each step.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { playMock } from './playmock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { playClient } = await import('../../src/store/play.mjs');
const { playListing, appleListing, readIds, ascMetadata, flutterVersion } = await import('../../src/store/listing.mjs');
const { readState, readJournal, listStates } = await import('../../src/store/state.mjs');
const R = await import('../../src/store/release.mjs');
const A = await import('../../src/store/asc.mjs');
const K = await import('../../src/store/keys.mjs');
const { reviewRow } = await import('../../src/store/words.mjs');

const PKG = 'com.example.shop';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-store-'));
// A config folder of its own: the run's one is shared with the files of hoprig ios, which keep a key in store/apple.
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const write = (root, rel, text) => {
  const f = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  return f;
};

/** A Flutter project with store files: the supply layout under fastlane/ (a project that used fastlane), deliver's under store/ios. */
function project(name, { fastlane = true } = {}) {
  const root = path.join(tmp, name);
  write(root, 'pubspec.yaml', 'name: shop\nversion: 1.4.0+45\n');
  write(root, 'store/store.json', JSON.stringify({ android: { package: PKG }, ios: { appId: '1234567890', bundleId: PKG, groups: ['Testers'] } }));
  const a = fastlane ? 'fastlane/metadata/android' : 'store/android';
  write(root, `${a}/en-US/title.txt`, 'Shop\n');
  write(root, `${a}/en-US/short_description.txt`, 'Buy things near you');
  write(root, `${a}/en-US/full_description.txt`, 'A shop for the street you live in.');
  write(root, `${a}/en-US/changelogs/default.txt`, 'Faster start.');
  write(root, `${a}/de-DE/title.txt`, 'Laden');
  write(root, `${a}/de-DE/changelogs/45.txt`, 'Schneller Start.');
  write(root, `${a}/en-US/images/icon.png`, 'icon bytes');
  write(root, `${a}/en-US/images/phoneScreenshots/1.png`, 'shot one');
  write(root, `${a}/en-US/images/phoneScreenshots/2.png`, 'shot two');
  write(root, 'store/ios/en-US/name.txt', 'Shop');
  write(root, 'store/ios/en-US/description.txt', 'A shop for the street you live in.');
  write(root, 'store/ios/en-US/release_notes.txt', 'Faster start.');
  write(root, 'store/ios/en-US/keywords.txt', 'shop,street');
  const aab = write(root, 'build/app/outputs/bundle/release/app-release.aab', `versionCode=45;${'x'.repeat(5000)}`);
  const ipa = write(root, 'build/ios/ipa/shop.ipa', 'ipa bytes');
  return { root, aab, ipa };
}
const ctxOf = (root) => ({ root, project: path.basename(root), ids: readIds(root), state: readState(root, '1.4.0') });

test('the listing is read from fastlane names: supply under fastlane/ or store/android, deliver under store/ios', () => {
  const { root } = project('read');
  const ids = readIds(root);
  assert.deepEqual(ids.android, { package: PKG });
  assert.deepEqual(ids.ios, { appId: '1234567890', bundleId: PKG, groups: ['Testers'] });
  assert.deepEqual(flutterVersion(root), { name: '1.4.0', code: 45 });
  const p = playListing(root, 45);
  assert.deepEqual(Object.keys(p.locales), ['de-DE', 'en-US']);
  assert.equal(p.locales['en-US'].text.title, 'Shop');
  assert.equal(p.locales['en-US'].notes, 'Faster start.', 'the default notes');
  assert.equal(p.locales['de-DE'].notes, 'Schneller Start.', 'the notes of that version code win');
  assert.deepEqual(Object.keys(p.locales['en-US'].images).sort(), ['icon', 'phoneScreenshots']);
  assert.equal(p.locales['en-US'].images.phoneScreenshots.length, 2);
  const a = appleListing(root);
  assert.deepEqual(a.locales['en-US'], { info: { name: 'Shop' }, version: { description: 'A shop for the street you live in.', keywords: 'shop,street', whatsNew: 'Faster start.' } });
  const out = ascMetadata(a, '1.4.0', path.join(tmp, 'meta'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'versions', '1.4.0', 'en-US.json'), 'utf8')).whatsNew, 'Faster start.');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'app-info', 'en-US.json'), 'utf8')), { name: 'Shop' });
  // The store's limits are held before anything is sent.
  write(root, 'fastlane/metadata/android/en-US/title.txt', 'A title that is far longer than thirty characters');
  assert.match(playListing(root).problems.join(), /title.txt is 49 characters, more than the 30 the store takes/);
  assert.deepEqual(readIds(project('plain', { fastlane: false }).root).problems, []);
  assert.equal(Object.keys(playListing(path.join(tmp, 'plain')).locales).length, 2, 'store/android is read the same way');
});

test('the listing\'s pictures are never read through a link: a linked picture or picture folder is refused by name', () => {
  const { root } = project('links');
  const imgs = path.join(root, 'fastlane', 'metadata', 'android', 'en-US', 'images');
  const elsewhere = path.join(tmp, 'elsewhere');
  write(elsewhere, '1.png', 'a file of the computer');
  fs.rmSync(path.join(imgs, 'phoneScreenshots'), { recursive: true });
  try {
    fs.symlinkSync(elsewhere, path.join(imgs, 'phoneScreenshots'), 'junction');
  } catch {
    return; // a Windows without the right to make a link: the rest is held on the other systems
  }
  let p = playListing(root);
  assert.ok(p.problems.includes('fastlane/metadata/android/en-US/images/phoneScreenshots is a link: Hoprig sends no picture through a link'), p.problems.join('; '));
  assert.equal(p.locales['en-US'].images.phoneScreenshots, undefined, 'nothing of the linked folder is taken');
  assert.deepEqual(p.locales['en-US'].images.icon, [path.join(imgs, 'icon.png')], 'the plain picture is still read');
  const secret = write(tmp, 'secret.png', 'any readable file');
  fs.rmSync(path.join(imgs, 'icon.png'));
  try {
    fs.symlinkSync(secret, path.join(imgs, 'icon.png'), 'file');
  } catch {
    return; // a file link needs a right on Windows that a runner may not have
  }
  p = playListing(root);
  assert.ok(p.problems.includes('fastlane/metadata/android/en-US/images/icon.png is a link: Hoprig sends no picture through a link'), p.problems.join('; '));
  assert.equal(p.locales['en-US'].images.icon, undefined);
});

// Last review of 0.5.0, should-fix 2: a text or the notes went to the store through a link, so any readable file of the
// computer could become a listing or every user's What's new.
test('the listing\'s texts and release notes are never read through a link: each is refused by name', () => {
  const { root } = project('textlinks');
  const a = path.join(root, 'fastlane', 'metadata', 'android', 'en-US');
  const secret = write(tmp, 'provider-key.txt', 'a provider key of about 300 characters');
  const swap = (f) => {
    fs.rmSync(f);
    fs.symlinkSync(secret, f, 'file');
  };
  try {
    swap(path.join(a, 'changelogs', 'default.txt'));
  } catch {
    return; // a file link needs a right on Windows that a runner may not have
  }
  swap(path.join(a, 'full_description.txt'));
  swap(path.join(root, 'store', 'ios', 'en-US', 'release_notes.txt'));
  const p = playListing(root, 45);
  assert.ok(p.problems.includes('fastlane/metadata/android/en-US/changelogs/default.txt is a link: Hoprig sends no text through a link'), p.problems.join('; '));
  assert.ok(p.problems.includes('fastlane/metadata/android/en-US/full_description.txt is a link: Hoprig sends no text through a link'), p.problems.join('; '));
  assert.equal(p.locales['en-US'].notes, null, 'the linked notes are not taken');
  assert.equal(p.locales['en-US'].text.fullDescription, undefined);
  assert.equal(p.locales['en-US'].text.title, 'Shop', 'a plain text is still read');
  assert.equal(p.locales['de-DE'].notes, 'Schneller Start.');
  const ap = appleListing(root);
  assert.ok(ap.problems.includes('store/ios/en-US/release_notes.txt is a link: Hoprig sends no text through a link'), ap.problems.join('; '));
  assert.equal(ap.locales['en-US'].version.whatsNew, undefined);
  assert.equal(ap.locales['en-US'].version.description, 'A shop for the street you live in.');
  // A linked folder above the texts is refused the same way.
  const elsewhere = path.join(tmp, 'elsewhere-texts');
  write(elsewhere, 'default.txt', 'a file of the computer');
  fs.rmSync(path.join(root, 'fastlane', 'metadata', 'android', 'de-DE', 'changelogs'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(root, 'fastlane', 'metadata', 'android', 'de-DE', 'changelogs'), 'junction');
  const d = playListing(root, 45);
  assert.ok(d.problems.includes('fastlane/metadata/android/de-DE/changelogs is a link: Hoprig sends no text through a link'), d.problems.join('; '));
  assert.equal(d.locales['de-DE'].notes, null);
});

test('Play: upload to internal with the notes of each language, the listing and its pictures, then production at 10 %', async (t) => {
  const mock = await playMock({ apps: { [PKG]: { uploaded: true } } });
  t.after(() => mock.close());
  const play = playClient({ token: async () => mock.token, base: mock.url, sleep: async () => {} });
  const { root, aab } = project('play');
  const ctx = ctxOf(root);
  await R.playUpload(ctx, { play, aab, listing: true });
  const app = mock.app(PKG);
  assert.deepEqual(app.tracks.internal, [{ name: '1.4.0', versionCodes: ['45'], status: 'completed', releaseNotes: [{ language: 'de-DE', text: 'Schneller Start.' }, { language: 'en-US', text: 'Faster start.' }] }]);
  assert.equal(app.listings['en-US'].shortDescription, 'Buy things near you');
  assert.equal(app.images['en-US/phoneScreenshots'].length, 2);
  const s = readState(root, '1.4.0');
  assert.deepEqual(Object.keys(s.play.steps), ['upload.edit', 'upload.bundle', 'upload.track', 'upload.listing', 'upload.commit']);
  assert.equal(s.play.steps['upload.bundle'].versionCode, 45);
  assert.equal(s.play.review.state, 'sent');
  await R.playPromote(ctx, { play, share: 10 });
  assert.deepEqual(mock.app(PKG).tracks.production[0], { name: '1.4.0', versionCodes: ['45'], status: 'inProgress', userFraction: 0.1, releaseNotes: [{ language: 'de-DE', text: 'Schneller Start.' }, { language: 'en-US', text: 'Faster start.' }] });
  assert.deepEqual(await R.playReview(ctx, play), { state: 'in-review', track: 'production', reason: null, link: `https://play.google.com/console/developers/app/policy-status?package=${PKG}` });
  mock.review(PKG, 'production', 'RELEASE_LIFECYCLE_STATE_NOT_APPROVED');
  const r = await R.playReview(ctx, play);
  assert.equal(r.state, 'rejected');
  assert.equal(reviewRow('play', 'play', '1.4.0', r), 'Google Play: play 1.4.0 rejected: Play says it was not approved; the reason is in the Play Console under Policy status');
  await R.playPromote(ctx, { play, share: 100 });
  assert.deepEqual(mock.app(PKG).tracks.production[0].status, 'completed');
  assert.equal('userFraction' in mock.app(PKG).tracks.production[0], false);
  // The journal says each step, before and after.
  const j = readJournal('play').filter((l) => l.store === 'play');
  assert.deepEqual(j.slice(0, 2).map((l) => [l.step, l.state]), [['upload.edit', 'begins'], ['upload.edit', 'done']]);
  assert.ok(j.some((l) => l.step === 'promote.10.commit' && l.state === 'done'));
  assert.deepEqual(listStates(root).map((x) => x.version), ['1.4.0']);
});

test('Play: a run cut after the upload goes on from there; an edit that expired is made again with its bundle', async (t) => {
  const mock = await playMock({ apps: { [PKG]: { uploaded: true } } });
  t.after(() => mock.close());
  const play = playClient({ token: async () => mock.token, base: mock.url, sleep: async () => {} });
  const { root, aab } = project('resume');
  // The first run is cut at the track step (the network goes): edit and bundle are done.
  let cut = true;
  const cutting = { ...play, updateTrack: (...a) => (cut ? Promise.reject(Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' })) : play.updateTrack(...a)) };
  await assert.rejects(R.playUpload(ctxOf(root), { play: cutting, aab }), /fetch failed/);
  let s = readState(root, '1.4.0');
  assert.equal(s.play.steps['upload.bundle'].state, 'done');
  assert.equal(s.play.steps['upload.track'].state, 'failed');
  const uploads = () => mock.calls.filter((c) => c.path.startsWith('/resumable/')).length;
  assert.equal(uploads(), 1);
  cut = false;
  await R.playUpload(ctxOf(root), { play: cutting, aab });
  assert.equal(uploads(), 1, 'the bundle was not sent again');
  assert.deepEqual(mock.app(PKG).tracks.internal[0].versionCodes, ['45']);
  // Another release: the edit is gone (it expired) when the run goes on, so it is made again, the bundle with it.
  const ctx = { ...ctxOf(root), state: readState(root, '1.5.0') };
  const e = await play.insertEdit(PKG);
  ctx.state.play.steps['upload.edit'] = { state: 'done', editId: e.id };
  ctx.state.play.steps['upload.bundle'] = { state: 'done', versionCode: 45 };
  await play.deleteEdit(PKG, e.id);
  await R.playUpload(ctx, { play, aab });
  s = readState(root, '1.5.0');
  assert.notEqual(s.play.steps['upload.edit'].editId, e.id);
  assert.equal(uploads(), 2);
  // A done upload is not done again.
  await R.playUpload(ctx, { play, aab });
  assert.equal(uploads(), 2);
});

test('Play: production only by promote, after an upload; a testing track only by upload', async () => {
  const { root, aab } = project('rules');
  const play = playClient({ token: async () => 't', base: 'http://127.0.0.1:9', fetch: async () => assert.fail('nothing is asked') });
  await assert.rejects(R.playUpload(ctxOf(root), { play, aab, track: 'production' }), /an upload goes to a testing track/);
  await assert.rejects(R.playPromote(ctxOf(root), { play, share: 10 }), /hoprig store upload comes first/);
  await assert.rejects(R.playUpload(ctxOf(root), { play, aab: path.join(root, 'none.aab') }), /no app bundle/);
});

/** A fake asc for `recording` (copied, so its log is the test's own). */
function fakeAsc(recording) {
  const rec = path.join(fs.mkdtempSync(path.join(tmp, 'asc-')), path.basename(recording));
  fs.copyFileSync(path.join(HERE, 'fixtures', 'asc-7.21.2', recording), rec);
  const key = { keyId: 'ABCDE12345', issuerId: '0a1b2c3d-0000-4000-8000-000000000001', file: path.join(tmp, 'AuthKey_ABCDE12345.p8') };
  return { asc: { cmd: [process.execPath, path.join(HERE, 'fakeasc.mjs'), rec], env: A.ascEnv(key, { base: process.env, configPath: path.join(tmp, 'asc-none.json') }) }, log: () => fs.readFileSync(`${rec}.log`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

test('Apple: the build to TestFlight and its groups, the version with its texts, the review submission, App Review says', async () => {
  const { root, ipa } = project('apple');
  const ctx = ctxOf(root);
  const f = fakeAsc('release.json');
  await R.appleUpload(ctx, { asc: f.asc, ipa });
  await R.appleSubmit(ctx, { asc: f.asc });
  const calls = f.log();
  assert.deepEqual(calls.map((c) => c.args.slice(0, 2).join(' ')), ['publish testflight', 'builds add-groups', 'release stage', 'review submissions-create', 'review items-add', 'review submissions-submit']);
  assert.deepEqual(calls[0].args, ['publish', 'testflight', '--app', '1234567890', '--ipa', ipa, '--upload-only', '--wait', '--output', 'json']);
  assert.deepEqual(calls[1].args.slice(2), ['--app', '1234567890', '--build-number', '45', '--version', '1.4.0', '--group', 'Testers', '--output', 'json']);
  assert.ok(calls[2].args.includes('--metadata-dir') && calls[2].args.includes('--confirm'));
  assert.deepEqual(calls[4].args.slice(2, 8), ['--submission', 'rs-1', '--item-type', 'appStoreVersions', '--item-id', 'v-140']);
  // asc reads no stored profile, keychain or config, sends no telemetry, gets the key by its path only.
  assert.deepEqual(calls[0].env, { ASC_KEY_TYPE: 'team', ASC_KEY_ID: 'ABCDE12345', ASC_ISSUER_ID: '0a1b2c3d-0000-4000-8000-000000000001', ASC_PRIVATE_KEY_PATH: path.join(tmp, 'AuthKey_ABCDE12345.p8'), ASC_CONFIG_PATH: path.join(tmp, 'asc-none.json'), ASC_BYPASS_KEYCHAIN: '1', ASC_STRICT_AUTH: 'true', ASC_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', ASC_DEFAULT_OUTPUT: 'json' });
  const s = readState(root, '1.4.0');
  assert.equal(s.apple.steps['submit.stage'].versionId, 'v-140');
  assert.equal(s.apple.steps['submit.create'].submissionId, 'rs-1');
  assert.equal(s.apple.review.state, 'sent');
  const r1 = await R.appleReview(ctx, { asc: f.asc });
  assert.deepEqual(r1, { state: 'in-review', reason: null, link: 'https://appstoreconnect.apple.com/apps/1234567890/distribution/reviewsubmissions' });
  assert.equal(reviewRow('apple', 'shop', '1.4.0', r1), 'App Store: shop 1.4.0 in review');
  const r2 = await R.appleReview(ctx, { asc: f.asc });
  assert.equal(r2.state, 'rejected');
  assert.equal(reviewRow('apple', 'shop', '1.4.0', r2), 'App Store: shop 1.4.0 rejected: Guideline 2.1: the demo account does not sign in');
  // Done steps are not run again: a second submit asks asc nothing.
  const before = f.log().length;
  await R.appleSubmit(ctx, { asc: f.asc });
  assert.equal(f.log().length, before);
});

test('Apple: a refused key fails the step with asc\'s words kept apart; the next run does that step again', async () => {
  const { root, ipa } = project('apple2');
  const f = fakeAsc('upload-fails.json');
  await assert.rejects(R.appleUpload(ctxOf(root), { asc: f.asc, ipa }), (e) => e.exit === 3 && e.message === 'asc publish testflight failed (exit 3)' && /NOT_AUTHORIZED/.test(e.detail));
  assert.equal(readState(root, '1.4.0').apple.steps['upload.build'].state, 'failed');
  await R.appleUpload(ctxOf(root), { asc: f.asc, ipa });
  assert.equal(readState(root, '1.4.0').apple.steps['upload.build'].buildNumber, '46');
  await assert.rejects(R.appleSubmit(ctxOf(project('apple3').root), { asc: f.asc }), /hoprig store upload comes first/);
});

test('asc: the upload of hoprig ios publish is the same publish testflight, the key by its path; it says and never throws', async () => {
  const key = { keyFile: path.join(tmp, 'AuthKey_ABCDE12345.p8'), keyId: 'ABCDE12345', issuerId: '0a1b2c3d-0000-4000-8000-000000000001' };
  const ipa = path.join(tmp, 'Runner.ipa');
  const configPath = path.join(tmp, 'asc-none.json');
  const ok = fakeAsc('release.json');
  assert.deepEqual(await A.uploadIpa({ ipa, ...key, appId: '1234567890' }, { cmd: ok.asc.cmd, configPath }), { ok: true, line: 'Uploaded build 45 to App Store Connect.' });
  const [call] = ok.log();
  assert.deepEqual(call.args, ['publish', 'testflight', '--app', '1234567890', '--ipa', ipa, '--upload-only', '--wait', '--output', 'json']);
  assert.equal(call.env.ASC_PRIVATE_KEY_PATH, key.keyFile);
  assert.equal(call.env.ASC_CONFIG_PATH, configPath);
  const bad = fakeAsc('upload-fails.json');
  const r = await A.uploadIpa({ ipa, ...key, appId: '1234567890' }, { cmd: bad.asc.cmd, configPath });
  assert.equal(r.ok, false);
  assert.match(r.line, /^App Store Connect refused the API key; the signed build is kept here\.$/);
  assert.match(r.detail, /NOT_AUTHORIZED/);
  const none = await A.uploadIpa({ ipa, ...key, appId: null }, { cmd: ['no-such-program'] });
  assert.equal(none.ok, false);
  assert.match(none.line, /store\/store\.json \(ios\.appId\)/);
  const gone = await A.uploadIpa({ ipa, ...key, appId: '1234567890' }, { cmd: [path.join(tmp, 'no-such-program')], configPath });
  assert.deepEqual([gone.ok, gone.line], [false, 'The upload to App Store Connect did not go through; the signed build is kept here.']);
});

test('asc: only the commands Hoprig runs start, never asc web (an Apple ID sign-in), auth or api', async () => {
  for (const args of [['web', 'auth', 'login'], ['auth', 'login'], ['api', 'GET', '/v1/apps'], ['publish', 'appstore'], ['statuses']]) {
    await assert.rejects(A.runAsc(['no-such-program'], args), /is not a command Hoprig runs/);
  }
  await assert.rejects(A.runAsc(['no-such-program'], ['status', '--app', 'a\nb']), /not one line of text/);
});

test('asc is pinned for five platforms by version and sha256, at its own GitHub release address', () => {
  const pin = A.loadPin();
  assert.ok(pin, 'the shipped pin is right');
  assert.equal(pin.version, '7.21.2');
  assert.deepEqual(Object.keys(pin.platforms), A.ASC_PLATFORMS);
  assert.equal(pin.platforms['linux-x64'].url, 'https://github.com/rorkai/App-Store-Connect-CLI/releases/download/7.21.2/asc_7.21.2_linux_amd64');
  assert.equal(A.ascPlatform('win32', 'arm64'), null);
  assert.equal(A.ascPlatform('darwin', 'arm64'), 'darwin-arm64');
  assert.match(A.checkPin({ ...pin, platforms: { ...pin.platforms, 'linux-x64': { ...pin.platforms['linux-x64'], url: 'https://example.com/asc' } } }).join(), /linux-x64: its address is not the project's own release file/);
  assert.match(A.checkPin({ ...pin, platforms: { ...pin.platforms, 'linux-x64': { ...pin.platforms['linux-x64'], sha256: 'abc' } } }).join(), /its sha256 is not 64 hex digits/);
});

test('asc is downloaded once, through GitHub\'s release-file host, checked against the pin; a wrong file is not put in place', async () => {
  const bytes = Buffer.from('#!/bin/sh\necho asc\n');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const real = A.loadPin();
  const pin = { version: '9.9.9', platforms: Object.fromEntries(A.ASC_PLATFORMS.map((p) => [p, { url: A.ascUrl('9.9.9', p), size: bytes.length, sha256: sha }])) };
  assert.deepEqual(A.checkPin(pin), []);
  assert.ok(real);
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    const u = new URL(url);
    if (u.hostname === 'github.com') return { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/x/asc?sig=1' }, body: Readable.from([]) };
    return { status: 200, headers: { 'content-length': String(bytes.length) }, body: Readable.from([bytes]) };
  };
  const tools = path.join(tmp, 'tools');
  const place = await A.ensureAsc({ tools, platform: 'linux', arch: 'x64', pin, get });
  assert.equal(place, path.join(tools, 'asc-9.9.9', 'asc'));
  assert.deepEqual(fs.readFileSync(place), bytes);
  assert.deepEqual(asked, ['https://github.com/rorkai/App-Store-Connect-CLI/releases/download/9.9.9/asc_9.9.9_linux_amd64', 'https://release-assets.githubusercontent.com/x/asc?sig=1']);
  await A.ensureAsc({ tools, platform: 'linux', arch: 'x64', pin, get });
  assert.equal(asked.length, 2, 'a checked program there is not downloaded again');
  // A redirect to any other host, or bytes that are not the pinned ones, put nothing in place.
  const elsewhere = async () => ({ status: 302, headers: { location: 'https://downloads.example.net/asc' }, body: Readable.from([]) });
  await assert.rejects(A.ensureAsc({ tools: path.join(tmp, 't2'), platform: 'linux', arch: 'x64', pin, get: elsewhere }), /not its own host over https: refused/);
  const other = async () => ({ status: 200, headers: {}, body: Readable.from([Buffer.from('#!/bin/sh\necho bad\n')]) });
  await assert.rejects(A.ensureAsc({ tools: path.join(tmp, 't3'), platform: 'linux', arch: 'x64', pin, get: other }), /sha256 is not the one the vendor publishes/);
  assert.equal(fs.existsSync(path.join(tmp, 't3', 'asc-9.9.9', 'asc')), false);
  // A file changed in place is not the pinned one any more.
  fs.writeFileSync(place, Buffer.from('#!/bin/sh\necho xyz\n'));
  assert.equal(await A.isPinned(place, pin.platforms['linux-x64']), false);
});

test('the keys are kept once in Hoprig\'s key folder store/, mode 600, and named by their kind only', () => {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = write(tmp, 'k/sa.json', JSON.stringify({ type: 'service_account', client_email: 'r@p.iam.gserviceaccount.com', private_key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  assert.deepEqual(K.keepPlayKey(sa), { kind: 'service', email: 'r@p.iam.gserviceaccount.com' });
  assert.equal(K.playKey().kind, 'service');
  assert.equal(path.basename(K.keysDir()), 'store');
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const p8 = write(tmp, 'k/AuthKey_ABCDE12345.p8', ec);
  assert.throws(() => K.keepAppleKey(p8, 'not-an-issuer'), /the issuer id is the one App Store Connect shows/);
  assert.throws(() => K.keepAppleKey(write(tmp, 'k/key.p8', ec), '0a1b2c3d-0000-4000-8000-000000000001'), /named AuthKey_<key id>.p8/);
  assert.deepEqual(K.keepAppleKey(p8, '0A1B2C3D-0000-4000-8000-000000000001'), { keyId: 'ABCDE12345' });
  const k = K.appleKey();
  assert.deepEqual({ ...k, file: path.basename(k.file) }, { keyId: 'ABCDE12345', issuerId: '0a1b2c3d-0000-4000-8000-000000000001', file: 'AuthKey_ABCDE12345.p8' });
  if (process.platform !== 'win32') for (const n of fs.readdirSync(K.keysDir())) assert.equal(fs.statSync(path.join(K.keysDir(), n)).mode & 0o777, 0o600, n);
  const home = path.join(tmp, 'home');
  write(home, '.appstoreconnect/private_keys/AuthKey_ZZZZZ99999.p8', 'x');
  write(home, 'private_keys/notes.txt', 'x');
  assert.deepEqual(K.findAppleKeys(home).map((x) => x.keyId), ['ZZZZZ99999']);
});

test('the old hoprig ios key place: moved when the store place is empty, dropped when it holds the same key, left when another', () => {
  const before = process.env.HOPRIG_CONFIG_DIR;
  process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config-old-ios');
  try {
    const ec = () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    const issuer = ['0a1b2c3d', '0000', '4000', '8000', '000000000002'].join('-');
    const [A1, B2] = ['OLDAA' + '11111', 'OLDBB' + '22222'];
    const old = path.join(K.keysDir(), 'apple');
    const oldKey = (keyId, text) => {
      write(old, 'key.p8', text);
      write(old, 'key.json', JSON.stringify({ keyId, issuerId: issuer }));
    };
    assert.equal(K.moveOldAppleKey(), null, 'nothing old: nothing to say');
    const a = ec();
    oldKey(A1, a);
    assert.deepEqual(K.moveOldAppleKey(), { keyId: A1 });
    assert.ok(!fs.existsSync(old));
    assert.equal(K.appleKey().keyId, A1);
    assert.equal(fs.readFileSync(K.appleKey().file, 'utf8'), a);
    oldKey(A1, a);
    assert.equal(K.moveOldAppleKey(), null, 'the same key twice: the old copy goes, nothing is said');
    assert.ok(!fs.existsSync(old));
    const b = ec();
    oldKey(B2, b);
    assert.equal(K.appleKey().keyId, A1, 'the store key stays the one key');
    assert.equal(fs.readFileSync(path.join(old, 'key.p8'), 'utf8'), b, 'another key is never deleted');
  } finally {
    process.env.HOPRIG_CONFIG_DIR = before;
  }
});

test('the same version name rebuilt: a new build number is uploaded again, the same one is said as already uploaded', async (t) => {
  const { upload } = await import('../../src/store/run.mjs');
  const mock = await playMock({ apps: { [PKG]: { uploaded: true } } });
  t.after(() => mock.close());
  const play = playClient({ token: async () => mock.token, base: mock.url, sleep: async () => {} });
  const { root } = project('rebuilt');
  const pub = (code) => ({ publish: { match: ['publish', 'testflight'], stdout: { status: 'ok', mode: 'upload-only', buildId: `6a1f2c3d-0000-4000-8000-0000000000${code}`, buildVersion: '1.4.0', buildNumber: String(code), uploaded: true, uploadOnly: true } }, groups: { match: ['builds', 'add-groups'], stdout: { buildId: `6a1f2c3d-0000-4000-8000-0000000000${code}`, groupIds: ['g1'], added: true } } });
  const rec = path.join(fs.mkdtempSync(path.join(tmp, 'asc-')), 'rebuilt.json');
  fs.writeFileSync(rec, JSON.stringify({ what: 'two uploads of 1.4.0: build 45, then build 46', calls: [pub(45).publish, pub(45).groups, pub(46).publish, pub(46).groups] }));
  const key = { keyId: 'ABCDE12345', issuerId: '0a1b2c3d-0000-4000-8000-000000000001', file: path.join(tmp, 'AuthKey_ABCDE12345.p8') };
  const asc = { cmd: [process.execPath, path.join(HERE, 'fakeasc.mjs'), rec], env: A.ascEnv(key, { base: process.env, configPath: path.join(tmp, 'asc-none.json') }) };
  const ascCalls = () => fs.readFileSync(`${rec}.log`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).args.slice(0, 2).join(' '));
  const shop = { name: 'shop', root };
  const first = await upload(shop, {}, { play, asc });
  assert.deepEqual([first.version, first.done, first.same], ['1.4.0', ['play', 'apple'], []]);
  // The same build again: nothing is sent, and it is said as already uploaded with its build number.
  const n = mock.calls.length;
  const same = await upload(shop, {}, { play, asc });
  assert.deepEqual(same.done, []);
  assert.deepEqual(same.same, [{ store: 'play', build: '45' }, { store: 'apple', build: '45' }]);
  assert.equal(mock.calls.length, n, 'nothing reached Play');
  assert.deepEqual(ascCalls(), ['publish testflight', 'builds add-groups']);
  // Rebuilt as 1.4.0+46: both stores get the new build.
  write(root, 'pubspec.yaml', 'name: shop\nversion: 1.4.0+46\n');
  write(root, 'build/app/outputs/bundle/release/app-release.aab', `versionCode=46;${'y'.repeat(5000)}`);
  write(root, 'build/ios/ipa/shop.ipa', 'ipa bytes of 46');
  const again = await upload(shop, {}, { play, asc });
  assert.deepEqual([again.done, again.same], [['play', 'apple'], []]);
  assert.deepEqual(mock.app(PKG).tracks.internal[0].versionCodes, ['46']);
  assert.deepEqual(ascCalls(), ['publish testflight', 'builds add-groups', 'publish testflight', 'builds add-groups']);
  const s = readState(root, '1.4.0');
  assert.equal(s.play.steps['upload.commit'].versionCode, 46);
  assert.equal(s.apple.steps['upload.build'].buildNumber, '46');
});

test('a rebuild after the review steps: promote and submit run again for the new build, the other store untouched', async (t) => {
  const { upload, promote, submit } = await import('../../src/store/run.mjs');
  const mock = await playMock({ apps: { [PKG]: { uploaded: true } } });
  t.after(() => mock.close());
  const play = playClient({ token: async () => mock.token, base: mock.url, sleep: async () => {} });
  const { root } = project('resubmit');
  const j = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'asc-7.21.2', 'release.json'), 'utf8'));
  const first = j.calls.filter((c) => c.match[0] !== 'status');
  const second = JSON.parse(JSON.stringify(first).replaceAll('00000000b001', '00000000b046').replaceAll('"buildNumber":"45"', '"buildNumber":"46"').replaceAll('rs-1', 'rs-2').replaceAll('rsi-1', 'rsi-2'));
  const rec = path.join(fs.mkdtempSync(path.join(tmp, 'asc-')), 'resubmit.json');
  fs.writeFileSync(rec, JSON.stringify({ what: 'one release of 1.4.0 sent to App Review as build 45, then again as build 46', calls: [...first, ...second] }));
  const key = { keyId: 'ABCDE12345', issuerId: '0a1b2c3d-0000-4000-8000-000000000001', file: path.join(tmp, 'AuthKey_ABCDE12345.p8') };
  const asc = { cmd: [process.execPath, path.join(HERE, 'fakeasc.mjs'), rec], env: A.ascEnv(key, { base: process.env, configPath: path.join(tmp, 'asc-none.json') }) };
  const ascCalls = () => fs.readFileSync(`${rec}.log`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).args);
  const shop = { name: 'shop', root };
  const deps = { play, asc };
  await upload(shop, {}, deps);
  await promote(shop, { share: 10 }, deps);
  await submit(shop, {}, deps);
  assert.deepEqual(mock.app(PKG).tracks.production[0].versionCodes, ['45']);
  assert.equal(readState(root, '1.4.0').apple.steps['submit.send'].state, 'done');
  // Rebuilt as 1.4.0+46 and uploaded: the later steps of each store are made again for the new build.
  write(root, 'pubspec.yaml', 'name: shop\nversion: 1.4.0+46\n');
  write(root, 'build/app/outputs/bundle/release/app-release.aab', `versionCode=46;${'z'.repeat(5000)}`);
  const again = await upload(shop, {}, deps);
  assert.deepEqual(again.done, ['play', 'apple']);
  assert.deepEqual(again.rebuilt, [{ store: 'play', from: '45', to: '46' }, { store: 'apple', from: '45', to: '46' }]);
  assert.equal(again.said, 'Google Play: shop 1.4.0 build 46 is uploaded in place of build 45; hoprig store promote puts the new build into production again. App Store: shop 1.4.0 build 46 is uploaded in place of build 45; hoprig store submit sends the new build to App Review again.');
  const s = readState(root, '1.4.0');
  assert.deepEqual(Object.keys(s.play.steps).filter((n) => !n.startsWith('upload.')), [], 'no promote step of build 45 is left');
  assert.deepEqual(Object.keys(s.apple.steps).filter((n) => !n.startsWith('upload.')), [], 'no submit step of build 45 is left');
  assert.equal(s.apple.review, null, 'the review of build 45 is not said of build 46');
  await promote(shop, { share: 10 }, deps);
  assert.deepEqual(mock.app(PKG).tracks.production[0].versionCodes, ['46']);
  await submit(shop, {}, deps);
  const stages = ascCalls().filter((a) => a[0] === 'release' && a[1] === 'stage');
  assert.deepEqual(stages.map((a) => a[a.indexOf('--build-id') + 1]), ['6a1f2c3d-0000-4000-8000-00000000b001', '6a1f2c3d-0000-4000-8000-00000000b046']);
  assert.deepEqual(ascCalls().filter((a) => a[1] === 'submissions-submit').map((a) => a[a.indexOf('--id') + 1]), ['rs-1', 'rs-2'], 'the new build is sent to App Review');
  // Only the store asked for: a rebuild uploaded to Play leaves Apple's steps as they are.
  write(root, 'pubspec.yaml', 'name: shop\nversion: 1.4.0+47\n');
  write(root, 'build/app/outputs/bundle/release/app-release.aab', `versionCode=47;${'w'.repeat(5000)}`);
  const before = readState(root, '1.4.0').apple;
  await upload(shop, { stores: ['play'] }, deps);
  assert.deepEqual(readState(root, '1.4.0').apple, before);
});
