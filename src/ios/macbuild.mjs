// An iPhone build, test or publish on a Mac: this computer when it is one, or a linked Mac over the same SSH link
// (src/ios/macexec.mjs). The route is chosen by route.mjs; this file does the run and keeps it as a run of the app
// (runs.mjs), so `hoprig ios runs` and Preview's iPhone block show it as they show a run on GitHub's Mac.
//
//   macRun(dir, { job: 'build' | 'test' | 'signed', mac, team }, io) → the run's record when it ended
//     io: { now, onStep(v), asc (the store part's upload, tests give a fake), wait(ms), simulator (tests) }
//
// The source: on this Mac the folder itself; on a linked Mac the last commit of the folder, sent over the SSH link as
// a git bundle into a folder of its own there (~/.cache/hoprig-ios/<key>), so the Mac needs no access to the repository
// and two folders never write into each other. What is not committed is not built: the run says which commit it is.
//
// The signed build never asks for an Apple ID. Signing is by the App Store Connect API key the person gave once
// (signing.mjs; on a linked Mac copied into the run's folder with mode 600 and removed after), passed to
// `xcodebuild archive` and `-exportArchive` with -allowProvisioningUpdates (Xcode makes or fetches the certificate and
// the profile itself). Flutter's own `build ipa` passes no key, so a Flutter app is prepared with
// `flutter build ios --config-only` and archived by xcodebuild. Each run gets a keychain of its own (a random password,
// unlocked for the run, first in the search list and the default while it runs: over SSH the login keychain is
// locked), and the person's search list and default keychain come back after it, whatever happened. The .ipa is
// fetched into the run's folder here and handed to the upload of the store part (upload.mjs uploadIpa).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capture } from '../setup/system.mjs';
import { FIXED } from '../gitread.mjs';
import { gitHead } from '../preview/runner.mjs';
import { shq } from '../machines/ssh.mjs';
import { iosProject } from './project.mjs';
import { keyOf, runDir, saveRun } from './runs.mjs';
import { readKey } from './signing.mjs';
import { uploadIpa } from './upload.mjs';
import { makeSimulator } from './simulator.mjs';

export const WORK = '.cache/hoprig-ios'; // under the Mac user's home
export const OUT = 'build/hoprig'; // the run's own files in the app's build folder (build/ is ignored by Flutter apps)
export const BUILD_MS = 60 * 60_000;
export const SHOTS = Object.freeze([['start.png', 5_000], ['later.png', 10_000]]); // two pictures of the app, as on GitHub's Mac
export const KEYCHAIN_LOCK_S = 21_600; // the run's keychain stays unlocked for six hours at most

class MacError extends Error {
  constructor(message, detail = null) {
    super(message);
    this.detail = detail;
  }
}
const lastLine = (r) => (String(r.err || r.out || '').split('\n').map((l) => l.trim()).filter(Boolean).pop() || `exit ${r.code}`).slice(0, 200);
/** The lines of xcodebuild or flutter worth showing as the run's step. */
const STEP = /^(?:\*\* .+ \*\*|Running pod install|Building .+|Xcode build done|Archiving|Exporting|Signing|Testing|Test Suite|Executed \d+ tests?|✓ Built .+)/;

/** The ExportOptions.plist of an App Store build, signed automatically for `team` (Apple's own keys). */
export function exportOptions(team) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>signingStyle</key><string>automatic</string>
  <key>destination</key><string>export</string>
