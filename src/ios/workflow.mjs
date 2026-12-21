// The workflow `hoprig ios` writes into the app's repository (on his yes) and starts on GitHub's Mac through his own
// `gh` sign-in: an unsigned build, the Simulator tests with pictures and a short video, or an App Store build signed
// with his App Store Connect API key. One file, one job, the job and the runner chosen by inputs, so a run never needs
// a change of the file. Flutter first; a plain Xcode project by its container and scheme.
//
// Safe by construction: every action is pinned by its commit (PINS, read from each action's release on 20 Dec 2026);
// inputs reach the scripts only through env (never `${{ }}` inside a script); the token may only read; the checkout
// keeps no credentials; the API key lives in a file of the runner's temporary folder and a keychain made for the run,
// both removed at the end whatever happened.
//
//   workflowText()        the file's text
//   workflowState(dir)    'none' | 'ours' (Hoprig's text, this template) | 'changed' (another text: never written over)
//   writeWorkflow(dir)    → { rel, wrote } or { error }
import fs from 'node:fs';
import path from 'node:path';

export const WORKFLOW_NAME = 'hoprig-ios.yml';
export const WORKFLOW_REL = `.github/workflows/${WORKFLOW_NAME}`;
/** GitHub's runner label with the newest Xcode (actions/runner-images README, 20 Dec 2026: Xcode 27.0 to 27.3, 27.1 the default). */
export const RUNNER = 'xcode-27';
export const JOBS = Object.freeze(['build', 'test', 'signed']);
/** The secrets the signed job reads; `hoprig ios publish` sets them from the key folder through his gh. */
export const SECRETS = Object.freeze({ key: 'HOPRIG_ASC_KEY', keyId: 'HOPRIG_ASC_KEY_ID', issuer: 'HOPRIG_ASC_ISSUER_ID' });
/** The artifact of a run: one per job, kept on GitHub for RETENTION days (a signed build for one: Hoprig deletes it once fetched). */
export const artifactName = (job) => `hoprig-ios-${job}`;

/** The actions, each pinned by the commit of its release (gh api repos/<action>/releases/latest, 20 Dec 2026). */
export const PINS = Object.freeze({
  checkout: { uses: 'actions/checkout', sha: '3d3c42e5aac5ba805825da76410c181273ba90b1', tag: 'v7.0.1' },
  flutter: { uses: 'subosito/flutter-action', sha: '65e5822761c45b7f5db6a348c78e39e77e3ff2dc', tag: 'v2.24.0' },
  upload: { uses: 'actions/upload-artifact', sha: 'cf430e030ddbb5b0abf93d22962f4752f3646cd9', tag: 'v7.0.2' },
});
const pin = (p) => `${p.uses}@${p.sha} # ${p.tag}`;
export const TEMPLATE = 1;
const HEAD = `# Written by Hoprig (template ${TEMPLATE}): an iPhone build and Simulator test on GitHub's Mac.`;

// The scripts the steps run (bash 3.2 on GitHub's macOS image: no arrays of the newer bash). Each reads only env.
//
// The test job starts the simulator only after the work that needs none: the first start of a simulator keeps GitHub's
// Mac (3 cores, 7 GB) busy for minutes (run 50668415750 of 20 Dec 2026: load 15 before it, over 700 five minutes after,
// memory full), and a build or a test run beside it crawled to the job's limit, where GitHub kept no log. Each step of
// the job has its own limit under the job's, so a step that hangs ends as a failed step and the log and the files are
// still saved; the simulator is stopped before that. Measured on that Mac (runs 50676883514 and 50676889377), with
// the step's limit in brackets: the app 2 minutes (15), the simulator 2.5 (8), an integration_test 10.3, as its build
// runs beside the simulator's start (20), the pictures 2 (8).
const TEST = String.raw`set +e
set -o pipefail
mkdir -p "$OUT"
if [ "$KIND" = flutter ] && [ ! -d integration_test ]; then
  if [ -d test ]; then flutter test 2>&1 | tee "$OUT/test.log"; RC=$?; else RC=none; fi
  echo "TESTS=$RC" >> "$GITHUB_ENV"
fi`;

