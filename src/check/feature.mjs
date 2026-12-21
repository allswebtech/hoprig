// The Preview button's server side for what lane 5 (the page) and lane 13 (the Check) need, as a feature (design B):
// { name, routes, close }.
//
//   GET  /api/preview?chat=<id>              the chat's project: state (none, starting, running, stopped, failed), the
//                                            address to open and its kind, the kinds offered, the start words (command,
//                                            guess, needCommand), one-line reason and the last lines of output, the
//                                            last Check's one line; frame: whether the running site lets the pane beside
//                                            the chat show it ('allowed', 'refused', or null when unknown; framing.mjs);
//                                            screen: a device preview's screen ({ state, width, height, since, error }:
//                                            its socket is src/preview/screenfeature.mjs), absent for a website
//   POST /api/preview/start { chat, command? }   start it (command: the words he typed, kept for this folder)
//   POST /api/preview/stop  { chat }             stop it
//   POST /api/preview/check { chat }             the Check (src/check/look.mjs): pictures at three sizes, page errors,
//                                            failed requests, sideways scroll; and the project's rows of `hoprig check`
//                                            (src/check/index.mjs projectRows: its tools in the box after his yes, and
//                                            for a public website the site rows over this preview); one at a time per
//                                            computer, a second press waits; the result is kept (the last 10 per project).
//                                            No website runs and the project's Android emulator is ready: the device's
//                                            Check instead (one picture of its screen and the blank test on it, said
//                                            only when the project's app is in front: devicefront.mjs)
//   GET  /api/preview/check?chat=<id>        the last Check of the chat's project, or null
//   GET  /api/preview/check/<id>/<file>      one picture (WebP) of a kept Check
//   GET  /api/preview/devices?chat=<id>      a mobile app's devices (src/preview/devices.mjs): the rows this computer
//                                            offers, the Recommended one, why the rest cannot here; { mobile: false }
//                                            for a website. The probe (deviceprobe.mjs) is read at most once a minute
//   POST /api/preview/device { chat, device }    remember the device he opens the app on, for this project here (the
//                                            iPhone look also writes its entry file: src/ios/look.mjs)
//   POST /api/preview/reload { chat }        a Flutter web look's hot restart (R typed into its terminal; remembered until a page connects)
//   GET  /api/preview/apk?chat=<id>          My own phone: the APK of the chat's project (src/preview/apk.mjs): none,
//                                            building (seconds, progress line), ready (size, time, link, QR), failed
//   POST /api/preview/apk { chat }           build the debug APK (on his press: the design's fixed command, shown)
//   POST /api/preview/apk/stop { chat }      end a build that runs and remove the built file
//   GET  /api/preview/apk/<id>/<name>        the built file itself, as a download (answered by handle(), not a route):
//                                            the owner's signed-in page or his signed-in phone (a phone's device key)
//   GET  /api/preview/emulator?chat=<id>     the Android emulator of the chat's project: { app (src/preview/emuapp.mjs:
//                                            the app on it and the emulator's state), setup (src/preview/emusetup.mjs) }
//   POST /api/preview/emulator/open { chat }     start the emulator (one per computer) and run the app on it with
//                                            `flutter run -d <emulator>`; only where the device list offers it, or
//                                            where this project's own emulator runs or starts already (it joins)
//   POST /api/preview/emulator/reload { chat, how }   how 'reload' (r) or 'restart' (R): the tool's own keys and line
//   POST /api/preview/emulator/stop { chat }     the app and the emulator end
//   POST /api/preview/emulator/setup { chat, seen? }  without seen: read what Set up would do and the licences that
//                                            wait (nothing installed); with seen (the hash of the licences shown): his
//                                            yes, the set-up runs as a job
//   POST /api/preview/emulator/setup/stop { chat }    end a set-up that runs
//   POST /api/preview/emulator/remove { chat }   take away only what Hoprig set up for the emulator
//   GET  /api/preview/emulator/shot?chat=<id>    a picture of the emulator's screen (PNG, answered by handle())
//   GET  /api/preview/iphone?chat=<id>       on a Mac, the iPhone simulator of the chat's project: { app (emuapp.mjs, kind
//                                            iphone), screen (its socket's id is the preview's id with -ios) }
//   POST /api/preview/iphone/open { chat }   start the simulator (one per computer, src/ios/simulator.mjs) and run the
//                                            app on it with `flutter run -d <simulator>`; only where the device list
//                                            offers it
//   POST /api/preview/iphone/reload { chat, how }   the tool's own r and R
//   POST /api/preview/iphone/stop { chat }   the app and the simulator end
//   GET  /api/preview/iphone/shot?chat=<id>  a picture of its screen (PNG, answered by handle())
//   GET  /api/preview/ios?chat=<id>          an app built for iPhone: the cloud route's state, its one press, the cost,
//                                            the last run on GitHub's Mac with its pictures and video (src/ios/sheet.mjs)
//   POST /api/preview/ios/workflow { chat }  write the workflow into the app (his press is his yes)
//   POST /api/preview/ios/run { chat }       the Simulator test on GitHub's Mac, through his own gh sign-in
//   GET  /api/preview/ios/file/<run>/<name>?chat=<id>   a picture or the video of a run (answered by handle())
//   GET  /api/preview/candidates?chat=<id>   what this chat can preview (src/preview/candidates.mjs): { show, project,
//                                            picked, standing, list: [{ id, name, rel, kind, label, mobile, state, branch }] }
//   POST /api/preview/pick { chat, at }      the candidate this chat previews from now on
//   POST /api/preview/restart { chat, at? }  stop and start again, on the same address
//   POST /api/preview/recipe { chat, at?, recipe | null }   his recipe for that folder (recipe.mjs cleanRecipe); null:
//                                            forget it and detect again
//   POST /api/preview/phone { chat, at? }    what his phone's QR code opens: { url, until }
//   POST /api/preview/standing { chat, on: false }  his standing yes for chats starting previews of this project ends
//   GET  /api/previews                       every preview of this computer, whatever chat started it: { list }
//   POST /api/previews/stop { at }           stop one of them (at: its id in that list)
//   POST /api/previews/stop-all {}           stop every one that runs or starts: { stopped }
//
// Every route of one chat takes `at`: a candidate id of THAT chat's list (never a path); without it the chat's pick,
// else its only candidate, else its own folder. Start, stop and the state go through the units (src/preview/unit.mjs).
//
// The owner's own page only, for every route: a bearer token of any kind and the assistant's door are refused. The
// project is the chat's own folder, looked up by the chat's id; no path from the browser is used.
// The start, stop and state come from `previews`: the runner's adapter (src/preview/adapter.mjs: state(dir), start(dir,
// { command }), stop(dir), portOf(dir)), given by a function so that the order of the features does not matter. The state
// may carry `ask` ({ kind: 'confirm', text, seen, dir }): the project's own start words wait for his yes, which the page
// sends to POST /api/preview/command. A typed command goes through the adapter, which keeps it as that route does. The
// address to open comes from `addressOf` (the three kinds of lanes 3 and 4 plug in there).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadMachines } from '../machines/store.mjs';
import { bearerOf, machineBearerOf } from '../machines/tokens.mjs';
import { otherLoopback } from '../machines/forward.mjs';
import { stateDir } from '../paths.mjs';
import { ownerPageOnly } from '../workspace/whomay.mjs';
import { qrRows } from '../server/loginlink.mjs';
import { disposition } from '../editor/manage.mjs';
import { look as realLook } from './look.mjs';
import { DEVICES, chooseDevices } from '../preview/devices.mjs';
import { gitHead, idOf } from '../preview/runner.mjs';
import { candidates as realCandidates } from '../preview/candidates.mjs';
import { cleanRecipe, recipeOf } from '../preview/recipe.mjs';
import { makeUnits } from '../preview/unit.mjs';
import { probeDevices } from '../preview/deviceprobe.mjs';
import { store as previewStore } from '../preview/store.mjs';
import { frameHeaders, framing } from '../preview/framing.mjs';
import { DEVICE_BLANK, DEVICE_FRONT, DEVICE_FRONT_UNKNOWN, DEVICE_FRONT_UNTOLD, lastLine, verdict } from './verdict.mjs';
import { appPackage, readFront, sdkHere, whatIsInFront } from '../preview/devicefront.mjs';
import { isBlank } from './blank.mjs';
import { writeLook } from '../ios/look.mjs';
import { makeIosSheet } from '../ios/sheet.mjs';
import { IOS_ID } from '../ios/simulator.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const KEEP = 10; // checks kept per project
const FILE_RE = /^(?:(phone|tablet|wide)-(light|dark)\.webp|android-screen\.png)$/;
const DEVICE_PICTURE = 'android-screen.png'; // a device Check's one picture (the device's own PNG)
const ID_RE = /^[0-9a-f]{22}$/;
const AT_RE = /^[0-9a-f]{12}$/; // a candidate's id (runner.mjs idOf)
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const PROBE_MS = 60_000; // the device probe is read again after a minute