${team ? `  <key>teamID</key><string>${team}</string>\n` : ''}  <key>uploadSymbols</key><true/>
</dict>
</plist>
`;
}

/** The xcodebuild words of an archive and an export with the API key. */
export function signedWords(p, { key, team, keyPath }) {
  const container = p.kind === 'flutter' ? ['-workspace', 'ios/Runner.xcworkspace'] : [p.container.endsWith('.xcworkspace') ? '-workspace' : '-project', p.container];
  const scheme = p.kind === 'flutter' ? 'Runner' : p.schemes[0];
  const auth = ['-allowProvisioningUpdates', '-authenticationKeyPath', keyPath, '-authenticationKeyID', key.keyId, '-authenticationKeyIssuerID', key.issuerId];
  return {
    archive: ['xcodebuild', ...container, '-scheme', scheme, '-configuration', 'Release', '-destination', 'generic/platform=iOS', '-archivePath', `${OUT}/App.xcarchive`, 'archive', ...auth, ...(team ? [`DEVELOPMENT_TEAM=${team}`] : [])],
    export: ['xcodebuild', '-exportArchive', '-archivePath', `${OUT}/App.xcarchive`, '-exportPath', `${OUT}/export`, '-exportOptionsPlist', `${OUT}/ExportOptions.plist`, ...auth],
  };
}

/** The words of an unsigned build and of the build for the simulator. */
export function buildWords(p) {
  if (p.kind === 'flutter') return { build: ['flutter', 'build', 'ios', '--release', '--no-codesign'], simulator: ['flutter', 'build', 'ios', '--simulator', '--debug'], app: 'build/ios/iphonesimulator/Runner.app' };
  const container = [p.container.endsWith('.xcworkspace') ? '-workspace' : '-project', p.container];
  const s = p.schemes[0];
  return {
    build: ['xcodebuild', ...container, '-scheme', s, '-configuration', 'Release', '-destination', 'generic/platform=iOS', 'build', 'CODE_SIGNING_ALLOWED=NO'],
    simulator: ['xcodebuild', ...container, '-scheme', s, '-configuration', 'Debug', '-sdk', 'iphonesimulator', '-derivedDataPath', `${OUT}/dd`, 'build', 'CODE_SIGNING_ALLOWED=NO'],
    app: null, // found under the derived data after the build
  };
}

/**
 * The run's keychain: made, unlocked and put first; `undo()` gives back the person's search list and default keychain
 * and deletes it. The password is random for this run only; it stands on `security`'s command line for a moment.
 */
export async function runKeychain(mac, id) {
  const name = `hoprig-${id}.keychain-db`;
  const pw = crypto.randomBytes(24).toString('hex');
  const list = await mac.run(['security', 'list-keychains', '-d', 'user']);
  const before = String(list.out || '').split('\n').map((l) => l.trim().replace(/^"|"$/g, '')).filter(Boolean);
  const def = await mac.run(['security', 'default-keychain', '-d', 'user']);
  const defBefore = String(def.out || '').trim().replace(/^"|"$/g, '') || null;
  const must = async (argv) => {
    const r = await mac.run(argv);
    if (!r.ok) throw new MacError(`The run's keychain could not be made: ${lastLine(r)}.`);
  };
  const undo = async () => {
    // Each step is tried, whatever the one before did: the person's own keychains always come back.
    if (before.length) await mac.run(['security', 'list-keychains', '-d', 'user', '-s', ...before]);
    if (defBefore) await mac.run(['security', 'default-keychain', '-d', 'user', '-s', defBefore]);
    await mac.run(['security', 'delete-keychain', name]);
  };
  try {
    await must(['security', 'create-keychain', '-p', pw, name]);
    await must(['security', 'set-keychain-settings', '-lut', String(KEYCHAIN_LOCK_S), name]);
    await must(['security', 'unlock-keychain', '-p', pw, name]);
    await must(['security', 'list-keychains', '-d', 'user', '-s', name, ...before.filter((k) => !k.endsWith(name))]);
    await must(['security', 'default-keychain', '-d', 'user', '-s', name]);
  } catch (e) {
    await undo();
    throw e;
  }
  return { name, undo };
}