const SIMAPP = String.raw`set -eu
if [ "$KIND" = flutter ]; then
  flutter build ios --simulator --debug
  APP=build/ios/iphonesimulator/Runner.app
else
  if [ "$(echo "$CONTAINER" | sed 's/.*\.//')" = xcworkspace ]; then FLAG=-workspace; else FLAG=-project; fi
  xcodebuild "$FLAG" "$CONTAINER" -scheme "$SCHEME" -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath build/hoprig CODE_SIGNING_ALLOWED=NO build
  APP=$(ls -d build/hoprig/Build/Products/*-iphonesimulator/*.app | head -n 1)
fi
mkdir -p "$RUNNER_TEMP/hoprig-app"
ditto "$APP" "$RUNNER_TEMP/hoprig-app/$(basename "$APP")"
echo "APP=$RUNNER_TEMP/hoprig-app/$(basename "$APP")" >> "$GITHUB_ENV"`;

// An iPhone of the newest plain iOS runtime (not a one-device runtime such as iOS-27-2-iPhone19-4), iPhone 17 when it
// has one. Run 50673274281 (20 Dec 2026), each started with nothing else running: the iPhone 17 of iOS 27.0, the first
// one simctl lists, still crawled 29 minutes after its start; the one of iOS 27.2, Xcode 27.1's own, was calm after 10.
const SIM = String.raw`set -eu
UDID=$(xcrun simctl list devices available -j | jq -r '[.devices | to_entries[] | select(.key | test("iOS-[0-9]+-[0-9]+$")) | (.key | capture("iOS-(?<a>[0-9]+)-(?<b>[0-9]+)$") | [(.a | tonumber), (.b | tonumber)]) as $v | .value[] | select(.name | startswith("iPhone")) | {udid, name, v: $v}] | sort_by(.v | map(-.)) | (first // {}).v as $top | map(select(.v == $top)) | (map(select(.name == "iPhone 17")) + .) | first | .udid // empty')
if [ -z "$UDID" ]; then echo "No iPhone simulator on this runner."; exit 1; fi
NAME=$(xcrun simctl list devices -j | jq -r --arg u "$UDID" '[.devices[][] | select(.udid == $u)] | first | .name')
xcrun simctl boot "$UDID" || true
xcrun simctl bootstatus "$UDID" -b
echo "UDID=$UDID" >> "$GITHUB_ENV"
echo "SIM_NAME=$NAME" >> "$GITHUB_ENV"`;

