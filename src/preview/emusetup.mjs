// Set up the Android emulator on the owner's press, and Remove it again (design B, ADDENDUM 2, part 2; build list row
// 17). What it installs, exactly, into the Android SDK folder PC setup uses (its Android kit's place, or the SDK found
// and used where it is): the `emulator`, `platform-tools` and ONE system image for this processor (Google APIs, no Play
// Store, smaller), each only when it is not there; then one phone of Hoprig's own (`hoprig-phone`, a common phone
// size). A phone or an emulator that is there already is used as it is, never changed.
//
//   const s = makeEmuSetup({ sdk, arch, env, stopEmulator })
//   s.view()          -> { state, parts, commands, place, licences, seen, line, why, tail, own }
//                        state: 'none' (nothing asked) | 'reading' (the licences are read) | 'asking' (shown: his yes is
//                        awaited) | 'running' | 'done' | 'failed' | 'removing'
//   await s.prepare() -> reads the licences that wait (sdkmanager --licenses, answering No to each): nothing is installed
//   await s.run(seen) -> his yes for exactly the licences shown (seen: their hash): the job runs (licences answered Yes
//                        only for the ones shown; install; the phone)
//   await s.cancel()  -> a job that runs ends with its process group
//   await s.remove()  -> takes away only what Hoprig put there (its record): the phone, then the parts it installed
//   await s.close()   -> Hoprig's stop: the program that runs ends with its group, and what it put there is recorded
//
// Every program is the SDK's own (sdkmanager, avdmanager from cmdline-tools/latest/bin), started with an array of words,
// the dashboard's secrets taken out of the environment, in a process group of its own. Licences are answered only in
// run(), only with Yes for a text whose hash he saw.
import { spawn as realSpawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sdkManagerAt } from '../pcsetup/devplaces.mjs';
import { withoutSecrets } from '../secretenv.mjs';
import { showWords } from '../ship/project.mjs';
import { OWN_AVD, avdHome } from './emulator.mjs';
import { markDir } from './store.mjs';

export const IMAGE_API = 37; // the design's phone: "Android 37 emulator, 412 × 915"
export const DEVICE = 'pixel_6'; // 1080 × 2400 at 420 dpi: about 411 × 914 points, the design's common phone size
export const ABI = { x64: 'x86_64', arm64: 'arm64-v8a' };
export const imageFor = (arch) => `system-images;android-${IMAGE_API};google_apis;${ABI[arch] || 'x86_64'}`;
export const SIZE_WORDS = 'about 2 GB to download, 7 GB on disk, about 10 min';
export const INSTALL_MINUTES = 60;
const TAIL = 30;
const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });

export const recordFile = () => path.join(markDir(), 'emulator-setup.json');

/** The licence blocks of `sdkmanager --licenses` output: [{ name, text }] (the dashes and the prompt left out). */
export function licenceBlocks(out) {
  const blocks = [];
  const re = /^\s*\d+\/\d+: License ([A-Za-z0-9._-]+):\s*$/gm;
  const heads = [...String(out).matchAll(re)];
  heads.forEach((m, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : out.length;
    const body = out.slice(m.index + m[0].length, end).split(/\r?\n/).filter((l) => !/^-{5,}\s*$/.test(l.trim()) && !/Accept\? \(y\/N\)/.test(l)).join('\n').trim();
    blocks.push({ name: m[1], text: body });
  });
  return blocks;
}
const hashOf = (b) => crypto.createHash('sha256').update(`${b.name}\n${b.text}`).digest('hex');
/** One hash for the licences as shown. */
export const seenOf = (blocks) => crypto.createHash('sha256').update(blocks.map(hashOf).join('\n')).digest('hex').slice(0, 32);

/** The last line with words in it, without the progress bar's drawing ("45% Downloading emulator..."). */
export function progressOf(text) {
  const lines = String(text).split(/[\r\n]+/).map((l) => l.replace(/\[[=\s>]*\]\s*/, '').trim()).filter((l) => /[A-Za-z]{2}/.test(l));
  return (lines.at(-1) || '').slice(0, 140);
}

/** The one plain line for a step that failed, from its output. */
export function stepWhy(step, out) {
  if (/JAVA_HOME|java: not found|No Java|Unable to locate a Java/i.test(out)) return 'sdkmanager needs Java, and none was found. Android Studio brings its own; PC setup shows where Java is.';
  if (/not accepted|licen[cs]e/i.test(out) && step === 'install') return 'A licence was not accepted, so nothing was installed.';
  if (/UnknownHost|Failed to (download|fetch)|Connection refused|timed out|network/i.test(out)) return 'The download failed: check the internet connection, then press Set up again.';
  if (/No space left/i.test(out)) return 'The disk is full. Free some space, then press Set up again.';
  const last = String(out).split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).at(-1) || '';
  return `${step === 'phone' ? 'The phone could not be made' : step === 'remove' ? 'It could not be removed' : 'The set-up stopped'}${last ? `: ${last.slice(0, 160).replace(/\.$/, '')}` : ''}.`;
}