/**
 * What this version of Hoprig can open, for a project of `kind`: the Web look of a Flutter app (its web-server start)
 * and its iPhone look (the same start with the entry file of src/ios/look.mjs),
 * its APK for his own phone and the Android emulator (`flutter run -d <emulator>`); not the last two on Windows, where
 * the build job and the emulator's process group cannot start yet.
 */
export const opensFor = (kind, os = process.platform) => (kind === 'flutter' ? (os === 'win32' ? ['web', 'look'] : ['web', 'look', 'phone', 'android', ...(os === 'darwin' ? ['iphone'] : [])]) : []);
const APK_TYPE = 'application/vnd.android.package-archive';
const APK_PATH = /^\/api\/preview\/apk\/([0-9a-f]{12})\/([A-Za-z0-9._-]{1,80}\.apk)$/;
const IOS_FILE = /^\/api\/preview\/ios\/file\/(\d{1,20})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(?:png|mp4))$/;

/** The real probe: Flutter and the SDK as PC setup finds them; a hub is a computer other computers are linked to. */
const realProbe = (dir) => probeDevices(dir, {
  sys: async () => (await import('../pcsetup/detect.mjs')).sysFacts(),
  hub: () => {
    try {
      return loadMachines().length > 0;
    } catch {
      return false; // an unreadable machines file: not counted as a hub
    }
  },
});
const TOOLS_MS = 3 * 60_000; // a tool's run in the box for the Check, which a person waits on

/**
 * The project's rows of `hoprig check` as the Check says them: a failed row's places are problems ("site: index.html: no
 * title"), a row not checked is a note, the rows that passed one note.
 */
export function rowsWords(rows) {
  const problems = [];
  const more = [];
  for (const r of rows) {
    if (r.state === 'failed') for (const p of r.places || []) problems.push({ kind: r.id, text: `${r.id}: ${p}` });
    else if (r.state === 'notchecked') more.push(`${r.id}: not checked: ${r.why}`);
  }
  const ok = rows.filter((r) => r.state === 'passed').map((r) => r.id);
  if (ok.length) more.push(`Also passed: ${ok.join(', ')}.`);
  return { problems, more };
}

/** The host name of a Host header: no port. */
export const hostName = (h) => String(h || '').toLowerCase().replace(/^(\[[^\]]*\]|[^:]*)(:\d+)?$/, '$1');

/**
 * Which address kind the sheet picks when the dashboard page is at `pageHost` (design B, section 2): this computer on a
 * loopback name, the owner's own domain when the page is on it, a random address on the temporary link, else none (he
 * is asked) unless random addresses are turned on.
 */
export function defaultKind(pageHost, { customHost = null, randomOn = false } = {}) {
  const h = hostName(pageHost);
  if (LOOPBACK.has(h)) return 'computer';
  if (customHost && h === hostName(customHost)) return 'domain';
  if (h.endsWith('.trycloudflare.com')) return 'random';
  return randomOn ? 'random' : null;
}

/** The kinds the sheet may show, each with whether it works now: `this computer` only for a page on this computer. */
export function kindsFor(pageHost, extra = []) {
  const here = LOOPBACK.has(hostName(pageHost));
  return [{ id: 'computer', label: 'This computer', offered: here }, ...extra];
}

