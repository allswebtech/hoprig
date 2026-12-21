# Stores: publish an app to Google Play and the App Store

`hoprig store` puts a mobile app (Flutter, React Native or native) into Google Play and the App Store. Tools do the
work: Hoprig talks to Google Play's own API, and to Apple through `asc`, the App Store Connect program. No model is
asked anything, except for the one thing a person reads that changes with every version: the release notes.

Three steps send your app to a store, and each one waits for your yes:

1. **Upload**: to a Play testing track (internal, closed or open) and to TestFlight.
2. **Promote**: on Google Play, from testing to production, for a share of your users (1 to 100 %).
3. **Submit**: on the App Store, the version with its texts, sent to App Review.

In your own terminal the command asks you to type `yes`. In a session or a chat, Tia stages the step as a card and you
tap it. A session cannot say yes for you: in a shell that a coding tool or Hoprig started, the command refuses and
says to use the card.

## Once per app

`hoprig store doctor` in the app's folder says what is missing, one line each, with the next step and the link where
the step is on a website. What it asks for:

- **The app's ids**, in `store/store.json`:

  ```json
  { "android": { "package": "com.example.app" }, "ios": { "appId": "1234567890", "groups": ["Testers"] } }
  ```

  `appId` is the number App Store Connect shows as the app's Apple ID. `groups` are TestFlight groups that get each
  upload (none: no group).
- **A Play key**, given once: `hoprig store key play <file>`. The file is either a service account's JSON key (made in
  Google Cloud, then invited in the Play Console under Users and permissions, with the release rights for this app),
  or your own Google sign-in file (`gcloud auth application-default login` with the Android Publisher scope). Hoprig
  signs the service account's token itself; nothing else is installed.
- **An App Store Connect key**, given once: `hoprig store key apple AuthKey_<key id>.p8 --issuer <issuer id>`. Make it
  in App Store Connect under Users and Access, Integrations: a Team key with the App Manager role. If such a key is
  already where Apple's own tools keep it, the doctor names the file. `hoprig ios key` keeps the same key in the same
  place: give it once, to either command.

The keys go into Hoprig's key folder (`store/` in Hoprig's settings folder, readable by you only), beside its other key
folders, and are never printed. You may delete the file you gave.

**What only the store's website can do**, once per app (the doctor says each one):

- Google Play: create the app, and make its first upload by hand in the Play Console. Google's API changes only an app
  that has one. The doctor's line for it: "The first upload must be made in the Play Console once: create the app there
  and upload this bundle by hand to a testing track. After that every upload is Hoprig's". `hoprig store doctor
  --online` checks it with a dry edit that changes nothing.
- Google Play, a new personal account: "A new personal Play account needs a closed test with 12 testers for 14 days
  before production; then apply for production on the Play Console's Dashboard".
- App Store: create the app record (Apple has no API for it), and give the App Privacy answers.

## The listing, as files

The texts and pictures are plain files in the app's `store/` folder, with the names fastlane uses. A project that uses
fastlane already keeps its folder: `fastlane/metadata/android/` and `fastlane/metadata/` are read as they are.

Google Play, `store/android/<language>/` (for example `en-US`):

| File | What | At most |
|---|---|---|
| `title.txt` | the app's name | 30 characters |
| `short_description.txt` | one line under it | 80 |
| `full_description.txt` | the description | 4000 |
| `changelogs/default.txt` | the release notes (`changelogs/<version code>.txt` wins for that version) | 500 |
| `images/icon.png`, `images/featureGraphic.png`, `images/phoneScreenshots/` | the pictures | 8 per kind |

App Store, `store/ios/<language>/`: `name.txt` (30), `subtitle.txt` (30), `description.txt` (4000), `keywords.txt`
(100), `release_notes.txt` (What's new, 4000), `promotional_text.txt` (170), `privacy_url.txt`, `support_url.txt`,
`marketing_url.txt`. The limits are checked before anything is sent.

The texts and pictures go to Play with `hoprig store upload --listing`; to the App Store with each submit.

## A release

```
flutter build appbundle                       the bundle for Play
hoprig store upload                           both stores of store.json (--play or --apple for one)
hoprig store review                           what each store's review says now
hoprig store promote --share 10               Play: production for 10 % of the users (later --share 100)
hoprig store submit                           App Store: the version to App Review
hoprig store status                           each release, its steps, the review's last word
```

The version comes from `pubspec.yaml` (or `--version 1.4.0`). The bundle and the `.ipa` are found where Flutter
builds them (`build/app/outputs/bundle/release/app-release.aab`, `build/ios/ipa/`), or named with `--aab` and
`--ipa`.

**The `.ipa` is built on a Mac**: yours, or GitHub's Mac runner. Apple's tools build and sign only there. The upload
itself runs anywhere. Hoprig never asks for an Apple ID or its password, and never types one into a tool.

**A cut run goes on.** Each release has a file, `store/releases/<version>.json`, that says which step is done. Run the
same command again after a lost network or a closed terminal: it starts at the step it reached, and an upload that
was done is not sent again: Hoprig says the store already has that build. A rebuild of the same version with a new
build number (`version: 1.4.0+6` after `+5`) is uploaded again, and that store's later steps start again for it:
`hoprig store promote` puts the new build into production, `hoprig store submit` sends it to App Review. If Play's edit expired in between, it is made again
with its bundle. The file holds ids and
states, never a key, and you may commit it. Hoprig also keeps a journal of every step it began and ended, in its own
state folder (`store/journal.jsonl`).

## The review in Work

While a release waits for a store's review, the dashboard asks that store once every 30 minutes what it says, and
Work's Progress shows a row for it: "Google Play: shop 1.4.0" with **In review**, **Approved: release it in the store
when you want it out**, or **Rejected** with the reason. A release that went live is listed as done. Apple's reason is
App Review's own text; Google's API says only that a release was not approved, so the row says where the reason is
(the Play Console's Policy status). Nothing is asked of a store when no release waits.

## The skill

`store-release` is the method a coding session follows: the doctor first, the files, the release notes written from
the commits, and the three steps as cards. It is put into a project that has a mobile app.

## What Hoprig uses

- Google Play: the Android Publisher API v3, called by Hoprig's own small client (edits, the resumable upload, tracks,
  listings and images, the commit, the review state of a track's releases). Tested against a mock made from Google's
  discovery document of revision 20261216.
- App Store: `asc` 7.21.2 ([App-Store-Connect-CLI](https://github.com/rorkai/App-Store-Connect-CLI), open source under its own licence), downloaded
  at the first Apple step into Hoprig's tools folder from its GitHub release and checked against the sha256 Hoprig
  ships for it: Linux and macOS on x64 and ARM, Windows on x64. It gets your key by its path only, reads no stored
  sign-in of yours, and sends no usage data (its telemetry is switched off). Only the commands for these steps are
  run, never its Apple ID sign-in.

## Not built, or not proven yet

- Nothing here was run against the real stores yet: the Play side was proven against the mock of Google's discovery
  document, the Apple side against a fake `asc` that answers in the shapes of asc 7.21.2's own result types (made from
  its source, not recorded from a real account).
- App Store screenshots are not sent by Hoprig yet (Play's pictures are).
- A store account is not a row on the Connectors page yet.