/**
 * o: { sdk() (the SDK folder, or null; may be a promise), arch, env(), home, spawn, stopEmulator() (the emulator goes
 * before Remove), now() }
 */
export function makeEmuSetup(o = {}) {
  const spawn = o.spawn || realSpawn;
  const env = o.env || (() => process.env);
  const home = o.home || os.homedir();
  const arch = o.arch || process.arch;
  const now = o.now || Date.now;
  const sdkOf = o.sdk || (async () => {
    const { detectAndroidSdk } = await import('../pcsetup/devplaces.mjs');
    const { sysFacts } = await import('../pcsetup/detect.mjs');
    const a = await detectAndroidSdk(await sysFacts());
    return a.state === 'ok' ? a.sdk : null;
  });
  let st = { state: 'none' };
  let child = null;
  let sdk = null;
  let jobPlan = null; // the plan of the job that runs: what was missing when it began

  const tools = (s) => ({ sdkmanager: sdkManagerAt(s), avdmanager: path.join(path.dirname(sdkManagerAt(s)), 'avdmanager') });
  const childEnv = (s) => ({ ...withoutSecrets(env()), ANDROID_HOME: s, ANDROID_SDK_ROOT: s });
  const avds = () => avdHome(env(), home);
  const readRecord = () => {
    try {
      const r = JSON.parse(fs.readFileSync(recordFile(), 'utf8'));
      return { parts: Array.isArray(r.parts) ? r.parts.filter((p) => typeof p === 'string') : [], avd: typeof r.avd === 'string' ? r.avd : null };
    } catch {
      return { parts: [], avd: null };
    }
  };
  const writeRecord = (r) => {
    fs.mkdirSync(path.dirname(recordFile()), { recursive: true, mode: 0o700 });
    fs.writeFileSync(recordFile(), `${JSON.stringify(r)}\n`, { mode: 0o600 });
  };
  const partDir = (s, p) => path.join(s, ...p.split(';'));
  /** A system image for this processor that is here already (its package words), or null. */
  const imageHere = (s) => {
    const abi = ABI[arch];
    const root = path.join(s, 'system-images');
    let apis = [];
    try {
      apis = fs.readdirSync(root).sort().reverse();
    } catch { /* none */ }
    for (const api of apis) {
      let tags = [];
      try {
        tags = fs.readdirSync(path.join(root, api));
      } catch { /* not a folder */ }
      for (const tag of tags) if (fs.existsSync(path.join(root, api, tag, abi))) return `system-images;${api};${tag};${abi}`;
    }
    return null;
  };
  const phoneHere = () => {
    try {
      return fs.readdirSync(avds()).some((n) => /\.ini$/.test(n));
    } catch {
      return false;
    }
  };
  /** What a set-up would do on this SDK: the parts to install, the image, whether a phone is to be made. */
  const plan = (s) => {
    const image = imageHere(s) || imageFor(arch);
    const missing = [];
    if (!fs.existsSync(path.join(s, 'emulator', 'emulator'))) missing.push('emulator');
    if (!fs.existsSync(path.join(s, 'platform-tools', 'adb'))) missing.push('platform-tools');
    if (!fs.existsSync(partDir(s, image))) missing.push(image);
    return { image, missing, phone: !phoneHere() };
  };
  const tilde = (p) => (p === home || p.startsWith(`${home}${path.sep}`) ? `~${p.slice(home.length)}` : p);
  const commandsOf = (s, p) => {
    const t = tools(s);
    const out = [];
    if (p.missing.length) {
      out.push(`${showWords([tilde(t.sdkmanager), `--sdk_root=${tilde(s)}`, '--licenses'])}   (Yes only to the licences shown here)`);
      out.push(showWords([tilde(t.sdkmanager), `--sdk_root=${tilde(s)}`, '--install', ...p.missing]));
    }
    if (p.phone) out.push(showWords([tilde(t.avdmanager), 'create', 'avd', '-n', OWN_AVD, '-k', p.image, '-d', DEVICE]));
    return out;
  };

  /** One program of the SDK, its output kept; `answer(text)` is asked whenever it waits at a (y/N) prompt. */
  const runTool = (argv, { input = null, answer = null, timeoutMs = 10 * 60_000, onOut = () => {} } = {}) => new Promise((resolve) => {
    const c = spawn(argv[0], argv.slice(1), { detached: true, stdio: ['pipe', 'pipe', 'pipe'], env: childEnv(sdk), windowsHide: true });
    child = c;
    let out = '';
    let since = 0; // where the text after the last answer starts
    const timer = setTimeout(() => { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }, timeoutMs);
    timer.unref?.();
    const take = (d) => {
      out += String(d);
      onOut(out);
      if (answer && /\(y\/N\)[?:]?\s*$/.test(out)) {
        const word = answer(out.slice(since));
        since = out.length;
        c.stdin.write(`${word}\n`);
      }
    };
    c.stdout.on('data', take);
    c.stderr.on('data', take);
    c.stdin.on('error', () => {}); // a tool that ended before the answer: its end says why, never the dashboard's
    c.on('error', (e) => { out += `\n${e.message}`; });
    c.on('close', (code) => {
      c.ended = true;
      clearTimeout(timer);
      if (child === c) child = null;
      resolve({ code, out });
    });
    if (input !== null) c.stdin.end(input);
    else if (!answer) c.stdin.end();
  });

  /** sdkmanager --licenses: Review answered Yes (it only shows them); each licence by decide(block). */
  const licences = (decide) => {
    const blocks = [];
    return runTool([tools(sdk).sdkmanager, `--sdk_root=${sdk}`, '--licenses'], {
      timeoutMs: 3 * 60_000,
      answer: (text) => {
        if (/Review licenses that have not been accepted/.test(text) && !/License [A-Za-z0-9._-]+:/.test(text)) return 'y';
        const b = licenceBlocks(text).at(-1);
        if (!b) return 'n';
        blocks.push(b);
        return decide(b);
      },
    }).then((r) => ({ ...r, blocks }));
  };

  const base = async () => {
    sdk = await sdkOf();
    if (!sdk || !fs.existsSync(tools(sdk).sdkmanager)) throw fail(409, 'First set up the Android SDK in PC setup (its Android kit); then press Set up here.', 'no-sdk');
    return plan(sdk);
  };
  // size: only when something is downloaded (the phone alone is made from what is there)
  const shown = (p) => ({ parts: p.missing, image: p.image, phone: p.phone ? OWN_AVD : null, commands: commandsOf(sdk, p), place: tilde(sdk), size: p.missing.length ? SIZE_WORDS : null });

  function view() {
    return { ...st, own: readRecord(), ...(st.state === 'running' ? { seconds: Math.round((now() - st.startedAt) / 1000) } : {}) };
  }

  async function prepare() {
    if (st.state === 'running' || st.state === 'reading' || st.state === 'removing') return view();
    const p = await base();
    if (!p.missing.length && !p.phone) {
      st = { state: 'done', ...shown(p), line: 'The Android emulator is set up on this computer.' };
      return view();
    }
    st = { state: 'reading', ...shown(p) };
    if (!p.missing.length) {
      st = { ...st, state: 'asking', licences: [], seen: seenOf([]) };
      return view();
    }
    const r = await licences(() => 'n'); // read only: every licence answered No
    if (r.code !== 0 && !r.blocks.length && !/All SDK package licenses accepted/.test(r.out)) {
      st = { ...st, state: 'failed', why: stepWhy('licences', r.out), tail: r.out.split(/\r?\n/).slice(-TAIL) };
      return view();
    }
    st = { ...st, state: 'asking', licences: r.blocks, seen: seenOf(r.blocks) };
    return view();
  }

  /** What is there now of what the job's plan missed was put there by Hoprig: written down, so Remove takes exactly that. */
  const keep = (p) => {
    const r = readRecord();
    const put = p.missing.filter((x) => fs.existsSync(partDir(sdk, x)));
    const phone = p.phone && fs.existsSync(path.join(avds(), `${OWN_AVD}.ini`));
    writeRecord({ parts: [...new Set([...r.parts, ...put])], avd: phone ? OWN_AVD : r.avd });
    return put;
  };

  async function job(seenBlocks) {
    const p = plan(sdk);
    jobPlan = p;
    const step = (name, line) => { st = { ...st, step: name, line }; };
    const failed = (name, out) => {
      st = { ...st, state: 'failed', why: stepWhy(name, out), tail: String(out).split(/\r?\n/).slice(-TAIL) };
    };
    if (p.missing.length) {
      step('licences', 'Accepting the licences you read…');
      const ok = new Set(seenBlocks.map(hashOf));
      const strange = [];
      const r = await licences((b) => {
        if (ok.has(hashOf(b))) return 'y';
        strange.push(b.name);
        return 'n';
      });
      if (st.state !== 'running') return;
      if (strange.length) {
        st = { ...st, state: 'failed', why: `A licence changed since it was shown (${strange.join(', ')}): press Set up again to read it.`, tail: [] };
        return;
      }
      if (r.code !== 0) return failed('licences', r.out);
      step('install', `Downloading ${p.missing.join(', ')}…`);
      const i = await runTool([tools(sdk).sdkmanager, `--sdk_root=${sdk}`, '--install', ...p.missing], {
        timeoutMs: INSTALL_MINUTES * 60_000,
        onOut: (out) => { st = { ...st, line: progressOf(out) || st.line }; },
      });
      const put = keep(p); // first, also when it was stopped meanwhile: what it put there stays and Remove takes it
      if (st.state !== 'running') return;
      if (i.code !== 0 || put.length !== p.missing.length) return failed('install', i.out);
    }
    if (p.phone) {
      step('phone', 'Making the phone…');
      // "Do you wish to create a custom hardware profile? [no]": the plain answer
      const a = await runTool([tools(sdk).avdmanager, 'create', 'avd', '-n', OWN_AVD, '-k', p.image, '-d', DEVICE], { input: 'no\n', timeoutMs: 3 * 60_000 });
      keep(p); // the phone, when its .ini is there, also when it was stopped meanwhile
      if (st.state !== 'running') return;
      if (a.code !== 0 || !fs.existsSync(path.join(avds(), `${OWN_AVD}.ini`))) return failed('phone', a.out);
    }
    st = { ...st, state: 'done', step: null, line: 'The Android emulator is set up on this computer.', seconds: Math.round((now() - st.startedAt) / 1000) };
  }

  async function run(seen) {
    if (st.state === 'running') return view();
    if (st.state !== 'asking') throw fail(409, 'Press Set up first: the licences are shown before anything is installed.', 'not-asked');
    if (typeof seen !== 'string' || seen !== st.seen) throw fail(409, 'The licences changed since they were shown: look at them again.', 'changed');
    const blocks = st.licences || [];
    st = { ...st, state: 'running', startedAt: now(), line: 'Starting…', why: null, tail: [] };
    job(blocks).catch((e) => { st = { ...st, state: 'failed', why: stepWhy('install', e.message), tail: [] }; }).finally(() => { jobPlan = null; });
    return view();
  }

  async function cancel() {
    if (st.state !== 'running') return view();
    st = { ...st, state: 'failed', why: 'The set-up was stopped. What it had installed stays, and Remove takes it away.', tail: [] };
    if (child) try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
    return view();
  }

  async function remove() {
    if (st.state === 'running' || st.state === 'removing') throw fail(409, 'The set-up is running: stop it first.', 'busy');
    const rec = readRecord();
    if (!rec.parts.length && !rec.avd) {
      st = { state: 'none' };
      return view();
    }
    sdk = await sdkOf();
    if (!sdk || !fs.existsSync(tools(sdk).sdkmanager)) throw fail(409, 'The Android SDK is not found any more: nothing was removed.', 'no-sdk');
    st = { state: 'removing', line: 'Removing what Hoprig set up…' };
    if (o.stopEmulator) await o.stopEmulator();
    if (rec.avd) {
      const a = await runTool([tools(sdk).avdmanager, 'delete', 'avd', '-n', rec.avd], { timeoutMs: 60_000 });
      if (a.code !== 0 && fs.existsSync(path.join(avds(), `${rec.avd}.ini`))) {
        st = { state: 'failed', why: stepWhy('remove', a.out), tail: a.out.split(/\r?\n/).slice(-TAIL) };
        return view();
      }
      writeRecord({ ...rec, avd: null });
    }
    if (rec.parts.length) {
      const u = await runTool([tools(sdk).sdkmanager, `--sdk_root=${sdk}`, '--uninstall', ...rec.parts], { timeoutMs: 10 * 60_000 });
      const left = rec.parts.filter((x) => fs.existsSync(partDir(sdk, x)));
      writeRecord({ parts: left, avd: null });
      if (u.code !== 0 || left.length) {
        st = { state: 'failed', why: stepWhy('remove', u.out), tail: u.out.split(/\r?\n/).slice(-TAIL) };
        return view();
      }
    }
    fs.rmSync(recordFile(), { force: true });
    st = { state: 'none', line: 'Removed what Hoprig had set up for the Android emulator.' };
    return view();
  }

  /** Hoprig's stop: the program that runs ends with its group (TERM, KILL after 2 s), then what is there is recorded. */
  async function close() {
    if (st.state === 'running') st = { ...st, state: 'failed', why: 'The set-up was stopped with Hoprig. What it had installed stays, and Remove takes it away.', tail: [] };
    const c = child;
    if (c && !c.ended) {
      try { process.kill(-c.pid, 'SIGTERM'); } catch { /* gone */ }
      const until = Date.now() + 2000;
      while (!c.ended && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
      if (!c.ended) try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ }
      const last = Date.now() + 5000;
      while (!c.ended && Date.now() < last) await new Promise((r) => setTimeout(r, 50));
    }
    if (jobPlan && sdk) keep(jobPlan);
  }

  return { view, prepare, run, cancel, remove, close };
}