// The tests that need the simulator: a Flutter app's integration_test, a plain Xcode project's scheme. Their app is
// built already, so only the tests are built beside the simulator's start. While that start still loads the Mac,
// flutter's own log stream can miss the line in which the app gives its VM service (run 50694365163: the app wrote it,
// the simulator's log has it, the Mac's load about 640), and flutter then waits with no limit of its own and prints
// "Error waiting for a debug connection: The log reader failed unexpectedly" only once it is ended (runs 50678955026,
// 50687754616, 50691629251). When no test has started 2 minutes after the build (in the tries that got the line the
// first test started 9 and 32 s after it, runs 50694365163 and 50694370373), or flutter prints that line, the try is
// ended, the app it started is ended too (still running, it kept the next try waiting: run 50683109527), and the
// tests run again, three tries at most: the Mac calms down as the minutes pass (a try at a load of about 260 got the
// line). Nothing is waited for when it does not happen, and a test that fails is not tried again. A try that was
// ended is a failed try whatever flutter ended with: its children are ended first, and flutter may then end with 0.
// A plain Xcode scheme's tests run on the booted phone itself: Xcode marks new test targets parallelizable, and then
// xcodebuild boots a clone of the phone per target (run 50706139367: two more first boots, 536 s for two tests, and the
// next `simctl install` failed with `CoreSimulatorService: Connection interrupted`).
// The test line is looked for by a grep that reads to the end, never `grep -q`: under pipefail its early exit ended
// the grep before it by SIGPIPE once the log passed about 9 KB, and a test that had started read as none (last review
// of 0.5.0). The 2 minutes count again from each look that finds none.
const SIMTEST = String.raw`set +e
set -o pipefail
mkdir -p "$OUT"
if [ "$KIND" = flutter ]; then
  if [ -d integration_test ]; then
    LOST='The log reader failed unexpectedly'
    BID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist" 2>/dev/null)
    for TRY in 1 2 3; do
      L="$OUT/test-$TRY.log"
      flutter test integration_test -d "$UDID" -r expanded > "$L" 2>&1 &
      PID=$!
      SILENT=''; T0=''
      while kill -0 "$PID" 2>/dev/null && ! grep -q "$LOST" "$L"; do
        if grep -q 'Xcode build done' "$L" && ! sed '1,/Xcode build done/d' "$L" | grep -v ': loading ' | grep -E '^[0-9]+:[0-9]+ \+[0-9]+' > /dev/null; then
          [ -n "$T0" ] || T0=$SECONDS
          if [ $((SECONDS - T0)) -gt 120 ]; then SILENT=yes; break; fi
        else
          T0=''
        fi
        sleep 2
      done
      if kill -0 "$PID" 2>/dev/null; then pkill -TERM -P "$PID"; kill -TERM "$PID"; sleep 2; pkill -KILL -P "$PID"; kill -KILL "$PID" 2>/dev/null; fi
      wait "$PID"; RC=$?
      if [ "$RC" = 0 ] && { [ -n "$SILENT" ] || grep -q "$LOST" "$L"; }; then RC=1; fi
      tee -a "$OUT/test.log" < "$L"
      if [ "$TRY" = 3 ] || { [ -z "$SILENT" ] && ! grep -q "$LOST" "$L"; }; then break; fi
      echo "Flutter got no debug connection from the app on the simulator (try $TRY of 3); trying again."
      xcrun simctl terminate "$UDID" "$BID" > /dev/null 2>&1
    done
    echo "TESTS=$RC" >> "$GITHUB_ENV"
  fi
else
  if [ "$(echo "$CONTAINER" | sed 's/.*\.//')" = xcworkspace ]; then FLAG=-workspace; else FLAG=-project; fi
  xcodebuild "$FLAG" "$CONTAINER" -scheme "$SCHEME" -destination "id=$UDID" -parallel-testing-enabled NO -derivedDataPath build/hoprig CODE_SIGNING_ALLOWED=NO test 2>&1 | tee "$OUT/test.log"; RC=$?
  echo "TESTS=$RC" >> "$GITHUB_ENV"
fi`;

// The app built before the tests (its copy: integration_test builds the same folder again with its own entry point).
const PICTURES = String.raw`set -eu
BID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")
xcrun simctl install "$UDID" "$APP"
xcrun simctl io "$UDID" recordVideo --codec=h264 --force "$OUT/video.mp4" &
REC=$!
sleep 2
xcrun simctl launch "$UDID" "$BID"
sleep 8
xcrun simctl io "$UDID" screenshot "$OUT/screen-1.png"
sleep 4
xcrun simctl io "$UDID" screenshot "$OUT/screen-2.png"
kill -INT "$REC"
wait "$REC" || true`;

const SIMSTOP = String.raw`if [ -n "\${UDID:-}" ]; then xcrun simctl shutdown "$UDID" || true; fi`.replace('\\${', '${');

const BUILD = String.raw`set -eu
mkdir -p "$OUT"
if [ "$KIND" = flutter ]; then
  flutter build ios --release --no-codesign
  APP=build/ios/iphoneos/Runner.app
else
  if [ "$(echo "$CONTAINER" | sed 's/.*\.//')" = xcworkspace ]; then FLAG=-workspace; else FLAG=-project; fi
  xcodebuild "$FLAG" "$CONTAINER" -scheme "$SCHEME" -sdk iphoneos -configuration Release -derivedDataPath build/hoprig CODE_SIGNING_ALLOWED=NO build
  APP=$(ls -d build/hoprig/Build/Products/Release-iphoneos/*.app | head -n 1)
fi
ditto -c -k --keepParent "$APP" "$OUT/app-unsigned.zip"`;

