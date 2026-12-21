// Every sentence `hoprig store`, its doctor, its cards and Work's review rows say, in one place, so the docs
// (docs/STORES.md) and the tests hold one wording. Plain words: the person may never have published an app.

export const LINKS = Object.freeze({
  playConsole: 'https://play.google.com/console',
  playAccess: 'https://developers.google.com/android-publisher/getting_started',
  playTesters: 'https://support.google.com/googleplay/android-developer/answer/14151465',
  ascApps: 'https://appstoreconnect.apple.com/apps',
  ascKeys: 'https://appstoreconnect.apple.com/access/integrations/api',
});

export const said = Object.freeze({
  noPackage: 'store/store.json names no Android package (android.package)',
  testingOnly: 'an upload goes to a testing track (internal, closed or open); production is the next step, hoprig store promote',
  noBundle: 'no app bundle (.aab) was found: build it first (flutter build appbundle), or name it with --aab',
  uploadFirst: 'nothing of this release was uploaded yet: hoprig store upload comes first',
  share: 'the share of users is a whole number from 1 to 100',
  playWhy: 'Play says it was not approved; the reason is in the Play Console under Policy status',
  noAppId: 'store/store.json names no App Store Connect app (ios.appId)',
  noIpa: 'no .ipa was found: build it on a Mac first (flutter build ipa), or name it with --ipa',
  ascNoBuild: 'asc uploaded nothing it could name: no build id came back',
  ascNoVersion: 'asc did not make the version ready: no version id came back',
  ascNoSubmission: 'asc did not open a review submission: no id came back',
  appleWhy: 'App Review says it was rejected; the reason is in App Store Connect, under the version, in the App Review messages',
  yours: 'this sends your app to a store, so it is yours alone: run it in your own terminal, or tap the card Tia shows you',
  notConfirmed: 'nothing was sent',
});

/** What the review of a store says, in words. */
export const REVIEW = Object.freeze({
  sent: 'sent, waiting for the store to say', waiting: 'waiting for review', queued: 'queued for review', 'in-review': 'in review',
  approved: 'approved', live: 'live', rejected: 'rejected', 'not-sent': 'not sent for review', withdrawn: 'taken back from review', unknown: 'in a state Hoprig does not know',
});
export const STORE_NAME = Object.freeze({ play: 'Google Play', apple: 'App Store' });
/** The review states that still wait for the store: Work shows them as waiting and Hoprig looks again. */
export const WAITING = Object.freeze(['sent', 'waiting', 'queued', 'in-review']);

/** Work's row of a release in review: "Google Play: shop 1.4.0 in review", "App Store: shop 1.4.0 rejected: ...". */
export function reviewRow(storeId, project, version, review) {
  const head = `${STORE_NAME[storeId]}: ${project} ${version} ${REVIEW[review.state] || REVIEW.unknown}`;
  return review.state === 'rejected' && review.reason ? `${head}: ${review.reason}` : head;
}

/** The doctor's next steps, one per missing thing. */
export const next = Object.freeze({
  idsFile: 'Write the app ids into store/store.json: { "android": { "package": "com.example.app" }, "ios": { "appId": "1234567890", "groups": ["Testers"] } }',
  playKey: 'Give Hoprig a Play key once: hoprig store key play <file>. The file is a service account key (Google Cloud, then invited in the Play Console under Users and permissions with release rights for this app) or your own Google sign-in file (gcloud auth application-default login --scopes=https://www.googleapis.com/auth/androidpublisher,https://www.googleapis.com/auth/cloud-platform)',
  playListing: 'Write the Play listing into store/android/<language>/: title.txt, short_description.txt, full_description.txt, and the notes in changelogs/default.txt (a fastlane folder is read as it is)',
  aab: 'Build the app bundle: flutter build appbundle (or name the file with --aab)',
  firstUpload: 'The first upload must be made in the Play Console once: create the app there and upload this bundle by hand to a testing track. After that every upload is Hoprig\'s',
  playInvite: 'Play refused the key for this app: in the Play Console, Users and permissions, give the service account the release rights for this app',
  testers: 'A new personal Play account needs a closed test with 12 testers for 14 days before production; then apply for production on the Play Console\'s Dashboard',
  appId: 'Create the app in App Store Connect once (Apps, the + button, New App; Apple has no API for it), then write its Apple ID into store/store.json as ios.appId',
  appleKey: 'Make an App Store Connect API key once (Users and Access, Integrations, a Team key with the App Manager role) and give it: hoprig store key apple AuthKey_<key id>.p8 --issuer <issuer id>',
  appleFound: (file, keyId) => `An App Store Connect key (ID ${keyId}) is at ${file}: give it once with hoprig store key apple ${file} --issuer <issuer id>`,
  ascPlatform: 'asc publishes no program for this computer: the Apple steps run on Linux, macOS or Windows on x64, or Linux and macOS on ARM',
  ascLater: 'asc, the App Store Connect program, is downloaded at the first Apple step and checked against its sha256',
  ipa: 'Build the .ipa on a Mac (flutter build ipa): your own, or GitHub\'s Mac runner. Hoprig never asks for an Apple ID',
  privacy: 'The App Privacy answers are given on the website once (App Store Connect, the app, App Privacy): Apple has no API for them',
  appleListing: 'Write the App Store texts into store/ios/<language>/: name.txt, subtitle.txt, description.txt, keywords.txt, release_notes.txt (a fastlane folder is read as it is)',
});

/** The three cards' lines: what the owner reads before his tap. */
export const CARD = Object.freeze({
  upload: (project, version, stores, track) => `Upload ${project} ${version} to ${stores.map((s) => STORE_NAME[s]).join(' and ')}${stores.includes('play') ? ` (Play: the ${track} testing track)` : ''}${stores.includes('apple') ? ' (App Store: TestFlight)' : ''}`,
  promote: (project, version, share) => `Put ${project} ${version} on Google Play for ${share} % of its users (production)`,
  submit: (project, version) => `Send ${project} ${version} to App Review`,
});

/** What the command says when a step is done. */
export const DONE = Object.freeze({
  playKeyService: (email) => `The Play key of the service account ${email} is kept in Hoprig's key folder.`,
  playKeyUser: 'Your Google sign-in is kept in Hoprig\'s key folder for Play.',
  appleKey: (keyId) => `The App Store Connect key ${keyId} is kept in Hoprig's key folder. You may delete the file you gave.`,
  appleKeyMoved: (keyId) => `The App Store Connect key ${keyId} that hoprig ios kept is moved to the one place hoprig ios and hoprig store share; you need not give it again.`,
  noRelease: (app) => `${app}: no release yet (hoprig store upload starts one)`,
  nothingSent: (app, version) => `${app} ${version}: nothing was sent to a review yet`,
  uploaded: (app, version, stores) => `Uploaded ${app} ${version} to ${stores.map((s) => STORE_NAME[s]).join(' and ')}. hoprig store review says what the store's review says.`,
  rebuilt: (app, version, store, from, to) => `${STORE_NAME[store]}: ${app} ${version} build ${to} is uploaded in place of build ${from}; ${store === 'play' ? 'hoprig store promote puts the new build into production again' : 'hoprig store submit sends the new build to App Review again'}.`,
  already: (app, version, store, build) => `${STORE_NAME[store]} already has ${app} ${version}${build ? ` as build ${build}` : ''}; nothing was sent.`,
  promoted: (app, version, share) => `${app} ${version} is sent to Google Play production for ${share} % of its users; Play reviews it first.`,
  submitted: (app, version) => `${app} ${version} is sent to App Review. hoprig store review says what it says; Work shows it too.`,
});