/** The app's source on the Mac: its folder there, and the commit it is. */
async function source(dir, mac) {
  const head = gitHead(dir);
  if (!mac.remote) return { cwd: dir, abs: dir, commit: head.commit };
  if (!head.commit) throw new MacError('This folder has no commit yet: a linked Mac builds the last commit, so commit first.');
  const bundle = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'hoprig-ios-')), 'app.bundle');
  let input = null;
  try {
    // A bundle is made by git itself with the fixed settings of gitread.mjs (no hook, no fsmonitor of the folder runs).
    const b = await capture(['git', ...FIXED.flatMap((c) => ['-c', c]), '-C', dir, 'bundle', 'create', bundle, 'HEAD'], { timeout: 120_000 });
    if (!b.ok) throw new MacError(`git could not pack the last commit: ${(b.stderr || '').trim().split('\n').pop()}`.slice(0, 220));
    const at = `${WORK}/${keyOf(dir)}`;
    const script = `mkdir -p ${shq(at)} && cd ${shq(at)} && { test -d .git || git init -q; } && cat > .hoprig.bundle && git fetch -q .hoprig.bundle HEAD && git checkout -q --force FETCH_HEAD && git clean -fdq && rm -f .hoprig.bundle && pwd`;
    input = fs.createReadStream(bundle);
    const r = await mac.run(['sh', '-c', script], { input, timeoutMs: 10 * 60_000 });
    if (!r.ok) throw new MacError(`The app could not be put on ${mac.label}: ${lastLine(r)}.`);
    const abs = String(r.out).trim().split('\n').pop() || at;
    return { cwd: at, abs, commit: head.commit };
  } finally {
    // A Mac that ended before it read the whole bundle leaves the file open: closed first, so the folder goes on
    // Windows too (it keeps a folder whose file is still open) and no handle is left behind on any system.
    if (input) await new Promise((resolve) => input.close(() => resolve()));
    fs.rmSync(path.dirname(bundle), { recursive: true, force: true });
  }
}

