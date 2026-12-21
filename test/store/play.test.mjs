// The Play client against the mock built from Google's discovery document (playmock.mjs): the sign-in of a service
// account (a JWT signed with node:crypto) and of the owner's own Google sign-in, an edit with a bundle sent by the
// resumable upload (also when a part is cut on the way), a track, a listing and its images, the commit, and the review
// states of a track's releases. Nothing real is called: the mock listens on 127.0.0.1.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DOC, bodyProblems, playMock } from './playmock.mjs';

const { readGoogleKey, serviceAssertion, tokenSource } = await import('../../src/store/google.mjs');
const { playClient, TRACKS } = await import('../../src/store/play.mjs');

const PKG = 'com.example.shop';
const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' });
const serviceFile = JSON.stringify({ type: 'service_account', client_email: 'release@example-project.iam.gserviceaccount.com', private_key: privatePem, private_key_id: 'k1' });
const REFRESH = ['refresh', 'made', 'up'].join('-');
const userFile = JSON.stringify({ type: 'authorized_user', client_id: 'cid.apps.example', client_secret: ['made', 'up'].join('-'), refresh_token: REFRESH });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-play-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
/** A made-up bundle of `size` bytes that tells the mock its version code. */
function bundle(code, size = 3 * 1024 * 1024 + 17) {
  const f = path.join(dir, `app-${code}.aab`);
  const head = Buffer.from(`versionCode=${code};`);
  fs.writeFileSync(f, Buffer.concat([head, Buffer.alloc(size - head.length, 7)]));
  return f;
}

async function setUp(apps = { [PKG]: { uploaded: true, codes: [1] } }) {
  const mock = await playMock({ publicKey: publicPem, refresh: REFRESH, apps });
  const token = tokenSource(readGoogleKey(serviceFile), { tokenUrl: `${mock.url}/token` });
  const play = playClient({ token, base: mock.url, part: 1024 * 1024, sleep: async () => {} });
  return { mock, play };
}

test('the mock is the discovery document of revision 20261216 and refuses a field its schema lacks', () => {
  assert.equal(DOC.revision, '20261216');
  assert.equal(DOC.methods['edits.bundles.upload'].mediaUpload.protocols.resumable.path, '/resumable/upload/androidpublisher/v3/applications/{packageName}/edits/{editId}/bundles');
  assert.deepEqual(bodyProblems('Track', { track: 'internal', releases: [{ versionCodes: ['2'], status: 'completed' }] }), []);
  assert.match(bodyProblems('Track', { releases: [{ rollout: 0.1 }] }).join(), /rollout: not a field of TrackRelease/);
  assert.match(bodyProblems('TrackRelease', { status: 'live' }).join(), /live is not one of its values/);
  assert.deepEqual(TRACKS, { internal: 'internal', closed: 'alpha', open: 'beta', production: 'production' });
});