// The signed job: a keychain made for this run only (the runner's login keychain is never used), the API key as a
// file of the runner's temporary folder, Xcode's own automatic signing through the key (it makes or fetches the
// certificate and the profile by the App Store Connect API), archive, then export as an App Store build.
const KEYCHAIN = String.raw`set -eu
umask 077
KEY="$RUNNER_TEMP/hoprig-asc.p8"
printf '%s\n' "$ASC_KEY" > "$KEY"
KC="$RUNNER_TEMP/hoprig-$GITHUB_RUN_ID.keychain-db"
PW=$(openssl rand -hex 24)
security create-keychain -p "$PW" "$KC"
security set-keychain-settings -lut 21600 "$KC"
security unlock-keychain -p "$PW" "$KC"
security list-keychains -d user -s "$KC" $(security list-keychains -d user | sed 's/"//g')
security default-keychain -s "$KC"
echo "KEY=$KEY" >> "$GITHUB_ENV"
echo "KC=$KC" >> "$GITHUB_ENV"`;

const SIGNED = String.raw`set -eu
mkdir -p "$OUT"
AUTH="-allowProvisioningUpdates -authenticationKeyPath $KEY -authenticationKeyID $ASC_KEY_ID -authenticationKeyIssuerID $ASC_ISSUER_ID"
TEAMSET=""
if [ -n "$TEAM" ]; then TEAMSET="DEVELOPMENT_TEAM=$TEAM"; fi
if [ "$KIND" = flutter ]; then
  flutter build ios --release --config-only --no-codesign
  FLAG=-workspace; CONTAINER=ios/Runner.xcworkspace; SCHEME=Runner
else
  if [ "$(echo "$CONTAINER" | sed 's/.*\.//')" = xcworkspace ]; then FLAG=-workspace; else FLAG=-project; fi
fi
xcodebuild "$FLAG" "$CONTAINER" -scheme "$SCHEME" -configuration Release -sdk iphoneos -destination generic/platform=iOS -archivePath "$RUNNER_TEMP/app.xcarchive" CODE_SIGN_STYLE=Automatic $TEAMSET $AUTH archive
P="$RUNNER_TEMP/export.plist"
/usr/libexec/PlistBuddy -c 'Add :method string app-store-connect' -c 'Add :destination string export' -c 'Add :signingStyle string automatic' "$P"
if [ -n "$TEAM" ]; then /usr/libexec/PlistBuddy -c "Add :teamID string $TEAM" "$P"; fi
xcodebuild -exportArchive -archivePath "$RUNNER_TEMP/app.xcarchive" -exportPath "$OUT" -exportOptionsPlist "$P" $AUTH`;

const CLEAN = String.raw`if [ -n "\${KC:-}" ]; then security delete-keychain "$KC" || true; fi
rm -f "$RUNNER_TEMP/hoprig-asc.p8"`.replace('\\${', '${');

const RESULT = String.raw`mkdir -p "$OUT"
XC=$(xcodebuild -version | head -n 1)
printf '{"job":"%s","kind":"%s","xcode":"%s","simulator":"%s","tests":"%s"}\n' "$JOB" "$KIND" "$XC" "\${SIM_NAME:-}" "\${TESTS:-}" > "$OUT/result.json"
if [ "\${TESTS:-0}" != 0 ] && [ "\${TESTS:-0}" != none ]; then echo "The tests failed (see test.log)."; exit 1; fi`.replaceAll('\\${', '${');

const block = (text, pad) => text.split('\n').map((l) => (l ? pad + l : '')).join('\n');
const run = (name, script, { cond = null, env = null, limit = null } = {}) => [
  `      - name: ${name}`,
  ...(cond ? [`        if: ${cond}`] : []),
  ...(limit ? [`        timeout-minutes: ${limit}`] : []),
  ...(env ? ['        env:', ...Object.entries(env).map(([k, v]) => `          ${k}: ${v}`)] : []),
  '        run: |',
  block(script, '          '),
].join('\n');