/**
 * o: { chat (the chat feature: recordOf), previews (the adapter, or a function that gives it), look, dir (where Checks are
 * kept), addressOf, publicAddressOf, now, apk (the APK jobs of src/preview/apk.mjs, or a function that gives them),
 * phoneBase(req) (the dashboard address a phone reaches, or null), pageOrigin(req) (the origin of the owner's page),
 * frameHeaders(port) (the dev server's first answer headers), box (a function that gives the box; default the
 * product's), rows (o for projectRows, such as tools and site, for a test) }
 */
export function checkFeature(ctx, o = {}) {
  // Without the runner (a build that has no Preview runner), the state says nothing runs and a start says so.
  const none = {
    state: () => ({ state: 'none', port: null, command: null, guess: null, needCommand: false, reason: null, tail: [] }),
    start: async () => { throw fail(501, 'Preview is not available here'); },
    stop: async () => {},
    portOf: () => null,
    reload: async () => { throw fail(501, 'Preview is not available here'); },
  };
  const previewsNow = () => (typeof o.previews === 'function' ? o.previews() : o.previews) || none;
  const previews = {
    state: (dir) => previewsNow().state(dir),
    start: (dir, x) => previewsNow().start(dir, x),
    stop: (dir) => previewsNow().stop(dir),
    portOf: (dir) => previewsNow().portOf(dir),
    reload: (dir) => (previewsNow().reload ? previewsNow().reload(dir) : none.reload()),
    close: () => (previewsNow().close ? previewsNow().close() : undefined),
  };
  // The units (src/preview/unit.mjs): given by the preview feature; a test without one gets units over `previews`.
  const ownUnits = makeUnits({ adapter: () => previews });
  const units = () => (typeof o.units === 'function' ? o.units() : o.units) || ownUnits;
  // An app of the project on the emulator keeps the button shown (candidates.mjs has).
  const onEmulator = (d) => {
    const e = emuNow();
    const st = e && e.emulator && e.emulator.status ? e.emulator.status(idOf(d)) : null;
    return !!st && (st.state === 'starting' || st.state === 'ready');
  };
  const candidatesOf = o.candidates || ((cwd) => realCandidates(cwd, { has: onEmulator }));
  const look = o.look || realLook;
  const root = () => (o.dir ? o.dir() : path.join(stateDir(), 'checks'));
  const now = o.now || Date.now;
  // The owner's own page here, or the page of a main computer of his relayed with its page mark (workspace/whomay.mjs):
  // never Tia's door, never another computer's token alone.
  const ownerOnly = async (req) => {
    const by = ctx.caller ? ctx.caller(req) : 'page';
    if (by === 'page' && bearerOf(req) === null) return;
    if (by !== 'computer') throw fail(403, 'Preview is the owner\'s own page only');
    try {
      const tokenId = o.tokenId || (await import('../machines/index.mjs')).tokenIdOf;
      await ownerPageOnly({ ...req, headers: req.headers || {} }, ctx, 'Preview', { tokenId });
    } catch {
      throw fail(403, 'Preview is the owner\'s own page only');
    }
  };
  // `id`: a chat's id, else the name of a terminal session (one New Session started): its folder then comes from the
  // session itself (o.sessionCwd: its run record, else its terminal). A path is never taken from the browser.
  const cwdOf = async (id) => {
    if (typeof id !== 'string' || !/^[0-9a-zA-Z_-]{1,80}$/.test(id)) throw fail(400, 'that is not a chat');
    const rec = o.chat && o.chat.recordOf ? o.chat.recordOf(id) : null;
    const cwd = rec && typeof rec.cwd === 'string' ? rec.cwd : o.sessionCwd ? await o.sessionCwd(id) : null;
    if (typeof cwd !== 'string' || !cwd) throw fail(404, 'there is no such chat');
    return fs.realpathSync(cwd);
  };
  /** The folder a route of chat `id` is about: `at` (a candidate of that chat's own list), else its pick, else its
   *  only candidate, else its own folder. A path is never taken from the browser. */
  const folderOf = async (id, at) => {
    const cwd = await cwdOf(id);
    const c = candidatesOf(cwd);
    if (at !== undefined && at !== null) {
      if (typeof at !== 'string' || !AT_RE.test(at)) throw fail(400, 'that is not something to preview');
      const hit = c.list.find((x) => x.id === at);
      if (!hit) throw fail(404, 'This chat cannot preview that.', 'not-a-candidate');
      return hit.dir;
    }
    const pick = previewStore.pickOf(id);
    const picked = pick ? c.list.find((x) => x.id === pick) : null;
    if (picked) return picked.dir;
    if (c.list.length === 1) return c.list[0].dir;
    return cwd;
  };
  const keyOf = (dir) => crypto.createHash('sha256').update(dir).digest('hex').slice(0, 10);
  const readResult = (key, id) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root(), key, id, 'result.json'), 'utf8'));
    } catch {
      return null;
    }
  };
  const lastOf = (dir) => {
    const key = keyOf(dir);
    let ids = [];
    try {
      ids = fs.readdirSync(path.join(root(), key)).filter((x) => ID_RE.test(x));
    } catch { /* none yet */ }
    return ids.map((id) => readResult(key, id)).filter(Boolean).sort((a, b) => b.at - a.at)[0] || null;
  };
  const prune = (key) => {
    const ids = fs.readdirSync(path.join(root(), key)).filter((x) => ID_RE.test(x));
    const rows = ids.map((id) => ({ id, at: (readResult(key, id) || { at: 0 }).at })).sort((a, b) => b.at - a.at);
    for (const x of rows.slice(KEEP)) fs.rmSync(path.join(root(), key, x.id), { recursive: true, force: true });
  };
  const shown = (res, key) => {
    const v = verdict(res);
    return {
      id: res.id, at: res.at, reached: res.reached && !res.front, count: res.count, browser: res.browser, sizes: res.sizes, darkFound: res.darkFound, seconds: res.seconds,
      pictures: (res.pictures || []).map((p) => ({ ...p, url: `/api/preview/check/${res.id}/${p.file}` })), key,
      // The project's own rows of hoprig check (tools it has or not) are apart: the card folds them after the pictures.
      // A device's Check has no such rows: its own lines (what is in front) are notes of the card, as before.
      ...v, notes: [...v.notes, ...(res.device && Array.isArray(res.more) ? res.more : [])], more: !res.device && Array.isArray(res.more) ? res.more : [], last: lastLine(res, now()),
    };
  };
  // The box is found only when a tool of the project is to run in it.
  let theBox = null;
  const boxNow = async () => (theBox ||= o.box ? o.box() : (await import('../mission/seam.mjs')).box());
  const lazyBox = { check: async () => (await boxNow()).check(), run: async (...a) => (await boxNow()).run(...a) };
  const projectRowsOf = async (dir, address) => {
    try {
      const { projectRows } = await import('./index.mjs');
      return rowsWords(await projectRows({ dir, box: lazyBox, address, ...(o.rows || {}), tools: { timeoutMs: TOOLS_MS, ...((o.rows && o.rows.tools) || {}) } }));
    } catch (e) {
      return { problems: [], more: [`The project's lines could not be checked: ${String((e && e.message) || e).slice(0, 100)}`] };
    }
  };

  let running = 0; // checks under way or waiting on this computer
  let tail = Promise.resolve();
  const oneAtATime = (fn) => {
    running++;
    const p = tail.then(fn, fn);
    tail = p.catch(() => {});
    return p.finally(() => { running--; });
  };

  const addressesNow = () => (typeof o.addresses === 'function' ? o.addresses() : o.addresses) || null;
  const state = (req, dir) => {
    const s = units().view(dir, req.headers && req.headers.host);
    const host = req.headers && req.headers.host;
    const kinds = o.kinds ? o.kinds(host) : kindsFor(host);
    const kind = (o.defaultKind ? o.defaultKind(host) : defaultKind(host)) || null;
    const port = previews.portOf ? previews.portOf(dir) : s.port;
    const ad = addressesNow();
    // A unit with an address of its own (a quick tunnel, public) says its address itself; the others as before.
    if (ad && !s.public) {
      // The address follows how he opened Hoprig (src/preview/address.mjs), always through the private proxy. Its entry is
      // made from the PRESS (the state's port, there while it starts): a page opened early gets the waiting page.
      const who = { dir, project: path.basename(dir), s: { ...s, port: s.port ?? port }, host };
      ad.kick(who);
      const v = ad.view(who);
      const last = lastOf(dir);
      return { project: path.basename(dir), ...s, ...v, kinds: [], checking: running, check: last ? { at: last.at, reached: last.reached, count: last.count, browser: last.browser, seconds: last.seconds ?? null, last: lastLine(last, now()) } : null };
    }
    const address = s.public ? s.address || null : s.state === 'running' && port
      ? (o.addressOf ? o.addressOf(dir, s, host) : (LOOPBACK.has(hostName(host)) ? `http://${otherLoopback(host)}:${port}/` : null))
      : null;
    const last = lastOf(dir);
    return { project: path.basename(dir), ...s, address, kind, kinds, checking: running, check: last ? { at: last.at, reached: last.reached, count: last.count, browser: last.browser, seconds: last.seconds ?? null, last: lastLine(last, now()) } : null };
  };
  // Whether the pane beside the chat can show the running site: its first page's headers, asked once and kept 30 s per
  // folder, port and page origin (the pane asks every few seconds while it is open).
  const askHeaders = o.frameHeaders || frameHeaders;
  const frames = new Map(); // key -> { at, wait (a promise of 'allowed' | 'refused' | null) }
  const frameOf = async (req, dir, st) => {
    const port = previews.portOf ? previews.portOf(dir) : st.port;
    if (st.state !== 'running' || !st.open || !port) return null;
    const origin = o.pageOrigin ? o.pageOrigin(req) : (req.headers && req.headers.host ? `http://${req.headers.host}` : null);
    const direct = !String(st.open).startsWith('/'); // the local address: the dev server straight, no proxy
    const key = `${dir}\n${port}\n${origin}\n${direct}`;
    let hit = frames.get(key);
    if (!hit || now() - hit.at > 30_000) {
      hit = { at: now(), wait: Promise.resolve(askHeaders(port)).then((hd) => (hd ? framing(hd, { direct, origin }) : null), () => null) };
      for (const [k, v] of frames) if (k.startsWith(`${dir}\n`) || now() - v.at > 30_000) frames.delete(k);
      frames.set(key, hit);
    }
    return hit.wait;
  };
  const chatOf = async (req, query, body) => {
    if (body) return await folderOf(body.chat, body.at);
    const q = new URL(req.url, 'http://x').searchParams;
    return await folderOf(q.get('chat'), q.has('at') ? q.get('at') : undefined);
  };

  // The device probe, kept a minute per folder (the sheet opens again and again); his pick and the measured starts are
  // read fresh each time.
  const probe = o.probe || realProbe;
  const probed = new Map(); // dir -> { at, facts }
  const devicesOf = async (dir) => {
    let hit = probed.get(dir);
    if (!hit || now() - hit.at > PROBE_MS) {
      hit = { at: now(), facts: await probe(dir) };
      probed.delete(dir);
      probed.set(dir, hit);
      while (probed.size > 50) probed.delete(probed.keys().next().value);
    }
    const f = hit.facts;
    if (!f || !f.project) return { mobile: false };
    const pick = previewStore.pick(dir);
    const measured = previewStore.measured();
    // noWeb: the app's plugins with no web version (from the probe), for the running Web look's one line
    return { ...chooseDevices({ ...f, pick, measured, opens: opensFor(f.project.kind, (f.computer && f.computer.os) || process.platform) }), pick, noWeb: f.project.noWeb || [] };
  };

  // My own phone: the APK jobs, and the link and QR code a phone opens. The QR is drawn only for an address a phone can
  // reach (not a loopback one); the link is the dashboard's own, so it asks for the same sign-in.
  const apkNow = () => (typeof o.apk === 'function' ? o.apk() : o.apk) || null;
  // Preview's iPhone block (src/ios/sheet.mjs): given by a test, else made on its first use.
  let ownIos = null;
  const iosNow = () => o.ios || (ownIos ||= makeIosSheet());
  const apkJobs = () => {
    const a = apkNow();
    if (!a) throw fail(501, 'Make an APK is not available here');
    return a;
  };
  const apkView = (req, dir) => {
    const v = apkJobs().view(dir);
    if (v.state !== 'ready') return v;
    const base = o.phoneBase ? o.phoneBase(req) : null;
    const reach = base && !LOOPBACK.has(hostName(new URL(base).host)) ? `${base.replace(/\/+$/, '')}${v.url}` : null;
    return { ...v, link: reach, qr: reach ? qrRows(reach) : null };
  };

  // The Android emulator (src/preview/emuapp.mjs, emusetup.mjs): given by the preview feature, like the APK jobs.
  const emuNow = () => (typeof o.emu === 'function' ? o.emu() : o.emu) || null;
  const emu = () => {
    const e = emuNow();
    if (!e) throw fail(501, 'The Android emulator is not available here');
    return e;
  };
  // screen: the device's screen of this project ({ id, state, width, height, since, error }: the socket's id is `id`),
  // or null; the sheet opens the viewer with it (web/chat/devicescreen.js).
  const screenOf = (dir) => {
    const id = idOf(dir);
    const v = o.screen ? o.screen(id) : null;
    return v ? { ...v, id } : null;
  };
  const emuView = (dir) => ({ app: emu().app.view(dir), setup: emu().setup.view(), screen: screenOf(dir) });
  // The iPhone simulator (a Mac only): given by the preview feature like the emulator; its screen's id ends in -ios.
  const simNow = () => (typeof o.sim === 'function' ? o.sim() : o.sim) || null;
  const sim = () => {
    const v = simNow();
    if (!v) throw fail(501, 'The iPhone simulator needs a Mac.', 'not-a-mac');
    return v;
  };
  const simView = (dir) => {
    const id = IOS_ID(idOf(dir));
    const v = o.screen ? o.screen(id) : null;
    return { app: sim().app.view(dir), screen: v ? { ...v, id } : null };
  };
  /** The emulator of this project when it is ready, for a device Check; else null. */
  const readyDevice = (dir) => {
    const e = emuNow();
    if (!e || !e.emulator) return null;
    const st = e.emulator.status(idOf(dir));
    return st && st.state === 'ready' ? { e: e.emulator, st } : null;
  };
  // What is in front on the device (devicefront.mjs): o.front(serial) for a test; else adb of the SDK PC setup finds.
  const frontOf = o.front || (async (serial) => readFront(serial, { sdk: await sdkHere() }));
  /**
   * A device's Check (row 23, its small part): one picture of the device's screen and the blank test on it, said only
   * when the project's app is in front (E7); another app, the home screen or a system dialog in front is said instead.
   */
  const deviceLook = async (dir, out, dev) => {
    const t0 = Date.now();
    const [png, front] = await Promise.all([dev.e.shot(idOf(dir)), Promise.resolve().then(() => frontOf(dev.st.serial)).catch(() => null)]);
    const inFront = whatIsInFront(front, appPackage(dir));
    const blank = isBlank(png);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, DEVICE_PICTURE), png, { mode: 0o600 });
    return {
      reached: true, device: 'android', deviceSize: [dev.st.width, dev.st.height], sizes: [], browser: true,
      problems: blank && !DEVICE_FRONT[inFront.kind] ? [{ kind: 'blank', text: DEVICE_BLANK }] : [],
      ...(DEVICE_FRONT[inFront.kind] ? { front: DEVICE_FRONT[inFront.kind](inFront.name) } : {}),
      ...(!front ? { more: [DEVICE_FRONT_UNKNOWN] } : inFront.kind === 'unknown' ? { more: [DEVICE_FRONT_UNTOLD] } : {}),
      pictures: [{ file: DEVICE_PICTURE, size: 'android', theme: 'screen' }],
      seconds: Math.max(0, Math.round((Date.now() - t0) / 1000)),
    };
  };
  const body = async (req, allowed) => {
    const b = await ctx.readJson(req);
    if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw fail(400, `"${String(k).slice(0, 30)}" is not something this takes`);
    return b;
  };
  /** The emulator's row of the device list, read fresh (a set-up just done or removed changes it). */
  const emulatorRow = async (dir) => {
    probed.delete(dir);
    const d = await devicesOf(dir);
    return { row: d.mobile ? d.rows.find((r) => r.id === 'android') || null : null, facts: (probed.get(dir) || {}).facts || null };
  };

  /** GET /api/preview/candidates: what chat `id` can preview, each with its state. */
  const candidatesView = async (id) => {
    const c = candidatesOf(await cwdOf(id));
    const pick = previewStore.pickOf(id);
    return {
      show: c.show, project: path.basename(c.project), picked: c.list.some((x) => x.id === pick) ? pick : null, standing: !!previewStore.standing(c.project),
      list: c.list.map((x) => {
        const v = units().view(x.dir) || {};
        return { id: x.id, name: x.name, rel: x.rel, kind: x.kind, label: x.label, mobile: x.mobile, state: v.state || 'none', branch: gitHead(x.dir).branch, ...(v.state === 'starting' && Number.isFinite(v.seconds) ? { seconds: v.seconds } : {}) };
      }),
    };
  };
  const routes = [
    ['GET', /^\/api\/preview\/emulator$/, async (req) => {
      await ownerOnly(req);
      return emuView(await chatOf(req));
    }],
    ['POST', /^\/api\/preview\/emulator\/open$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      const dir = await folderOf(b.chat, b.at);
      const { row, facts } = await emulatorRow(dir);
      // This project's own emulator runs or starts already: Open joins it (the row's memory test counts its own use).
      const own = emu().emulator && emu().emulator.status ? emu().emulator.status(idOf(dir)) : null;
      const joins = !!own && (own.state === 'starting' || own.state === 'ready');
      if (!joins && (!row || row.state !== 'offered' || !row.press)) throw fail(409, 'The Android emulator cannot open this app on this computer.', 'not-offered');
      previewStore.setPick(dir, 'android');
      await emu().app.open(dir, { chat: b.chat, avd: facts && facts.have ? facts.have.avd : undefined });
      return emuView(dir);
    }],
    ['POST', /^\/api\/preview\/emulator\/reload$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at', 'how']);
      const dir = await folderOf(b.chat, b.at);
      const r = await emu().app.reload(dir, b.how);
      return { ...emuView(dir), reloaded: r.reloaded };
    }],
    ['POST', /^\/api\/preview\/emulator\/stop$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      const dir = await folderOf(b.chat, b.at);
      await emu().app.stop(dir);
      return emuView(dir);
    }],
    ['POST', /^\/api\/preview\/emulator\/setup$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at', 'seen']);
      const dir = await folderOf(b.chat, b.at);
      if (b.seen === undefined) {
        const { row } = await emulatorRow(dir);
        if (!row || row.state !== 'setup' || !row.press) throw fail(409, 'There is nothing to set up for the Android emulator here.', 'not-offered');
        await emu().setup.prepare();
      } else {
        await emu().setup.run(b.seen);
      }
      probed.delete(dir);
      return emuView(dir);
    }],
    ['POST', /^\/api\/preview\/emulator\/setup\/stop$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      const dir = await folderOf(b.chat, b.at);
      await emu().setup.cancel();
      return emuView(dir);
    }],
    ['POST', /^\/api\/preview\/emulator\/remove$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      const dir = await folderOf(b.chat, b.at);
      await emu().setup.remove();
      probed.delete(dir);
      return emuView(dir);
    }],
    ['GET', /^\/api\/preview\/iphone$/, async (req) => {
      await ownerOnly(req);
      return simView(await chatOf(req));
    }],
    ['POST', /^\/api\/preview\/iphone\/open$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      const dir = await folderOf(b.chat, b.at);
      const own = sim().simulator.status(idOf(dir));
      const joins = own.state === 'starting' || own.state === 'ready';
      if (!joins) {
        probed.delete(dir);
        const d = await devicesOf(dir);
        const row = d.mobile ? d.rows.find((r) => r.id === 'iphone') : null;
        if (!row || row.state !== 'offered' || !row.press) throw fail(409, 'The iPhone simulator cannot open this app on this computer.', 'not-offered');
      }
      previewStore.setPick(dir, 'iphone');
      await sim().app.open(dir, { chat: b.chat });
      return simView(dir);
    }],
    ['POST', /^\/api\/preview\/iphone\/reload$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at', 'how']);
      const dir = await folderOf(b.chat, b.at);
      const r = await sim().app.reload(dir, b.how);
      return { ...simView(dir), reloaded: r.reloaded };
    }],
    ['POST', /^\/api\/preview\/iphone\/stop$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      const dir = await folderOf(b.chat, b.at);
      await sim().app.stop(dir);
      return simView(dir);
    }],
    ['GET', /^\/api\/preview\/ios$/, async (req) => {
      await ownerOnly(req);
      return iosNow().view(await chatOf(req));
    }],
    ['POST', /^\/api\/preview\/ios\/workflow$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      return iosNow().write(await folderOf(b.chat, b.at));
    }],
    ['POST', /^\/api\/preview\/ios\/run$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      return iosNow().run(await folderOf(b.chat, b.at));
    }],
    ['GET', /^\/api\/preview$/, async (req) => {
      await ownerOnly(req);
      const dir = await chatOf(req);
      const st = state(req, dir);
      // A device preview: its screen's state (src/preview/screenfeature.mjs); a website's answer has none.
      // Its id is the project's (runner.mjs idOf), the one the emulator was started with: a web look need not run.
      const screen = screenOf(dir);
      return { ...st, frame: await frameOf(req, dir, st), ...(screen ? { screen } : {}) };
    }],
    ['GET', /^\/api\/preview\/devices$/, async (req) => {
      await ownerOnly(req);
      return devicesOf(await chatOf(req));
    }],
    ['POST', /^\/api\/preview\/device$/, async (req) => {
      await ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      for (const k of Object.keys(b)) if (k !== 'chat' && k !== 'at' && k !== 'device') throw fail(400, `"${String(k).slice(0, 30)}" is not something this takes`);
      if (!DEVICES.includes(b.device)) throw fail(400, 'that is not a device');
      const dir = await folderOf(b.chat, b.at);
      const d = await devicesOf(dir);
      const row = d.mobile ? d.rows.find((r) => r.id === b.device) : null;
      if (!row || !row.press) throw fail(409, 'That device cannot open this app on this computer.', 'not-offered');
      // The iPhone look: its row said the one file it writes; his press is his yes to it (src/ios/look.mjs).
      if (b.device === 'look') {
        const w = writeLook(dir);
        if (w.error) throw fail(409, w.error, 'look-file');
      }
      previewStore.setPick(dir, b.device);
      return devicesOf(dir);
    }],
    ['POST', /^\/api\/preview\/reload$/, async (req) => {
      await ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      const dir = await folderOf(b.chat, b.at);
      const r = await previews.reload(dir);
      // reloaded: 'restart' (the tool said it restarted), 'waiting' (no page of the app had connected: remembered, sent
      // when one connects; state.restart says how it goes), 'failed' (no answer in time), 'again' (the tool ended on it:
      // started again by itself). Never a success word that the runner did not give.
      return { ...state(req, dir), reloaded: (r && r.reloaded) || 'failed' };
    }],
    ['GET', /^\/api\/preview\/apk$/, async (req) => {
      await ownerOnly(req);
      return apkView(req, await chatOf(req));
    }],
    ['POST', /^\/api\/preview\/apk$/, async (req) => {
      await ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      for (const k of Object.keys(b)) if (k !== 'chat' && k !== 'at') throw fail(400, `"${String(k).slice(0, 30)}" is not something this takes`);
      const dir = await folderOf(b.chat, b.at);
      await apkJobs().start(dir, { chat: b.chat });
      return apkView(req, dir);
    }],
    ['POST', /^\/api\/preview\/apk\/stop$/, async (req) => {
      await ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      const dir = await folderOf(b.chat, b.at);
      await apkJobs().stop(dir);
      return apkView(req, dir);
    }],
    ['POST', /^\/api\/preview\/start$/, async (req) => {
      await ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      for (const k of Object.keys(b)) if (!['chat', 'at', 'command', 'ok'].includes(k)) throw fail(400, `"${String(k).slice(0, 30)}" is not something this takes`);
      if (b.ok !== undefined && (!Array.isArray(b.ok) || b.ok.some((x) => !['setup', 'data', 'stray', 'small'].includes(x)))) throw fail(400, 'Say ok as a list of setup, data, stray, small');
      const dir = await folderOf(b.chat, b.at);
      // The chat goes with it: the runner records the preview's terminal for that chat, and archiving the chat ends it.
      await units().start(dir, { chat: b.chat, ok: b.ok || [], host: req.headers && req.headers.host, ...(b.command === undefined ? {} : { command: b.command }) });
      return state(req, dir);
    }],
    ['POST', /^\/api\/preview\/address$/, async (req) => {
      await ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      if (!['setup-domain', 'random', 'install-tunnel', 'local'].includes(b.action)) throw fail(400, 'that is not something this takes');
      const dir = await folderOf(b.chat, b.at);
      const ad = addressesNow();
      if (!ad) throw fail(501, 'Preview addresses are not available here');
      const host = req.headers && req.headers.host;
      const s = previews.state(dir);
      if (s.state !== 'running') throw fail(409, 'The preview is not running.');
      const r = await ad.act({ dir, project: path.basename(dir), s: { ...s, port: previews.portOf(dir) }, host, action: b.action });
      return { ...state(req, dir), done: r.ok, ...(r.ok ? {} : { why: r.error || null }) };
    }],
    ['POST', /^\/api\/preview\/stop$/, async (req) => {
      await ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      const dir = await folderOf(b.chat, b.at);
      await units().stop(dir);
      return state(req, dir);
    }],
    ['GET', /^\/api\/preview\/candidates$/, async (req) => {
      await ownerOnly(req);
      return await candidatesView(new URL(req.url, 'http://x').searchParams.get('chat'));
    }],
    ['POST', /^\/api\/preview\/pick$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      if (b.at === undefined) throw fail(400, 'say which one (at)');
      const dir = await folderOf(b.chat, b.at);
      previewStore.setPickOf(b.chat, idOf(dir));
      return await candidatesView(b.chat);
    }],
    ['POST', /^\/api\/preview\/restart$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      const dir = await folderOf(b.chat, b.at);
      await units().restart(dir, { chat: b.chat });
      return state(req, dir);
    }],
    ['POST', /^\/api\/preview\/recipe$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at', 'recipe']);
      const dir = await folderOf(b.chat, b.at);
      if (b.recipe === undefined) throw fail(400, 'say the recipe, or null to detect again');
      if (b.recipe === null) previewStore.setRecipe(dir, null);
      else {
        const c = cleanRecipe(b.recipe);
        if (c.error) throw fail(400, c.error);
        previewStore.setRecipe(dir, c.recipe);
      }
      return { recipe: recipeOf(dir) };
    }],
    ['POST', /^\/api\/preview\/phone$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'at']);
      const p = await units().phone(await folderOf(b.chat, b.at), req.headers && req.headers.host);
      // The rows of its QR code, for an address a phone can reach (https); none for one of this computer.
      return { ...p, qr: p && /^https:\/\//.test(String(p.url)) ? qrRows(p.url) : null };
    }],
    ['POST', /^\/api\/preview\/standing$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['chat', 'on']);
      if (b.on !== false) throw fail(400, 'a standing yes is given on a card in the chat; here it only ends (on: false)');
      const c = candidatesOf(await cwdOf(b.chat));
      previewStore.setStanding(c.project, false);
      return await candidatesView(b.chat);
    }],
    ['GET', /^\/api\/previews$/, async (req) => {
      await ownerOnly(req);
      return { list: units().list() };
    }],
    ['POST', /^\/api\/previews\/stop$/, async (req) => {
      await ownerOnly(req);
      const b = await body(req, ['at']);
      if (typeof b.at !== 'string' || !AT_RE.test(b.at)) throw fail(400, 'say which one (at)');
      const u = units().list().find((x) => x.id === b.at);
      if (!u) throw fail(404, 'There is no such preview.', 'no-preview');
      await units().stop(u.dir);
      return { list: units().list() };
    }],
    ['POST', /^\/api\/previews\/stop-all$/, async (req) => {
      await ownerOnly(req);
      await body(req, []);
      const r = await units().stopAll();
      return { stopped: r.stopped, list: units().list() };
    }],
    ['POST', /^\/api\/preview\/check$/, async (req) => {
      await ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      const dir = await folderOf(b.chat, b.at);
      return oneAtATime(async () => {
        const port = previews.portOf ? previews.portOf(dir) : null;
        const key = keyOf(dir);
        const id = `${key}${crypto.randomBytes(6).toString('hex')}`;
        const out = path.join(root(), key, id);
        // Through the private proxy's local address with a one-time ticket of its own (address.mjs checkAddress), like
        // every page of a person: the dev server sees one Host and Origin for all of them (a Flutter debug web server
        // runs the app's main only in pages of the origin its first page had). Its first knock (is anything there?)
        // asks the dev server under that same Host. Without the address part (an older build): the loopback name the
        // sheet would give.
        const host = req.headers && req.headers.host;
        const ad = addressesNow();
        const st = previews.state(dir);
        // No website runs but the project's Android emulator is ready: the device's Check.
        const dev = !port ? readyDevice(dir) : null;
        if (dev) {
          const res0 = await deviceLook(dir, out, dev);
          const res = { ...res0, id, at: now(), count: res0.problems.length };
          fs.writeFileSync(path.join(out, 'result.json'), `${JSON.stringify(res)}\n`, { mode: 0o600 });
          prune(key);
          return shown(res, key);
        }
        const publicAddress = o.publicAddressOf ? o.publicAddressOf(dir) : ad && ad.publicOf ? ad.publicOf(st.id) : null;
        const via = port && ad && ad.checkAddress ? await ad.checkAddress({ dir, project: path.basename(dir), s: { ...st, port }, host }) : null;
        const r = !port ? { reached: false, problems: [], sizes: [], pictures: [] }
          : via ? await look(via.address, { dir: out, enter: via.enter, probe: `http://localhost:${port}/`, publicAddress })
            : await look(`http://${LOOPBACK.has(hostName(host)) ? otherLoopback(host) : '127.0.0.1'}:${port}/`, { dir: out, publicAddress });
        if (!r.reached) return shown({ ...r, id, at: now(), count: (r.problems || []).length }, key); // not kept: nothing was looked at
        const extra = await projectRowsOf(dir, `http://127.0.0.1:${port}/`);
        const problems = [...(r.problems || []), ...extra.problems];
        const res = { ...r, problems, more: extra.more, id, at: now(), count: problems.length };
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(path.join(out, 'result.json'), `${JSON.stringify(res)}\n`, { mode: 0o600 });
        prune(key);
        return shown(res, key);
      });
    }],
    ['GET', /^\/api\/preview\/check$/, async (req) => {
      await ownerOnly(req);
      const dir = await chatOf(req);
      const last = lastOf(dir);
      return last ? shown(last, keyOf(dir)) : null;
    }],
  ];
  // The built APK: its own path, its own type and file name; never through the static files' list. The owner's page
  // (cookie) or his phone (its device key); a computer's token and Tia's door are refused.
  const sendApk = async (req, res, m) => {
    if ((ctx.caller && ctx.caller(req) !== 'page') || machineBearerOf(req) !== null) {
      res.writeHead(403).end();
      return true;
    }
    if (!ctx.authed || !ctx.authed(req)) return false; // the login gate answers
    const a = apkNow();
    const f = a ? a.file(m[1]) : null;
    if (!f || f.name !== m[2]) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('This APK is not here any more. Make it again on the Preview sheet.');
      return true;
    }
    const stream = fs.createReadStream(f.path);
    const opened = await new Promise((resolve) => {
      stream.once('open', () => resolve(true));
      stream.once('error', () => resolve(false));
    });
    if (!opened) {
      res.writeHead(404).end();
      return true;
    }
    res.writeHead(200, {
      'content-type': APK_TYPE,
      'content-length': String(f.size),
      'content-disposition': disposition(f.name),
      'content-security-policy': "sandbox; default-src 'none'",
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
    if (req.method === 'HEAD') {
      stream.destroy();
      res.end();
      return true;
    }
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return true;
  };
  // The emulator's screen as one picture, for the sheet until the live screen shows it: the owner's page only.
  const sendShot = async (req, res, iphone = false) => {
    try {
      await ownerOnly(req);
    } catch {
      res.writeHead(403).end();
      return true;
    }
    if (!ctx.authed || !ctx.authed(req)) return false; // the login gate answers
    let png = null;
    try {
      const dir = await chatOf(req);
      png = iphone ? await sim().simulator.shot(idOf(dir)) : await emu().emulator.shot(idOf(dir));
    } catch (e) {
      res.writeHead(e && e.status ? e.status : 500, { 'content-type': 'text/plain; charset=utf-8' }).end(String((e && e.message) || 'no picture'));
      return true;
    }
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(png);
    return true;
  };
  // A picture or the video of a run on GitHub's Mac: the owner's page only; only a file the run listed.
  const sendIosFile = async (req, res, m) => {
    try {
      await ownerOnly(req);
    } catch {
      res.writeHead(403).end();
      return true;
    }
    if (!ctx.authed || !ctx.authed(req)) return false; // the login gate answers
    let file = null;
    try {
      file = iosNow().file(await chatOf(req), Number(m[1]), m[2]);
    } catch (e) {
      res.writeHead(e && e.status ? e.status : 404).end();
      return true;
    }
    if (!file) {
      res.writeHead(404).end();
      return true;
    }
    // Two pictures and a video of about ten seconds: read whole (a few MB at most).
    let bytes;
    try {
      bytes = fs.readFileSync(file);
    } catch {
      res.writeHead(404).end();
      return true;
    }
    res.writeHead(200, { 'content-type': m[2].endsWith('.png') ? 'image/png' : 'video/mp4', 'content-length': String(bytes.length), 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" });
    res.end(bytes);
    return true;
  };
  // A picture: served as bytes by handle() (a route returns JSON).
  const handle = async (req, res) => {
    const am = APK_PATH.exec((req.url || '').split('?')[0]);
    if (am && (req.method === 'GET' || req.method === 'HEAD')) return sendApk(req, res, am);
    if ((req.url || '').split('?')[0] === '/api/preview/emulator/shot' && req.method === 'GET') return sendShot(req, res);
    if ((req.url || '').split('?')[0] === '/api/preview/iphone/shot' && req.method === 'GET') return sendShot(req, res, true);
    const im = IOS_FILE.exec((req.url || '').split('?')[0]);
    if (im && req.method === 'GET') return sendIosFile(req, res, im);
    const m = /^\/api\/preview\/check\/([0-9a-f]{22})\/([a-z]+-[a-z]+\.(?:webp|png))$/.exec((req.url || '').split('?')[0]);
    if (!m || req.method !== 'GET') return false;
    try {
      await ownerOnly(req);
    } catch {
      res.writeHead(403).end();
      return true;
    }
    if (!ctx.authed || !ctx.authed(req)) return false; // the login gate answers
    const file = path.join(root(), m[1].slice(0, 10), m[1], m[2]);
    if (!FILE_RE.test(m[2]) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return true;
    }
    res.writeHead(200, { 'content-type': m[2].endsWith('.png') ? 'image/png' : 'image/webp', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
    fs.createReadStream(file).pipe(res);
    return true;
  };
  return { name: 'check', routes, handle, previews, close: () => (previews.close ? previews.close() : undefined), _state: state };
}