/** The run. */
export async function macRun(dir, { job, mac, team = null } = {}, io = {}) {
  const now = io.now || Date.now;
  const wait = io.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const p = iosProject(dir);
  if (!p.kind) throw new MacError(p.why);
  if (p.kind === 'xcode' && !p.schemes.length) throw new MacError('The Xcode project has no shared scheme.');
  const id = now();
  let rec = saveRun(dir, { id, job, runner: mac.label, ref: gitHead(dir).branch, state: 'running', conclusion: null, step: 'Starting', url: null, startedAt: now(), endedAt: null, files: [], why: null, detail: null });
  const step = (s) => {
    rec = saveRun(dir, { id, step: s });
    if (io.onStep) io.onStep({ step: s });
  };
  const ended = (conclusion, why = null, detail = null) => saveRun(dir, { id, state: 'done', conclusion, step: null, why, detail, endedAt: now(), files: rec.files || [] });
  const tail = [];
  const lines = (l) => {
    tail.push(l);
    if (tail.length > 40) tail.shift();
    if (STEP.test(l.trim())) step(l.trim().slice(0, 120));
  };
  const out = runDir(dir, id);
  const cleanups = [];
  try {
    const x = await mac.run(['xcodebuild', '-version']);
    if (!x.ok) throw new MacError(`${mac.label === 'this Mac' ? 'This Mac' : mac.label} has no Xcode yet: Set up this computer there, its iPhone kit.`);
    step(mac.remote ? `Sending the last commit to ${mac.label}` : 'Building on this Mac');
    const src = await source(dir, mac);
    const at = (argv, o = {}) => mac.run(argv, { cwd: src.cwd, timeoutMs: BUILD_MS, onLine: lines, ...o });
    const must = async (argv, what) => {
      const r = await at(argv);
      if (!r.ok) throw new MacError(r.timedOut ? `${what}: it did not end within an hour.` : `${what}: ${lastLine(r)}.`, tail.slice(-12).join('\n'));
      return r;
    };
    const words = buildWords(p);
    if (job === 'build') {
      step('Building');
      await must(words.build, 'The build failed');
      return ended('success');
    }
    if (job === 'test') {
      const sim = io.simulator || makeSimulator({ mac });
      const sid = `run-${id}`;
      step('Starting the iPhone simulator');
      await sim.start(sid);
      await sim.booting();
      const st = sim.status(sid);
      if (st.state !== 'ready') throw new MacError(st.error || 'The iPhone simulator did not start.');
      step('Building for the simulator');
      await must(words.simulator, 'The build for the simulator failed');
      let app = words.app ? `${src.abs}/${words.app}` : null;
      if (!app) {
        const f = await at(['sh', '-c', `ls -d ${shq(`${OUT}/dd/Build/Products/Debug-iphonesimulator`)}/*.app | head -n 1`]);
        app = String(f.out).trim() ? `${src.abs}/${String(f.out).trim()}` : null;
        if (!app) throw new MacError('The build for the simulator made no app.');
      }
      if (p.kind === 'flutter' && fs.existsSync(path.join(dir, 'integration_test'))) {
        step('The app\'s integration tests');
        await must(['flutter', 'test', 'integration_test', '-d', st.serial], 'The integration tests failed');
      }
      step('Starting the app on the simulator');
      await sim.install(sid, app);
      const bid = await at(['plutil', '-extract', 'CFBundleIdentifier', 'raw', '-o', '-', `${app}/Info.plist`]);
      const bundleId = String(bid.out).trim();
      if (!bid.ok || !/^[A-Za-z0-9.-]{1,200}$/.test(bundleId)) throw new MacError('The app\'s bundle id could not be read.');
      await sim.launch(sid, bundleId);
      fs.mkdirSync(out, { recursive: true, mode: 0o700 });
      const files = [];
      for (const [name, ms] of SHOTS) {
        await wait(ms);
        fs.writeFileSync(path.join(out, name), await sim.shot(sid), { mode: 0o600 });
        files.push(name);
      }
      rec = saveRun(dir, { id, files });
      await sim.stop(sid);
      return ended('success');
    }
    // The signed build.
    const key = readKey();
    if (!key) throw new MacError('No App Store Connect API key is given: hoprig ios key <AuthKey_<key id>.p8> --issuer <issuer id>.');
    const teamId = team || p.team || null;
    let keyPath = key.file;
    if (mac.remote) {
      keyPath = `${src.abs}/.hoprig/AuthKey_${key.keyId}.p8`;
      const put = await at(['sh', '-c', `umask 077 && mkdir -p .hoprig && cat > ${shq(`.hoprig/AuthKey_${key.keyId}.p8`)}`], { input: Buffer.from(key.p8) });
      cleanups.push(() => at(['rm', '-f', `.hoprig/AuthKey_${key.keyId}.p8`]));
      if (!put.ok) throw new MacError(`The API key could not be put on ${mac.label}: ${lastLine(put)}.`);
    }
    step('A keychain for this run');
    const kc = await runKeychain(mac, id);
    cleanups.unshift(kc.undo);
    if (p.kind === 'flutter') {
      step('Preparing the Flutter app');
      await must(['flutter', 'build', 'ios', '--release', '--config-only'], 'Flutter could not prepare the app');
    }
    const plist = await at(['sh', '-c', `mkdir -p ${OUT} && cat > ${OUT}/ExportOptions.plist`], { input: Buffer.from(exportOptions(teamId)) });
    if (!plist.ok) throw new MacError(`The export options could not be written: ${lastLine(plist)}.`);
    const w = signedWords(p, { key, team: teamId, keyPath });
    step('Archiving, signed with your API key');
    await must(w.archive, 'The archive failed');
    step('Exporting the App Store build');
    await must(w.export, 'The export failed');
    const found = await at(['sh', '-c', `ls ${OUT}/export/*.ipa | head -n 1`]);
    const ipaThere = String(found.out).trim();
    if (!ipaThere) throw new MacError('The export made no .ipa.');
    fs.mkdirSync(out, { recursive: true, mode: 0o700 });
    const name = path.basename(ipaThere).replace(/[^A-Za-z0-9._-]/g, '_');
    const local = path.join(out, name);
    if (mac.remote) {
      const got = await mac.run(['cat', ipaThere], { cwd: src.cwd, timeoutMs: 30 * 60_000, toFile: local });
      if (!got.ok) throw new MacError(`The .ipa could not be fetched from ${mac.label}: ${lastLine(got)}.`);
    } else fs.copyFileSync(path.join(src.abs, ipaThere), local);
    rec = saveRun(dir, { id, files: [name] });
    step('Uploading to App Store Connect');
    const u = await uploadIpa({ ipa: local, key, root: dir }, { asc: io.asc });
    saveRun(dir, { id, upload: u });
    return ended(u.ok ? 'success' : 'failure', u.ok ? null : u.line, u.detail || null);
  } catch (e) {
    if (!(e instanceof MacError)) {
      // Not one of the run's own refusals (a file that cannot be written, a fault): the record still ends with its words,
      // or it says running until the iPhone block calls it cut by a restart of the dashboard.
      try {
        ended('failure', `The run stopped: ${String((e && e.message) || e).slice(0, 200)}`);
      } catch {
        /* the record cannot be written either */
      }
      throw e;
    }
    return ended('failure', e.message, e.detail);
  } finally {
    for (const c of cleanups) await Promise.resolve().then(c).catch(() => {});
  }
}

export { MacError };
