// The steps of a release, each through state.mjs `step` (done once, written before the next begins), with the store's
// client handed in (play.mjs for Play, asc.mjs's runner for Apple), so the same steps run against the real stores and
// against the mock and the fake in the tests. No model is asked anything here: the texts come from the listing files.
//
//   Play   upload   a new edit, the bundle, the testing track (internal, closed or open) with the notes of each language,
//                   the listing and its pictures when asked, the commit
//          promote  a new edit, production with a rollout share (1 to 100 percent) and the notes, the commit
//   Apple  upload   the build to App Store Connect (TestFlight), then to the TestFlight groups of store.json
//          submit   the version with its texts and What's new, the build attached, a review submission sent
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAsc } from './asc.mjs';
import { appleListing, ascMetadata, playListing } from './listing.mjs';
import { forget, step, writeState } from './state.mjs';
import { said } from './words.mjs';

const fail = (message, code) => Object.assign(new Error(message), { code });
const TESTING = ['internal', 'closed', 'open'];

const notesOf = (listing) => Object.entries(listing.locales).filter(([, l]) => l.notes).map(([language, l]) => ({ language, text: l.notes }));

/** The step `name` of an edit of Play, made again from its start when Play says the edit is gone (it expired, or was sent). */
async function editAlive(ctx, play, pkg, prefix, names) {
  const e = ctx.state.play.steps[`${prefix}.edit`];
  if (!e || e.state !== 'done') return;
  try {
    await play.getEdit(pkg, e.editId);
  } catch (err) {
    if (err.status !== 404) throw err;
    forget(ctx, 'play', names.map((n) => `${prefix}.${n}`));
  }
}

/** o: { play, aab, track ('internal' default), listing: true to send the texts and pictures too, code (the version code) }. */
export async function playUpload(ctx, o) {
  const pkg = ctx.ids.android && ctx.ids.android.package;
  if (!pkg) throw fail(said.noPackage, 'no-package');
  const track = o.track || 'internal';
  if (!TESTING.includes(track)) throw fail(said.testingOnly, 'track');
  if (!o.aab || !fs.existsSync(o.aab)) throw fail(said.noBundle, 'no-bundle');
  const { play } = o;
  const names = ['edit', 'bundle', 'track', 'listing', 'commit'];
  if (ctx.state.play.steps['upload.commit'] && ctx.state.play.steps['upload.commit'].state === 'done') return ctx.state.play;
  // The texts are held to the store's limits before anything is sent (and again with the version code's own notes).
  const before = playListing(ctx.root);
  if (before.problems.length) throw fail(before.problems.join('; '), 'listing');
  await editAlive(ctx, play, pkg, 'upload', names);
  const edit = await step(ctx, 'play', 'upload.edit', async () => ({ editId: (await play.insertEdit(pkg)).id }));
  const bundle = await step(ctx, 'play', 'upload.bundle', async () => {
    const b = await play.uploadBundle(pkg, edit.editId, o.aab, o.onPart);
    return { versionCode: b.versionCode, sha256: b.sha256 };
  });
  const listing = playListing(ctx.root, bundle.versionCode);
  if (listing.problems.length) throw fail(listing.problems.join('; '), 'listing');
  await step(ctx, 'play', 'upload.track', async () => {
    const notes = notesOf(listing);
    await play.updateTrack(pkg, edit.editId, track, [{ name: ctx.state.version, versionCodes: [String(bundle.versionCode)], status: 'completed', ...(notes.length ? { releaseNotes: notes } : {}) }]);
    return { track, notes: notes.length };
  });
  if (o.listing) {
    await step(ctx, 'play', 'upload.listing', async () => {
      let pictures = 0;
      for (const [loc, l] of Object.entries(listing.locales)) {
        if (Object.keys(l.text).length) await play.updateListing(pkg, edit.editId, loc, l.text);
        for (const [type, files] of Object.entries(l.images)) {
          await play.deleteImages(pkg, edit.editId, loc, type);
          for (const f of files) {
            await play.uploadImage(pkg, edit.editId, loc, type, fs.readFileSync(f), /\.jpe?g$/i.test(f) ? 'image/jpeg' : 'image/png');
            pictures++;
          }
        }
      }
      return { languages: Object.keys(listing.locales).length, pictures };
    });
  }
  await step(ctx, 'play', 'upload.commit', async () => {
    await play.commitEdit(pkg, edit.editId);
    return { track, versionCode: bundle.versionCode };
  });
  ctx.state.play.review = { state: 'sent', track, at: new Date().toISOString() };
  writeState(ctx.root, ctx.state);
  return ctx.state.play;
}