test('a service account signs its own JWT (RS256) and gets a token; a Google sign-in gets one by its refresh token', async (t) => {
  const mock = await playMock({ publicKey: publicPem, refresh: REFRESH, apps: {} });
  t.after(() => mock.close());
  const key = readGoogleKey(serviceFile);
  assert.equal(key.kind, 'service');
  const [h, c] = serviceAssertion(key, 1000).split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT', kid: 'k1' });
  assert.deepEqual(JSON.parse(Buffer.from(c, 'base64url')), { iss: 'release@example-project.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: 1000, exp: 4600 });
  assert.equal(await tokenSource(key, { tokenUrl: `${mock.url}/token` })(), mock.token);
  assert.equal(await tokenSource(readGoogleKey(userFile), { tokenUrl: `${mock.url}/token` })(), mock.token);
  const wrong = readGoogleKey(JSON.stringify({ ...JSON.parse(userFile), refresh_token: 'other' }));
  await assert.rejects(tokenSource(wrong, { tokenUrl: `${mock.url}/token` })(), /Google did not give a token \(invalid_grant\)/);
  // The token is asked once and kept until a minute before it ends.
  let asked = 0;
  const fetchCount = (u, i) => (asked++, fetch(u, i));
  const src = tokenSource(key, { tokenUrl: `${mock.url}/token`, fetch: fetchCount });
  await src();
  await src();
  assert.equal(asked, 1);
});

test('a key file that is neither kind, or has no key, is refused with a sentence that holds none of its values', () => {
  assert.throws(() => readGoogleKey('{'), /not JSON/);
  assert.throws(() => readGoogleKey(JSON.stringify({ type: 'external_account' })), /neither a service account key nor a Google sign-in/);
  assert.throws(() => readGoogleKey(JSON.stringify({ type: 'service_account', client_email: 'a@b', private_key: 'x' })), /no private_key/);
  const bad = JSON.stringify({ type: 'authorized_user', client_id: 'a', client_secret: 'b' });
  assert.throws(() => readGoogleKey(bad), (e) => /no refresh_token/.test(e.message) && !e.message.includes('"a"'));
});

test('an edit: the bundle by the resumable upload in parts, the internal track with notes, the listing, an image, the commit', async (t) => {
  const { mock, play } = await setUp();
  t.after(() => mock.close());
  const edit = await play.insertEdit(PKG);
  assert.match(edit.id, /^e1/);
  const seen = [];
  const b = await play.uploadBundle(PKG, edit.id, bundle(7), (at, size) => seen.push([at, size]));
  assert.equal(b.versionCode, 7);
  assert.match(b.sha256, /^[0-9a-f]{64}$/);
  assert.equal(seen.length, 4, 'four parts of 1 MiB: 308, 308, 308, then the answer');
  assert.ok(mock.calls.some((c) => c.path === `/resumable/upload/androidpublisher/v3/applications/${PKG}/edits/${edit.id}/bundles` && c.query.uploadType === 'resumable'));
  await play.updateTrack(PKG, edit.id, 'internal', [{ versionCodes: ['7'], status: 'completed', releaseNotes: [{ language: 'en-US', text: 'Faster start.' }] }]);
  await play.updateListing(PKG, edit.id, 'en-US', { title: 'Shop', shortDescription: 'Buy things', fullDescription: 'A shop.' });
  await play.deleteImages(PKG, edit.id, 'en-US', 'phoneScreenshots');
  const img = await play.uploadImage(PKG, edit.id, 'en-US', 'phoneScreenshots', Buffer.from('png bytes'));
  assert.match(img.image.sha256, /^[0-9a-f]{64}$/);
  assert.equal(mock.app(PKG).tracks.internal, undefined, 'nothing changes in the store before the commit');
  await play.commitEdit(PKG, edit.id);
  assert.deepEqual(mock.app(PKG).tracks.internal[0].versionCodes, ['7']);
  assert.equal(mock.app(PKG).listings['en-US'].title, 'Shop');
  await assert.rejects(play.getEdit(PKG, edit.id), (e) => e.status === 404 && e.reason === 'NOT_FOUND' && /Play refused reading the edit \(HTTP 404\)/.test(e.message));
});

test('a part cut on the way is sent again from where Play says it stands', async (t) => {
  const { mock, play } = await setUp();
  t.after(() => mock.close());
  const edit = await play.insertEdit(PKG);
  mock.cutNextPart(1);
  const b = await play.uploadBundle(PKG, edit.id, bundle(8, 2 * 1024 * 1024 + 5));
  assert.equal(b.versionCode, 8);
  assert.ok(mock.calls.some((c) => c.path.startsWith('/upload-session/') && c.size === 0), 'it asked where the upload stands');
});

test('production with a rollout share, the review states of its release, and the refusals Play gives', async (t) => {
  const { mock, play } = await setUp();
  t.after(() => mock.close());
  const edit = await play.insertEdit(PKG);
  await assert.rejects(play.updateTrack(PKG, edit.id, 'production', [{ versionCodes: ['1'], status: 'inProgress', userFraction: 1.5 }]), (e) => e.status === 400 && /userFraction/.test(e.detail));
  await play.updateTrack(PKG, edit.id, 'production', [{ versionCodes: ['1'], status: 'inProgress', userFraction: 0.1 }]);
  await play.commitEdit(PKG, edit.id);
  assert.deepEqual((await play.releases(PKG, 'production')).map((r) => r.releaseLifecycleState), ['RELEASE_LIFECYCLE_STATE_IN_REVIEW']);
  mock.review(PKG, 'production', 'RELEASE_LIFECYCLE_STATE_NOT_APPROVED');
  assert.deepEqual((await play.releases(PKG, 'production')).map((r) => r.releaseLifecycleState), ['RELEASE_LIFECYCLE_STATE_NOT_APPROVED']);
  // A commit of a version code that was never uploaded fails, and the track is not changed.
  const e2 = await play.insertEdit(PKG);
  await play.updateTrack(PKG, e2.id, 'closed', [{ versionCodes: ['99'], status: 'completed' }]);
  await assert.rejects(play.commitEdit(PKG, e2.id), (e) => e.status === 400 && e.reason === 'FAILED_PRECONDITION');
  assert.equal(mock.app(PKG).tracks.alpha, undefined);
  assert.throws(() => play.getTrack(PKG, e2.id, 'nightly'), /the track is one of internal, closed, open, production/);
  assert.throws(() => play.insertEdit('not a package'), /not an Android package name/);
});

test('an app whose first upload was not made in the Play Console cannot be changed by the API', async (t) => {
  const { mock, play } = await setUp({ [PKG]: { uploaded: false } });
  t.after(() => mock.close());
  await assert.rejects(play.insertEdit(PKG), (e) => e.status === 403 && e.reason === 'PERMISSION_DENIED');
  await assert.rejects(play.insertEdit('com.example.other'), (e) => e.status === 404 && e.reason === 'NOT_FOUND');
});

test('a 503 is asked again, an upload address on another host is refused', async () => {
  let n = 0;
  const flaky = async () => (++n < 3 ? new Response('{}', { status: 503 }) : new Response(JSON.stringify({ id: 'e9' }), { status: 200 }));
  const play = playClient({ token: async () => 't', base: 'http://127.0.0.1:9', fetch: flaky, sleep: async () => {} });
  assert.equal((await play.insertEdit(PKG)).id, 'e9');
  assert.equal(n, 3);
  const elsewhere = async () => new Response('', { status: 200, headers: { location: 'https://upload.example.net/x' } });
  const p2 = playClient({ token: async () => 't', base: 'http://127.0.0.1:9', fetch: elsewhere });
  await assert.rejects(p2.uploadBundle(PKG, 'e1', bundle(3, 100)), /an upload address on another host/);
});