/** The workflow's text: the same for every app, the app's own facts come as inputs at each start. */
export function workflowText() {
  return `${HEAD}
# Started by hoprig ios (build, test, publish) or by hand from the Actions tab. Hoprig never writes over a changed copy.
name: Hoprig iOS
on:
  workflow_dispatch:
    inputs:
      job:
        description: build (unsigned), test (Simulator tests, pictures, a video) or signed (an App Store build)
        type: choice
        options: [build, test, signed]
        default: test
      runner:
        description: the runner label, or a JSON list of labels
        default: ${RUNNER}
      kind:
        description: flutter, or xcode for a plain Xcode project
        type: choice
        options: [flutter, xcode]
        default: flutter
      container:
        description: a plain Xcode project, its .xcworkspace or .xcodeproj
        default: ''
      scheme:
        description: a plain Xcode project, its scheme
        default: ''
      team:
        description: the Apple team id for a signed build
        default: ''
permissions:
  contents: read
concurrency:
  group: hoprig-ios-\${{ github.ref }}-\${{ inputs.job }}
jobs:
  ios:
    runs-on: \${{ startsWith(inputs.runner, '[') && fromJSON(inputs.runner) || inputs.runner }}
    timeout-minutes: 60
    env:
      JOB: \${{ inputs.job }}
      KIND: \${{ inputs.kind }}
      CONTAINER: \${{ inputs.container }}
      SCHEME: \${{ inputs.scheme }}
      TEAM: \${{ inputs.team }}
      OUT: \${{ github.workspace }}/hoprig-out
    steps:
      - uses: ${pin(PINS.checkout)}
        with:
          persist-credentials: false
      - if: inputs.kind == 'flutter'
        uses: ${pin(PINS.flutter)}
        with:
          channel: stable
          cache: true
${run('Tests', TEST, { cond: "inputs.job == 'test'", limit: 15 })}
${run('App for the simulator', SIMAPP, { cond: "inputs.job == 'test'", limit: 15 })}
${run('Simulator', SIM, { cond: "inputs.job == 'test'", limit: 8 })}
${run('Tests on the simulator', SIMTEST, { cond: "inputs.job == 'test'", limit: 20 })}
${run('Pictures and a video', PICTURES, { cond: "inputs.job == 'test'", limit: 8 })}
${run('Stop the simulator', SIMSTOP, { cond: "always() && inputs.job == 'test'", limit: 3 })}
${run('Unsigned build', BUILD, { cond: "inputs.job == 'build'" })}
${run('Keychain for this run', KEYCHAIN, { cond: "inputs.job == 'signed'", env: { ASC_KEY: `\${{ secrets.${SECRETS.key} }}` } })}
${run('Signed build', SIGNED, { cond: "inputs.job == 'signed'", env: { ASC_KEY_ID: `\${{ secrets.${SECRETS.keyId} }}`, ASC_ISSUER_ID: `\${{ secrets.${SECRETS.issuer} }}` } })}
${run('Remove the keychain and the key', CLEAN, { cond: "always() && inputs.job == 'signed'" })}
${run('Result', RESULT, { cond: 'always()', limit: 2 })}
      - if: always()
        uses: ${pin(PINS.upload)}
        with:
          name: hoprig-ios-\${{ inputs.job }}
          path: hoprig-out
          retention-days: \${{ inputs.job == 'signed' && 1 || 7 }}
          if-no-files-found: ignore
`;
}

const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};

/** Is the app's copy there, Hoprig's own text of this template, or another text (changed by him, or older)? */
export function workflowState(dir) {
  const t = readText(path.join(dir, ...WORKFLOW_REL.split('/')));
  if (t === null) return 'none';
  return t.replace(/\r\n/g, '\n') === workflowText() ? 'ours' : 'changed';
}

/** Write the file (his yes). A copy with another text is his: it is never written over. */
export function writeWorkflow(dir) {
  const st = workflowState(dir);
  if (st === 'ours') return { rel: WORKFLOW_REL, wrote: false };
  if (st === 'changed') return { error: `${WORKFLOW_REL} is there with another text; Hoprig leaves it as it is. Remove it to have Hoprig write its own again.` };
  const gh = path.join(dir, '.github');
  for (const d of [gh, path.join(gh, 'workflows')]) {
    try {
      if (fs.lstatSync(d).isSymbolicLink()) return { error: `${path.relative(dir, d)} is a link; Hoprig writes nothing through it.` };
    } catch {
      /* made below */
    }
  }
  const file = path.join(dir, ...WORKFLOW_REL.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, workflowText());
  return { rel: WORKFLOW_REL, wrote: true };
}