/** o: { play, share (1 to 100) }: the uploaded version code to production, to that share of the users. */
export async function playPromote(ctx, o) {
  const pkg = ctx.ids.android && ctx.ids.android.package;
  if (!pkg) throw fail(said.noPackage, 'no-package');
  const up = ctx.state.play.steps['upload.commit'];
  if (!up || up.state !== 'done') throw fail(said.uploadFirst, 'upload-first');
  const share = Number(o.share);
  if (!Number.isInteger(share) || share < 1 || share > 100) throw fail(said.share, 'share');
  const { play } = o;
  const prefix = `promote.${share}`;
  await editAlive(ctx, play, pkg, prefix, ['edit', 'track', 'commit']);
  const edit = await step(ctx, 'play', `${prefix}.edit`, async () => ({ editId: (await play.insertEdit(pkg)).id }));
  await step(ctx, 'play', `${prefix}.track`, async () => {
    const notes = notesOf(playListing(ctx.root, up.versionCode));
    const release = { name: ctx.state.version, versionCodes: [String(up.versionCode)], status: share < 100 ? 'inProgress' : 'completed', ...(share < 100 ? { userFraction: share / 100 } : {}), ...(notes.length ? { releaseNotes: notes } : {}) };
    await play.updateTrack(pkg, edit.editId, 'production', [release]);
    return { share };
  });
  await step(ctx, 'play', `${prefix}.commit`, async () => {
    await play.commitEdit(pkg, edit.editId);
    return { share };
  });
  ctx.state.play.review = { state: 'sent', track: 'production', share, at: new Date().toISOString() };
  writeState(ctx.root, ctx.state);
  return ctx.state.play;
}

const PLAY_STATES = {
  RELEASE_LIFECYCLE_STATE_IN_REVIEW: 'in-review', RELEASE_LIFECYCLE_STATE_QUEUED: 'queued', RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED: 'approved',
  RELEASE_LIFECYCLE_STATE_PUBLISHED: 'live', RELEASE_LIFECYCLE_STATE_NOT_APPROVED: 'rejected', RELEASE_LIFECYCLE_STATE_NOT_SENT_FOR_REVIEW: 'not-sent', RELEASE_LIFECYCLE_STATE_DRAFT: 'not-sent',
};

/** What Play's review says of this release's version code on its track now: { state, track, reason, link } or null. */
export async function playReview(ctx, play) {
  const pkg = ctx.ids.android && ctx.ids.android.package;
  const r = ctx.state.play.review;
  const code = ctx.state.play.steps['upload.commit'] && ctx.state.play.steps['upload.commit'].versionCode;
  if (!pkg || !r || !code) return null;
  const list = await play.releases(pkg, r.track);
  const mine = list.find((x) => Array.isArray(x.activeArtifacts) && x.activeArtifacts.some((a) => Number(a.versionCode) === Number(code))) || list.find((x) => x.releaseName === ctx.state.version);
  if (!mine) return null;
  const state = PLAY_STATES[mine.releaseLifecycleState] || 'unknown';
  // Play's API says that a release was not approved, never why: the reason is in the Play Console's Policy status.
  return { state, track: r.track, reason: state === 'rejected' ? said.playWhy : null, link: `https://play.google.com/console/developers/app/policy-status?package=${encodeURIComponent(pkg)}` };
}

/** o: { asc: { cmd, env }, ipa }: the build up, then to the TestFlight groups. */
export async function appleUpload(ctx, o) {
  const ios = ctx.ids.ios;
  if (!ios) throw fail(said.noAppId, 'no-app-id');
  if (!o.ipa || !fs.existsSync(o.ipa)) throw fail(said.noIpa, 'no-ipa');
  const run = (args) => runAsc(o.asc.cmd, args, { env: o.asc.env });
  const build = await step(ctx, 'apple', 'upload.build', async () => {
    const j = await run(['publish', 'testflight', '--app', ios.appId, '--ipa', o.ipa, '--upload-only', '--wait']);
    if (!j || typeof j.buildId !== 'string' || !j.buildId) throw fail(said.ascNoBuild, 'asc');
    return { buildId: j.buildId, buildNumber: String(j.buildNumber || ''), buildVersion: String(j.buildVersion || ctx.state.version) };
  });
  if (ios.groups.length) {
    await step(ctx, 'apple', 'upload.groups', async () => {
      await run(['builds', 'add-groups', '--app', ios.appId, '--build-number', build.buildNumber, '--version', build.buildVersion, '--group', ios.groups.join(',')]);
      return { groups: ios.groups.length };
    });
  }
  return ctx.state.apple;
}

/** o: { asc: { cmd, env } }: the version with its texts and the build, then the review submission, sent. */
export async function appleSubmit(ctx, o) {
  const ios = ctx.ids.ios;
  if (!ios) throw fail(said.noAppId, 'no-app-id');
  const build = ctx.state.apple.steps['upload.build'];
  if (!build || build.state !== 'done') throw fail(said.uploadFirst, 'upload-first');
  const run = (args) => runAsc(o.asc.cmd, args, { env: o.asc.env });
  const listing = appleListing(ctx.root);
  if (listing.problems.length) throw fail(listing.problems.join('; '), 'listing');
  const version = await step(ctx, 'apple', 'submit.stage', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-asc-'));
    try {
      const args = ['release', 'stage', '--app', ios.appId, '--version', ctx.state.version, '--build-id', build.buildId, '--platform', 'IOS', '--confirm'];
      if (Object.keys(listing.locales).length) args.push('--metadata-dir', ascMetadata(listing, ctx.state.version, tmp));
      const j = await run(args);
      if (!j || typeof j.versionId !== 'string' || !j.versionId || j.status === 'failed') throw fail(said.ascNoVersion, 'asc');
      return { versionId: j.versionId };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
  const sub = await step(ctx, 'apple', 'submit.create', async () => {
    const j = await run(['review', 'submissions-create', '--app', ios.appId, '--platform', 'IOS']);
    const id = j && j.data && j.data.id;
    if (typeof id !== 'string' || !id) throw fail(said.ascNoSubmission, 'asc');
    return { submissionId: id };
  });
  await step(ctx, 'apple', 'submit.item', async () => {
    await run(['review', 'items-add', '--submission', sub.submissionId, '--item-type', 'appStoreVersions', '--item-id', version.versionId]);
    return {};
  });
  await step(ctx, 'apple', 'submit.send', async () => {
    await run(['review', 'submissions-submit', '--id', sub.submissionId, '--confirm']);
    return {};
  });
  ctx.state.apple.review = { state: 'sent', at: new Date().toISOString() };
  writeState(ctx.root, ctx.state);
  return ctx.state.apple;
}

const APPLE_STATES = {
  WAITING_FOR_REVIEW: 'waiting', IN_REVIEW: 'in-review', PENDING_DEVELOPER_RELEASE: 'approved', PENDING_APPLE_RELEASE: 'approved', PROCESSING_FOR_DISTRIBUTION: 'approved',
  READY_FOR_SALE: 'live', READY_FOR_DISTRIBUTION: 'live', REJECTED: 'rejected', METADATA_REJECTED: 'rejected', INVALID_BINARY: 'rejected',
  DEVELOPER_REJECTED: 'withdrawn', PREPARE_FOR_SUBMISSION: 'not-sent', READY_FOR_REVIEW: 'not-sent',
};

/** What App Review says now (asc status): { state, reason, link } or null. The reason is Apple's own words: outside text. */
export async function appleReview(ctx, o) {
  const ios = ctx.ids.ios;
  if (!ios || !ctx.state.apple.review) return null;
  const j = await runAsc(o.asc.cmd, ['status', '--app', ios.appId, '--include', 'appstore,review,submission,links'], { env: o.asc.env });
  const store = j && j.appstore;
  if (!store || (store.version && store.version !== ctx.state.version)) return null;
  let state = APPLE_STATES[store.state] || 'unknown';
  if (j.review && j.review.state === 'UNRESOLVED_ISSUES') state = 'rejected';
  const why = [...((j.summary && j.summary.blockers) || []), ...((j.submission && j.submission.blockingIssues) || [])].filter((x) => typeof x === 'string');
  return { state, reason: state === 'rejected' ? (why.join('; ').slice(0, 300) || said.appleWhy) : null, link: (j.links && typeof j.links.review === 'string' && j.links.review.startsWith('https://appstoreconnect.apple.com/') ? j.links.review : null) };
}
