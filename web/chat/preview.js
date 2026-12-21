// The Preview button of a chat and its sheet (design B, lane 5): start the project's site, say how it stands, open it,
// Stop it, and Check it (src/check/look.mjs: pictures at three sizes, page errors, failed requests, sideways scroll).
// A mobile app first asks where to open it (the Device list: GET /api/preview/devices); a website never sees it.
// A Flutter app's Web look has Reload (the hot restart) and Open at phone size; My own phone makes the APK
// (GET/POST /api/preview/apk) and gives it to the phone: a download there, a QR code and the link on a wide screen.
// Phone first: one column, presses of 44 px. Everything it knows comes from /api/preview on this computer.
// On a wide screen the running site opens beside the chat (previewpane.js) when it becomes ready, and the sheet's Show
// beside the chat opens it there again; on a phone Open goes to the preview's own tab.
// The Android emulator's row sets it up on a press (the licences shown first) or opens the app on it (`flutter run`),
// with Reload, Restart, Stop and a picture of its screen (GET /api/preview/emulator).
// A device preview (an emulator: `screen` in the state) opens the device's screen (devicescreen.js): beside the chat
// on a wide screen, the whole screen on a phone.
import { icon } from '../icons.js';
import { add, api, at as atOf, copyText, fill, h, machine, openSheet, qrSvg, toast } from '../lib.js';
import { paneFits } from './previewpane.js';
import { EMU_AGAIN, EMU_PICTURE, EMU_RELOAD, EMU_REMOVE, EMU_RESTART, EMU_SETUP_GO, EMU_SETUP_OPEN, EMU_SETUP_STOP, EMU_SETUP_YES, EMU_STOP, EMU_WEB, emuFailedMessage, emuSetupWords, emuWords, paneShows, reloadWords } from './previewwords.js';
import { createDeviceScreen } from './devicescreen.js';
import { ADD_WEB_PRESS, DEVICE_CHECKING, APK_AGAIN, APK_DOWNLOAD, APK_INSTALL, APK_INSTALL_NOTE, APK_NO_REACH, APK_REMOVE, APK_RETRY, APK_SIGNED_IN, APK_STOP, DEVICE_ITEM, DEVICE_TITLE, NOTHING_PRESS, OPEN_PHONE_SIZE, PHONE_SIZE, POLL_MS, READY_POLL_MS, RECOMMENDED, GET_APK_PRESS, SHOW_BESIDE, OPEN_SCREEN, screenName, RELOAD_BUSY, RELOAD_PRESS, RELOAD_WAITING, RESTART_AGAIN_PRESS, reloadToast, restartFailedWords, restartNews, restarting, addressAction, apkFailedMessage, apkWords, asksDevice, awayWords, buttonTitle, checkingWords, failedMessage, joinWords, noWebWords, pictureWords, pressWords, splitWords, stateWords, webBuildWords } from './previewwords.js';
import { portTakenWords, portUseWords, stoppedBadly } from '../../src/preview/words.mjs';
import { failText } from './words.js';
import { keepSetUp, listOf, previewList, previewSetUp, readCandidates } from './previewlist.js';
import { FORM, askDemo, envNames, needBlock, needPresses } from './previewwords.js';
import { allPreviews, readAll } from './previewlist.js';
import { allEntry } from './previewwords.js';
import { keepPut } from './previewcard.js';
import { IOS_MAC_READY, IPHONE_SCREEN, SIM_PICTURE, iosMacHead, iosMacPicture, iosMacRun, isIphoneScreen, simWords } from './previewwords.js';
import { IOS_HEAD, IOS_ON_GITHUB, IOS_PICTURE, IOS_READY, IOS_RUN, IOS_VIDEO, IOS_WRITE, IOS_WRITE_LINE, LOOK_RUNNING, iosMissing, iosRunWords } from './previewwords.js';
import { ASK_AGAIN, DATA_AGAIN_PRESS, DATA_WORDS, DETAILS, DEV_SERVER, DOMAIN_LINE, EDIT_PRESS, PHONE_MAKES, PHONE_NEW, PHONE_ONCE, PHONE_PRESS, PHONE_SCAN, RESTART_PRESS, STANDING_ON, WHO_PRIVATE, WHO_PUBLIC, allWords, candidateName, dataWords, envWords, hintWords, idleWords, localAddress, movedWords, signinWords } from './previewwords.js';

export { previewSetUp };

/**
 * o: { id (the chat's id), put(text) (puts words into the message box, never sends), pane (the pane beside the chat:
 * previewpane.js; none in a page without it) }
 * → { el (the bar's button, hidden while there is nothing to preview), refresh() (read the candidates and the state
 *   again), open(), turn(runs) (the chat's turn runs or ended: read again at its end), stop() (the page went) }
 */
export function createPreview(o) {
  const dot = h('span.chat-pvdot', { 'aria-hidden': 'true' });
  const word = h('span.chat-pvword', 'Preview');
  const el = h('button.btn.ghost.chat-pvbtn', { type: 'button', title: 'Preview', 'aria-label': 'Preview', onclick: () => open() }, icon('play', { size: 16 }), word, dot);
  // Built hidden: shown once GET /api/preview/candidates says there is something to preview (docs/PREVIEW.md).
  el.hidden = true;
  // The computer this chat is on, kept from its opening: every preview call goes there, also when another screen is
  // opened meanwhile (lib.js at; null: this computer).
  const home = o.machine !== undefined ? o.machine : machine.current ?? null;
  const papi = (p, ...rest) => api(atOf(home, p), ...rest);
  keepPut(o.id, o.put); // the card in the chat puts "Ask the chat to fix it" into this chat's box
  let cands = null; // the chat's candidates as last read: { show, project, picked, standing, list }
  const q = `chat=${encodeURIComponent(o.id)}`;
  let at = null; // the candidate this sheet is about (the routes' `at`), or null: the chat's pick or its one folder
  const who = () => ({ chat: o.id, ...(at ? { at } : {}) });
  const qs = () => `${q}${at ? `&at=${encodeURIComponent(at)}` : ''}`;
  let now = null; // the last state read
  const pane = o.pane || null;
  let sheetDone = null; // closes the open sheet (the site that became ready opens beside the chat instead)
  const paintButton = () => {
    const on = !!now && (now.state === 'running' || now.state === 'starting');
    el.dataset.state = now ? now.state : '';
    el.title = buttonTitle(now);
    el.setAttribute('aria-label', buttonTitle(now));
    fill(word, now && now.state === 'starting' ? 'Starting…' : 'Preview');
    dot.hidden = !on;
  };
  // A Reload that waited for the app ends: said once, by whichever look (the sheet's or the pane's) hears it first.
  const news = (was, s) => {
    const t = restartNews(was, s);
    if (t) toast(t, { kind: s.restart.state === 'failed' ? 'error' : 'info' });
  };
  const read = async () => {
    const was = now;
    now = await papi(`/api/preview?${qs()}`);
    news(was, now);
    paintButton();
    if (pane) {
      // Ready while the sheet waited for it: on a wide screen the site opens beside the chat (design B, section 5).
      const ready = was && was.state === 'starting' && now.state === 'running' && now.open && now.kind !== 'random' && now.frame !== 'refused';
      if (ready && sheetDone && pane.show(now)) sheetDone(null);
      else pane.sync(now);
    }
    return now;
  };
  pane?.listen((s) => {
    news(now, s);
    now = s;
    paintButton();
  });
  // Several candidates and none picked: the button names the one that is live or starting (no folder is meant yet).
  const unpicked = () => listOf(cands).length > 1 && !at && !listOf(cands).some((x) => x.id === cands.picked);
  const refresh = async () => {
    try {
      cands = await readCandidates(o.id, home);
    } catch {
      cands = null; // a dashboard without the route: the button of before, always there
    }
    const show = !cands || cands.show !== false;
    el.hidden = !show;
    keepSetUp(o.id, show ? null : () => open({ setUp: true }));
    if (!show) return;
    if (unpicked()) {
      const r = listOf(cands).find((x) => x.state === 'running') || listOf(cands).find((x) => x.state === 'starting');
      now = r ? { state: r.state, name: r.name } : null;
      return paintButton();
    }
    try {
      await read();
    } catch {
      /* the button stays plain: a chat that is not a project, or a computer without the feature */
    }
  };
  // Read again after each turn's end (the chat may have made something to preview) and when the page gets the focus.
  let turning = false;
  const turn = (runs) => {
    if (turning && !runs) refresh();
    turning = !!runs;
  };
  const onFocus = () => refresh();
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('focus', onFocus);

  let sheetOpen = false;
  // how.setUp: "Set up a preview" of the sheet This session: the form "How do I start it?" for the session's folder.
  async function open(how = {}) {
    if (sheetOpen) return;
    sheetOpen = true;
    let listing = false; // the sheet is the list of what can be previewed
    let phone = null; // On my phone: { url, until, qr } (POST /api/preview/phone), shown under the actions
    let dataAgain = false; // Make the demo data again of a database on a server: what to do, said
    const body = h('div.pv');
    let result = null; // the Check shown, or null
    let checking = false;
    let asking = false; // the start-words form is shown
    let held = null; // the port a start needs is held: the 409 "port-taken" answer { port, owner }, said in the sheet
    let devices = null; // a mobile app's Device list (GET /api/preview/devices), or { mobile: false }
    let choosing = false; // the Device list is shown
    let apk = null; // My own phone's APK (GET /api/preview/apk), for a mobile app
    let emu = null; // the Android emulator: { app, setup } (GET /api/preview/emulator), for a mobile app that offers it
    let ios = null; // an app built for iPhone: its block for GitHub's Mac (GET /api/preview/ios), or { show: false }
    let sim = null; // on a Mac, the iPhone simulator: { app, screen } (GET /api/preview/iphone)
    let simShotAt = 0;
    let shotAt = 0; // the emulator picture's turn (a new address every 2 s: the browser fetches it again)
    const onPhone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    let timer = null;
    let close = () => {};
    const stop = () => {
      sheetOpen = false;
      sheetDone = null;
      clearInterval(timer);
      refresh();
    };
    const run = async (fn) => {
      try {
        await fn();
      } catch (e) {
        if (e && e.code === 'command') asking = true;
        else if (e && e.code === 'port-taken') held = e.data; // one line that stays in the sheet, never a toast
        else toast(failText(e), { from: e, kind: 'error' });
      }
      paint();
    };
    const start = (command, ok) => run(async () => {
      asking = false;
      now = await papi('/api/preview/start', { ...who(), ...(command ? { command } : {}), ...(ok ? { ok } : {}) });
      held = null;
      paintButton();
    });
    // Stop it: the program of his own that holds the port ends (POST /api/preview/free), then the preview starts.
    const freeAndStart = () => run(async () => {
      await papi('/api/preview/free', { port: held.port });
      await start();
    });
    let working = false; // the one press of a missing address is under way
    const setAddress = (s) => {
      if (working) return;
      working = true;
      paint();
      run(async () => {
        try {
          const r = await papi('/api/preview/address', { chat: o.id, action: addressAction(s.need.kind) });
          now = r;
          paintButton();
          if (r.done === false && r.why) toast(r.why, { kind: 'error' });
        } finally {
          working = false;
        }
      });
    };
    const runCheck = () => {
      if (checking) return;
      checking = true;
      result = null;
      paint();
      run(async () => {
        try {
          result = await papi('/api/preview/check', { ...who() });
        } finally {
          checking = false;
        }
        await read();
      });
    };
    const showLast = () => run(async () => {
      result = await papi(`/api/preview/check?${qs()}`);
    });
    const ask = (text) => {
      o.put(text);
      close(null);
    };
    const readDevices = async () => {
      devices = await papi(`/api/preview/devices?${qs()}`).catch(() => ({ mobile: false })); // a computer without the route: a website's sheet
    };
    const mobile = () => !!devices && devices.mobile === true;
    const readIos = async () => {
      if (mobile()) ios = await papi(`/api/preview/ios?${qs()}`).catch(() => ios); // a computer without the route: no block
    };
    const iosPost = (what) => run(async () => {
      ios = await papi(`/api/preview/ios/${what}`, { ...who() });
    });
    const iosBusy = () => !!ios && !!ios.run && (ios.run.state === 'running' || ios.run.state === 'fetching');
    const apkHere = () => mobile() && devices.rows.some((r) => r.id === 'phone' && r.press);
    // The APK as it stands; on a phone, a build that just finished downloads at once (the design: "as soon as it is built").
    const setApk = (v) => {
      const was = apk;
      apk = v;
      if (onPhone && was && was.state === 'building' && v && v.state === 'ready' && typeof document !== 'undefined') {
        const a = h('a', { href: v.url, download: v.name });
        if (typeof a.click === 'function') a.click();
      }
    };
    const readApk = async () => {
      if (apkHere()) setApk(await papi(`/api/preview/apk?${qs()}`).catch(() => null));
    };
    const makeApk = () => run(async () => {
      setApk(await papi('/api/preview/apk', { ...who() }));
    });
    const stopApk = () => run(async () => {
      setApk(await papi('/api/preview/apk/stop', { ...who() }));
    });
    // The Android emulator: read for every mobile project (an emulator that runs shows with its Stop even when its row
    // is not offered now, as when it uses the memory itself), or when something of it runs.
    // The sheet stays open the whole way (starting, building, running or failed) and says each step; the device's
    // screen opens on his press of Open, never by itself over the words of a build that still runs.
    const readEmu = async () => {
      if (mobile() || (emu && emu.app && emu.app.state !== 'none')) emu = await papi(`/api/preview/emulator?${qs()}`).catch(() => emu);
    };
    const emuPost = (what, extra = {}) => run(async () => {
      emu = await papi(`/api/preview/emulator/${what}`, { ...who(), ...extra });
      if (what === 'setup' || what === 'remove') await readDevices(); // the row changes with what is set up
      if (what === 'stop' && !(now && now.state === 'running')) pane?.close(); // its screen beside the chat ends with it
      // After Stop the device list shows again (its rows read anew), so the next Open is one press, not Start first.
      if (what === 'stop' && mobile() && !(now && (now.state === 'running' || now.state === 'starting'))) {
        await readDevices();
        choosing = mobile();
      }
      if (emu.reloaded) toast(emuWords(emu.app).line, { kind: emu.reloaded === 'done' ? 'info' : 'error' });
    });
    // The iPhone simulator (a Mac): read where the device list offers it, or while something of it runs.
    const simHere = () => mobile() && devices.rows.some((r) => r.id === 'iphone' && r.press);
    const readSim = async () => {
      if (simHere() || (sim && sim.app && sim.app.state !== 'none')) sim = await papi(`/api/preview/iphone?${qs()}`).catch(() => sim);
    };
    const simPost = (what, extra = {}) => run(async () => {
      choosing = false;
      sim = await papi(`/api/preview/iphone/${what}`, { ...who(), ...extra });
      if (what === 'stop' && !(now && now.state === 'running')) pane?.close();
      if (what === 'stop' && mobile() && !(now && (now.state === 'running' || now.state === 'starting'))) {
        await readDevices();
        choosing = mobile();
      }
      if (sim.reloaded) toast(simWords(sim.app).line, { kind: sim.reloaded === 'done' ? 'info' : 'error' });
    });
    const simBusy = () => !!sim && !!sim.app && (['starting', 'building'].includes(sim.app.state) || (sim.app.reload && sim.app.reload.state === 'busy'));
    const emuOpen = () => run(async () => {
      choosing = false;
      emu = await papi('/api/preview/emulator/open', { ...who() });
      await readEmu();
    });
    // His press on a row: the device is remembered for this project, then the Web look starts as a preview does, or
    // the APK is made for his phone; the emulator is opened, or its set-up shown.
    const pickDevice = (r) => {
      if (r.id === 'android') {
        choosing = false;
        return r.state === 'setup' ? emuPost('setup') : emuOpen();
      }
      if (r.id === 'iphone') return simPost('open');
      return pickWeb(r);
    };
    const pickWeb = (r) => run(async () => {
      devices = await papi('/api/preview/device', { ...who(), device: r.id });
      choosing = false;
      // The Web look and the iPhone look are one web version started two ways: the other one running starts again.
      const web = r.id === 'web' || r.id === 'look';
      const going = now.state === 'running' || now.state === 'starting';
      if (web && going && (now.look === 'iphone') !== (r.id === 'look')) {
        now = await papi('/api/preview/restart', { ...who() });
        paintButton();
      } else if (web && !going) {
        now = await papi('/api/preview/start', { ...who() });
        paintButton();
      }
      if (r.id === 'phone' && !(apk && apk.state === 'building')) setApk(await papi('/api/preview/apk', { ...who() }));
    });
    const chooser = (d) => {
      const row = (r) => {
        const press = pressWords(r, onPhone);
        return h('div.pv-dev', { dataset: { recommended: r.recommended ? 'yes' : 'no', state: r.state } },
          h('div.pv-devtext',
            h('p.pv-devname', r.recommended ? h('span.pv-devmark', { title: RECOMMENDED, 'aria-hidden': 'true' }) : null, r.name),
            h('p.pv-line', r.line)),
          press ? h(`button.btn.${r.recommended ? 'primary' : 'secondary'}`, { type: 'button', onclick: () => pickDevice(r) }, press) : null);
      };
      const kids = [h('p.pv-state', DEVICE_TITLE), ...d.rows.map(row)];
      if (ios && ios.show) kids.push(iosBlock(ios));
      if (d.nothing) kids.push(h('p.pv-line', d.nothing), h('div.pv-actions', h('button.btn.primary', { type: 'button', onclick: () => ask(d.ask) }, NOTHING_PRESS)));
      if (d.away.length) {
        kids.push(h('details.pv-away', h('summary', awayWords(d.away.length)),
          h('ul.pv-awaylist', d.away.map((a) => h('li', h('p', h('strong', a.name), ` ${a.line}`),
            a.ask ? h('button.btn.secondary', { type: 'button', onclick: () => ask(a.ask) }, ADD_WEB_PRESS) : null)))));
      }
      return kids;
    };
    // The iPhone block: GitHub's Mac in one line, its one press, the last run with its pictures and video.
    const iosBlock = (i) => {
      // What it does first; then what is missing (the doctor's line), or what Write writes. On a Mac of his: the Mac,
      // and why that route holds.
      const kids = i.mac ? [h('p.pv-devname', iosMacHead(i.mac.name)), h('p.pv-line', IOS_MAC_READY), h('p.pv-note', i.mac.line)] : [h('p.pv-devname', IOS_HEAD), h('p.pv-line', IOS_READY)];
      // GitHub's own lines only while GitHub's Mac is the route.
      if (!i.mac && i.press === 'write') kids.push(h('p.pv-note', IOS_WRITE_LINE));
      else if (!i.mac && i.cloud.state !== 'ready') kids.push(h('p.pv-note', iosMissing(i.cloud)));
      const w = iosRunWords(i.run);
      if (w) {
        kids.push(h('p.pv-state', { dataset: { tone: w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), w.head), w.line ? h('p.pv-line', { role: 'status' }, w.line) : null);
        const alt = i.run.where ? iosMacPicture(i.run.where) : IOS_PICTURE;
        const pics = (i.run.pictures || []).map((src) => h('img.pv-iosshot', { src: `${src}?${qs()}`, alt, title: alt, loading: 'lazy' }));
        if (pics.length) kids.push(h('div.pv-iospics', pics));
        if (i.run.video) kids.push(h('video.pv-iosvideo', { src: `${i.run.video}?${qs()}`, controls: true, preload: 'metadata', title: IOS_VIDEO, 'aria-label': IOS_VIDEO }));
      }
      const actions = [];
      if (i.press === 'write') actions.push(h('button.btn.secondary', { type: 'button', onclick: () => iosPost('workflow') }, IOS_WRITE));
      if (i.press === 'run') actions.push(h('button.btn.secondary', { type: 'button', onclick: () => iosPost('run') }, i.mac ? iosMacRun(i.mac.name) : IOS_RUN));
      if (i.run && i.run.url) actions.push(h('a.btn.ghost', { href: i.run.url, target: '_blank', rel: 'noopener' }, icon('external', { size: 15 }), IOS_ON_GITHUB));
      if (actions.length) kids.push(h('div.pv-actions', actions));
      if (!i.mac) kids.push(h('p.pv-note', i.cost)); // a Mac of his costs nothing
      return h('div.pv-ios', kids);
    };
    const chooseOrStart = () => {
      if (asksDevice(devices)) {
        choosing = true;
        paint();
      } else start();
    };

    // The APK block: building with its progress, ready with the way onto the phone, or why it did not build.
    const apkBlock = (a) => {
      const w = apkWords(a);
      if (!w) return null;
      const kids = [h('p.pv-state', { dataset: { tone: w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), w.head), w.line ? h('p.pv-line', w.line) : null];
      const actions = [];
      if (a.state === 'building') {
        kids.push(h('p.pv-note', w.note));
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: stopApk }, APK_STOP));
      } else if (a.state === 'ready') {
        if (onPhone) actions.push(h('a.btn.primary', { href: a.url, download: a.name }, APK_INSTALL));
        else if (a.link) {
          if (a.qr) kids.push(h('div.pv-qr', h('div.qrbox', qrSvg(a.qr, 180))));
          kids.push(h('div.pv-addr', h('code.pv-url', a.link)), h('p.pv-note', APK_SIGNED_IN));
          actions.push(h('a.btn.secondary', { href: a.url, download: a.name }, APK_DOWNLOAD));
        } else {
          kids.push(h('p.pv-note', APK_NO_REACH));
          actions.push(h('a.btn.secondary', { href: a.url, download: a.name }, APK_DOWNLOAD));
        }
        kids.push(h('p.pv-note', APK_INSTALL_NOTE), h('p.pv-note', w.note));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: makeApk }, APK_AGAIN));
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: stopApk }, APK_REMOVE));
      } else {
        if (a.tail && a.tail.length) kids.push(h('pre.pv-tail', a.tail.slice(-12).join('\n')));
        actions.push(h('button.btn.primary', { type: 'button', onclick: () => ask(apkFailedMessage(a)) }, 'Ask the chat to fix it'));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: makeApk }, APK_RETRY));
      }
      kids.push(h('div.pv-actions', actions));
      return h('div.pv-apk', kids);
    };
    // The emulator block: the app on it as it stands, with a picture of its screen while it runs.
    // `more`: buttons of the sheet that go into the same row (Device), so that on a phone every button is in sight
    // above the picture of the device's screen.
    const emuBlock = (a, more = []) => {
      const w = emuWords(a);
      if (!w) return null;
      const kids = [h('p.pv-state', { dataset: { tone: w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), w.head), w.line ? h('p.pv-line', { role: 'status' }, w.line) : null];
      if (w.note) kids.push(h('p.pv-note', w.note));
      if (a.state === 'failed' && a.tail && a.tail.length) kids.push(h('pre.pv-tail', a.tail.slice(-12).join('\n')));
      const actions = [];
      const sc = emu.screen && emu.screen.state === 'ready' ? emu.screen : null;
      if (sc && (a.state === 'building' || a.state === 'running')) actions.push(h('button.btn.primary', { type: 'button', onclick: () => openScreen(sc) }, OPEN_SCREEN));
      if (sc && a.state === 'running' && !(now && now.state === 'running')) {
        // The device's Check: one picture and the blank test (the card says what it does not look at).
        actions.push(h('button.btn.secondary', { type: 'button', disabled: checking, onclick: runCheck }, 'Check'));
        if (checking) kids.push(h('p.pv-line.pv-checking', { role: 'status' }, DEVICE_CHECKING));
        if (result) kids.push(h('div.pv-card', card(result)));
      }
      if (a.state === 'running') {
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => emuPost('reload', { how: 'reload' }) }, EMU_RELOAD));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => emuPost('reload', { how: 'restart' }) }, EMU_RESTART));
      }
      if (a.state === 'failed' || a.state === 'stopped') {
        if (a.state === 'failed' && a.tail && a.tail.length) actions.push(h('button.btn.primary', { type: 'button', onclick: () => ask(emuFailedMessage(a)) }, 'Ask the chat to fix it'));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: emuOpen }, EMU_AGAIN));
        if (mobile() && devices.rows.some((r) => r.id === 'web' && r.press)) actions.push(h('button.btn.secondary', { type: 'button', onclick: () => pickWeb({ id: 'web' }) }, EMU_WEB));
        actions.push(...more);
        // the app failed or ended, the emulator still runs: its Stop gives the memory back
        if (a.emulator && (a.emulator.state === 'starting' || a.emulator.state === 'ready')) actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => emuPost('stop') }, EMU_STOP));
      } else actions.push(...more, h('button.btn.ghost.danger-text', { type: 'button', onclick: () => emuPost('stop') }, EMU_STOP));
      kids.push(h('div.pv-actions', actions));
      // The picture of its screen comes after the buttons: on a phone they stay in sight.
      if (a.state === 'running') kids.push(h('div.pv-pics', h('img.pv-emushot', { src: `/api/preview/emulator/shot?${qs()}&n=${shotAt}`, alt: EMU_PICTURE, title: EMU_PICTURE })));
      return h('div.pv-emu', kids);
    };
    // The iPhone simulator's block: the app on it as it stands, Open screen, Reload, Restart, Stop, a picture.
    const simBlock = (a, more = []) => {
      const w = simWords(a);
      if (!w) return null;
      const kids = [h('p.pv-state', { dataset: { tone: w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), w.head), w.line ? h('p.pv-line', { role: 'status' }, w.line) : null];
      if (w.note) kids.push(h('p.pv-note', w.note));
      if (a.state === 'failed' && a.tail && a.tail.length) kids.push(h('pre.pv-tail', a.tail.slice(-12).join('\n')));
      const actions = [];
      const sc = sim.screen && sim.screen.state === 'ready' ? sim.screen : null;
      if (sc && (a.state === 'building' || a.state === 'running')) actions.push(h('button.btn.primary', { type: 'button', onclick: () => openScreen(sc) }, OPEN_SCREEN));
      if (a.state === 'running') {
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => simPost('reload', { how: 'reload' }) }, EMU_RELOAD));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => simPost('reload', { how: 'restart' }) }, EMU_RESTART));
      }
      if (a.state === 'failed' || a.state === 'stopped') {
        if (a.state === 'failed' && a.tail && a.tail.length) actions.push(h('button.btn.primary', { type: 'button', onclick: () => ask(emuFailedMessage(a)) }, 'Ask the chat to fix it'));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => simPost('open') }, EMU_AGAIN));
        actions.push(...more);
        if (a.emulator && (a.emulator.state === 'starting' || a.emulator.state === 'ready')) actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => simPost('stop') }, EMU_STOP));
      } else actions.push(...more, h('button.btn.ghost.danger-text', { type: 'button', onclick: () => simPost('stop') }, EMU_STOP));
      kids.push(h('div.pv-actions', actions));
      if (a.state === 'running') kids.push(h('div.pv-pics', h('img.pv-emushot', { src: `/api/preview/iphone/shot?${qs()}&n=${simShotAt}`, alt: SIM_PICTURE, title: SIM_PICTURE })));
      return h('div.pv-emu', kids);
    };
    // The set-up block: what it installs and where, the commands and the licences before his yes; its progress; Remove.
    const setupBlock = (st) => {
      const w = emuSetupWords(st);
      if (!w) return null;
      const kids = [h('p.pv-state', { dataset: { tone: w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), w.head), w.line ? h('p.pv-line', { role: 'status' }, w.line) : null];
      const actions = [];
      if (st.state === 'asking') {
        if (st.commands && st.commands.length) kids.push(h('p.pv-note', 'Hoprig runs:'), h('pre.pv-tail', st.commands.join('\n')));
        for (const l of st.licences || []) kids.push(h('details.pv-away', h('summary', `Licence: ${l.name}`), h('pre.pv-tail', l.text)));
        actions.push(h('button.btn.primary', { type: 'button', onclick: () => emuPost('setup', { seen: st.seen }) }, st.licences && st.licences.length ? EMU_SETUP_YES : EMU_SETUP_GO));
      } else if (st.state === 'running') {
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => emuPost('setup/stop') }, EMU_SETUP_STOP));
      } else if (st.state === 'done') {
        actions.push(h('button.btn.primary', { type: 'button', onclick: emuOpen }, EMU_SETUP_OPEN));
      } else if (st.state === 'failed') {
        if (st.tail && st.tail.length) kids.push(h('pre.pv-tail', st.tail.slice(-12).join('\n')));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => emuPost('setup') }, 'Try again'));
      }
      const own = st.own && (st.own.parts.length || st.own.avd);
      if (own && st.state !== 'running' && st.state !== 'removing') actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => emuPost('remove') }, EMU_REMOVE));
      if (actions.length) kids.push(h('div.pv-actions', actions));
      return h('div.pv-emu', kids);
    };
    const emuBusy = () => !!emu && ((emu.app && ['starting', 'building'].includes(emu.app.state)) || (emu.app && emu.app.reload && emu.app.reload.state === 'busy') || (emu.setup && ['reading', 'running', 'removing'].includes(emu.setup.state)));
    const flutter = () => !!now && now.appKind === 'flutter';
    // Open at phone size: a window of a phone's size on a wide screen; on a phone the page itself is one.
    const openPhoneSize = (e) => {
      if (onPhone || typeof window === 'undefined' || typeof window.open !== 'function') return;
      e.preventDefault();
      window.open(now.open, '_blank', `popup,noopener,width=${PHONE_SIZE.width},height=${PHONE_SIZE.height}`);
    };
    // The runner answers when the tool has: restarted; or no page of the app had connected yet: the press is remembered
    // and sent when one connects (the page beside the chat is loaded again so that it does; "Restarting…" until the
    // tool's line); or no answer in time (the change is not in); or it ended on it and is started again.
    const reload = () => run(async () => {
      now = await papi('/api/preview/reload', { ...who() });
      if (now.reloaded === 'waiting') pane?.reloadPage();
      toast(reloadToast(now), { kind: now.reloaded === 'failed' ? 'error' : 'info' });
      paint();
    });
    // The device's screen: in the pane on a wide screen, else the whole screen (a phone), over the page until its back.
    // The device's screen (sc: { id, state, width, height }: GET /api/preview/emulator .screen): in the pane on a wide
    // screen, else the whole screen (a phone), over the page until its back. Its Reload is the app's hot reload.
    const openScreen = (sc) => {
      const dev = { ...now, id: sc.id, screen: sc };
      if (pane && paneFits() && paneShows(dev) === 'screen' && pane.show(dev)) return close(null);
      close(null);
      const iphone = isIphoneScreen(sc);
      const v = createDeviceScreen({ id: sc.id, name: screenName(dev), full: true, reload: iphone ? simReloadQuiet : reloadQuiet, ...(iphone ? IPHONE_SCREEN : {}) });
      add(document.body, v.el);
    };
    const simReloadQuiet = () => papi('/api/preview/iphone/reload', { ...who(), how: 'reload' }).then((r) => toast(reloadWords(r.app && r.app.reload) || simWords(r.app).line, { kind: r.reloaded === 'done' ? 'info' : 'error' }), (e) => toast(failText(e), { from: e, kind: 'error' }));
    const reloadQuiet = () => papi('/api/preview/emulator/reload', { ...who(), how: 'reload' }).then((r) => toast(reloadWords(r.app && r.app.reload) || emuWords(r.app).line, { kind: r.reloaded === 'done' ? 'info' : 'error' }), (e) => toast(failText(e), { from: e, kind: 'error' }));
    const startAgain = () => run(async () => {
      await papi('/api/preview/stop', { ...who() });
      now = await papi('/api/preview/start', { ...who() });
      paintButton();
    });

    const picture = (p) => h('a.pv-pic', { href: p.url, target: '_blank', rel: 'noopener', title: 'Open full size' },
      h('img', { src: p.url, alt: `${pictureWords(p)}`, loading: 'lazy' }), h('span.pv-piccap', pictureWords(p)));
    const card = (r) => [
      h('p.pv-verdict', { dataset: { tone: r.count || !r.reached ? 'bad' : r.browser === false ? 'busy' : 'ok' } }, r.headline),
      r.lines.length ? h('ul.pv-lines', r.lines.map((t) => h('li', t))) : null,
      ...r.notes.map((t) => h('p.pv-note', t)),
      h('p.pv-note', r.tested),
      r.pictures.length ? h('div.pv-pics', r.pictures.map(picture)) : null,
      // The project's own checks (lint, dead code…): after the site's verdict and pictures, under one closed line.
      r.more && r.more.length ? h('details.pv-away.pv-more', h('summary', `Checks of the project itself (${r.more.length})`), ...r.more.map((t) => h('p.pv-note', t))) : null,
      h('div.pv-actions',
        r.count ? h('button.btn.primary', { type: 'button', onclick: () => ask(r.fix) }, 'Ask the chat to fix it') : null,
        h('button.btn.secondary', { type: 'button', onclick: runCheck }, 'Check again')),
    ];
    // How do I start it? (also Change the command: his remembered words, {port} where he wrote it). Start waits for words.
    // The form "How it starts": the command of today, the settings that carry the address, the steps before the start,
    // the health path, a sign-in hint and (for an app that names a database) the data. Only a command: started as
    // today; anything more is kept as his recipe for this folder (POST /api/preview/recipe), then started.
    const asker = (s) => {
      const said = Array.isArray(s.asked) ? joinWords(s.asked) : typeof s.command === 'string' ? s.command : Array.isArray(s.command) ? joinWords(s.command) : '';
      const plain = { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: false };
      const val = (f) => String(f.value || '');
      const go = () => run(async () => {
        const words = splitWords(val(input));
        if (!words.length) return;
        const recipe = { run: words };
        // A field counts when he changed it: the names the view had already (detected) are no recipe of his.
        const names = envNames(val(env));
        if (names.join(',') !== envNames((s.envKeys || []).join(',')).join(',')) recipe.addressEnv = names;
        const steps = val(steps_).split('\n').map(splitWords).filter((x) => x.length);
        if (steps.length) recipe.setup = steps;
        if (val(health).trim()) recipe.health = val(health).trim();
        if (val(signin).trim() !== (s.signin || '')) recipe.signin = val(signin).trim() || null;
        if (dataPick === 'real') recipe.data = 'real';
        if (Object.keys(recipe).length > 1) await papi('/api/preview/recipe', { ...who(), recipe });
        await start(words);
      });
      const press = h('button.btn.primary', { type: 'button', onclick: go }, FORM.save);
      const input = h('input.field.pv-cmd', { ...plain, value: said, 'aria-label': 'Command that starts it', placeholder: 'npm run dev', oninput: () => { press.disabled = !splitWords(input.value).length; } });
      press.disabled = !splitWords(said).length;
      const env = h('input.field.pv-cmd.pv-env', { ...plain, value: (s.envKeys || []).join(', '), 'aria-label': FORM.env, placeholder: 'SITE_URL' });
      const steps_ = h('textarea.field.pv-cmd.pv-setup', { rows: 2, autocapitalize: 'off', spellcheck: false, 'aria-label': FORM.setup, placeholder: 'npm run db:seed' });
      const health = h('input.field.pv-cmd.pv-health', { ...plain, 'aria-label': FORM.health, placeholder: '/' });
      const signin = h('input.field.pv-cmd.pv-signin', { ...plain, value: s.signin || '', 'aria-label': FORM.signin, placeholder: 'demo@example.com / demo' });
      let dataPick = 'own';
      const realNote = h('p.pv-note', { role: 'status' });
      const radio = (value, text) => h('label.pv-choice', h('input.pv-data', { type: 'radio', name: 'pv-data', value, checked: value === 'own', onchange: () => {
        dataPick = value;
        fill(realNote, value === 'real' ? DATA_WORDS.DATA_REAL() : null);
      } }), text);
      const named = s.data && s.data.kind && !['none', 'remote'].includes(s.data.kind);
      const label = (t) => h('p.pv-label', t);
      return [
        h('p.pv-line', FORM.line),
        label(FORM.command), input, h('p.pv-note', FORM.commandNote),
        label(FORM.env), env, h('p.pv-note', FORM.envNote),
        label(FORM.setup), steps_, h('p.pv-note', FORM.setupNote),
        label(FORM.health), health, h('p.pv-note', FORM.healthNote),
        label(FORM.signin), signin, h('p.pv-note', FORM.signinNote),
        named ? [label(FORM.data), radio('own', FORM.dataOwn), radio('real', FORM.dataReal), realNote] : null,
        h('div.pv-actions', press, h('button.btn.secondary', { type: 'button', onclick: () => run(async () => {
          await papi('/api/preview/recipe', { ...who(), recipe: null });
          asking = false;
          await read();
        }) }, FORM.forget)),
      ];
    };
    // The project's own start words wait for his yes: shown as they are, allowed for exactly those words, then started.
    const confirmer = (a) => [
      h('p.pv-line', 'This project says how to start it. Hoprig will run this on your computer:'),
      h('code.pv-url', a.text),
      h('p.pv-note', portUseWords(a)), // the port it will use, before his yes
      h('div.pv-actions', h('button.btn.primary', { type: 'button', onclick: () => run(async () => {
        await papi('/api/preview/command', { dir: a.dir, seen: a.seen });
        await start();
      }) }, 'Allow and start')),
    ];
    // Several candidates: the list, a press picks one for this chat (POST /api/preview/pick) and opens its sheet.
    const pick = (x) => run(async () => {
      cands = await papi('/api/preview/pick', { chat: o.id, at: x.id });
      at = x.id;
      listing = false;
      now = null;
      paint();
      await firstLook();
    });
    const toList = () => run(async () => {
      listing = true;
      cands = await readCandidates(o.id, home);
    });
    const head = () => {
      const rows = listOf(cands);
      const cur = at && rows.length > 1 ? rows.find((x) => x.id === at) : null;
      return cur ? h('div.pv-head', h('p.pv-devname', candidateName(cur)), h('button.btn.ghost.pv-all', { type: 'button', onclick: toList }, allWords(rows.length))) : null;
    };
    // The last entry of every Preview sheet: all previews of this computer (allPreviews), with their count.
    let allN = 0;
    const entry = () => (allN > 0 ? h('button.btn.ghost.pv-allentry', { type: 'button', onclick: () => allPreviews(home) }, allEntry(allN)) : null);
    const put = (...k) => fill(body, head(), ...k, entry());
    // On my phone: a QR code of what the phone opens (the link itself on a temporary address; a code once, else).
    const phoneCode = () => run(async () => {
      phone = await papi('/api/preview/phone', { ...who() });
      await read();
    });
    const phoneBlock = (p) => h('div.pv-apk.pv-phone',
      p.qr ? h('div.pv-qr', h('div.qrbox', qrSvg(p.qr, 180))) : null,
      h('div.pv-addr', h('code.pv-url', p.url)),
      h('p.pv-note', now && now.public ? PHONE_SCAN : PHONE_ONCE),
      now && now.public ? null : h('div.pv-actions', h('button.btn.secondary', { type: 'button', onclick: phoneCode }, PHONE_NEW)));
    // The fold Details of a preview that runs: what it is, what the app is told, its data, branch and command.
    const details = (s) => {
      const kids = [h('summary', DETAILS), h('p.pv-note', DEV_SERVER)];
      const idle = s.address && !localAddress(s.address) ? idleWords(s.idleMinutes) : '';
      if (idle) kids.push(h('p.pv-note', idle));
      kids.push(h('p.pv-note', envWords(s.envKeys)));
      const dw = dataWords(s.data);
      if (dw) kids.push(h('p.pv-note', dw));
      if (dataAgain && s.data) kids.push(h('p.pv-line', { role: 'status' }, DATA_WORDS.DATA_AGAIN(s.data)));
      if (s.signin) kids.push(h('p.pv-note', signinWords(s.signin)));
      if (s.branch) kids.push(h('p.pv-note', [s.branch, s.commit].filter(Boolean).join(' · ')));
      if (s.command) kids.push(h('div.pv-addr', h('code.pv-url', Array.isArray(s.command) ? joinWords(s.command) : String(s.command))));
      kids.push(h('div.pv-actions',
        h('button.btn.secondary', { type: 'button', onclick: () => run(async () => { now = await papi('/api/preview/restart', { ...who() }); paintButton(); }) }, RESTART_PRESS),
        h('button.btn.secondary', { type: 'button', onclick: () => { asking = true; paint(); } }, EDIT_PRESS),
        s.data && s.data.kind === 'server' ? h('button.btn.secondary', { type: 'button', onclick: () => { dataAgain = true; paint(); } }, DATA_AGAIN_PRESS) : null));
      if (s.standing) {
        kids.push(h('p.pv-note', STANDING_ON), h('div.pv-actions', h('button.btn.secondary', { type: 'button', onclick: () => run(async () => {
          cands = await papi('/api/preview/standing', { chat: o.id, on: false });
          await read();
        }) }, ASK_AGAIN)));
      }
      // A temporary address while his own domain could give one that stays: today's press, here.
      if (s.public && s.need) kids.push(h('p.pv-note', DOMAIN_LINE), h('div.pv-actions', h('button.btn.secondary', { type: 'button', disabled: working, onclick: () => setAddress(s) }, working ? 'Working…' : s.need.press)));
      return h('details.pv-away.pv-details', kids);
    };
    // What a start asks first: one block per need, then its presses; a start answers ok with the kinds shown.
    const needsView = (s) => {
      const kinds = s.needs.map((n) => n.kind);
      const press = (p) => h(`button.btn.${p.primary ? 'primary' : 'secondary'}`, { type: 'button', onclick: () => {
        if (p.act === 'start') return start(undefined, kinds);
        if (p.act === 'ask') return ask(askDemo(s.name || s.project));
        if (p.act === 'close') return close(null);
        return run(async () => {
          const other = ((await readAll(home)).list || []).find((x) => x.name === p.other && (x.state === 'running' || x.state === 'starting'));
          if (other) await papi('/api/previews/stop', { at: other.id });
          await start(undefined, kinds);
        });
      } }, p.label);
      return [
        ...s.needs.map((n) => {
          const b = needBlock(n);
          return h('div.pv-need', { dataset: { kind: b.kind } }, ...b.lines.map((t) => h('p.pv-line', t)), b.code.length ? h('pre.pv-tail', b.code.join('\n')) : null, b.note ? h('p.pv-note', b.note) : null);
        }),
        h('div.pv-actions', needPresses(s.needs).map(press)),
      ];
    };
    const paint = () => {
      const s = now;
      const w = stateWords(s);
      if (listing) return fill(body, previewList(cands, { pick }) || h('p.pv-line', 'Looking…'), entry());
      if (!s) return put(h('p.pv-line', 'Looking…'));
      if (choosing && mobile()) return put(chooser(devices));
      // The emulator in use (or being set up) is the sheet: the Web look's own block stays below only while it runs.
      const emuShown = !!emu && ((emu.app && emu.app.state !== 'none') || (emu.setup && emu.setup.state !== 'none' && emu.setup.state !== 'done') || (emu.setup && emu.setup.state === 'done' && emu.app && emu.app.state === 'none'));
      // The iPhone simulator in use is the sheet the same way.
      const simShown = !!sim && !!sim.app && sim.app.state !== 'none';
      if (simShown && s.state !== 'running' && s.state !== 'starting') {
        const device = h('button.btn.secondary', { type: 'button', onclick: () => { choosing = true; paint(); } }, DEVICE_ITEM);
        return put(simBlock(sim.app, [device]));
      }
      if (emuShown && s.state !== 'running' && s.state !== 'starting') {
        const device = h('button.btn.secondary', { type: 'button', onclick: () => { choosing = true; paint(); } }, DEVICE_ITEM);
        return put(emu.app && emu.app.state !== 'none' ? emuBlock(emu.app, [device]) : [setupBlock(emu.setup), h('div.pv-actions', device)]);
      }
      if (asking) return put(asker(s));
      if (Array.isArray(s.needs) && s.needs.length && s.state !== 'running' && s.state !== 'starting') return put(needsView(s));
      if (s.ask && s.ask.kind === 'confirm' && (s.state === 'none' || s.state === 'stopped')) return put(confirmer(s.ask));
      const webFail = webBuildWords(s); // a Flutter web build that failed: its first error, and the APK still works
      const kids = [h('p.pv-state', { dataset: { tone: webFail ? 'bad' : w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), webFail ? 'It did not start' : w.head), webFail ? h('p.pv-line', webFail) : w.line ? h('p.pv-line', w.line) : null];
      if (s.state === 'running' && s.address) {
        kids.push(h('div.pv-addr', h('code.pv-url', s.address),
          h('button.btn.icon.ghost', { type: 'button', title: 'Copy', 'aria-label': 'Copy the address', onclick: async () => toast(await copyText(s.address) ? 'Copied' : 'The browser did not let the page copy', { kind: 'info' }) }, icon('copy', { size: 16 }))));
      }
      if (s.state === 'running' && s.address) {
        // Who opens the link, and when it stops by itself (docs/PREVIEW.md "The link: who opens it").
        kids.push(h('p.pv-note.pv-who', s.public ? WHO_PUBLIC : WHO_PRIVATE));
        const idle = localAddress(s.address) ? '' : idleWords(s.idleMinutes);
        if (idle) kids.push(h('p.pv-note', idle));
      }
      if (s.state === 'running' && s.address && s.note) kids.push(h('p.pv-note', s.note));
      if ((s.state === 'running' || s.state === 'starting') && s.look === 'iphone') kids.push(h('p.pv-note', LOOK_RUNNING));
      // Lines that come by themselves: the branch moved under it; the app sent the browser to this computer.
      if (s.state === 'running' && s.moved && s.moved.was && s.moved.now) kids.push(h('p.pv-line', { dataset: { tone: 'bad' }, role: 'status' }, movedWords(s.moved)));
      if (s.state === 'running' && s.hint && s.hint.to) kids.push(h('p.pv-line', { dataset: { tone: 'bad' }, role: 'status' }, hintWords(s.hint)));
      if (s.state === 'running' && flutter() && restarting(s)) kids.push(h('p.pv-line.pv-restart', { role: 'status' }, `${RELOAD_BUSY} ${s.restart.state === 'waiting' ? RELOAD_WAITING : ''}`.trim()));
      const notIn = s.state === 'running' && flutter() && s.restart && s.restart.state === 'failed';
      if (notIn) kids.push(h('p.pv-line.pv-restart', { dataset: { tone: 'bad' } }, `${restartFailedWords(s)} ${RESTART_AGAIN_PRESS} builds it again.`));
      if (s.state === 'running' && flutter() && mobile() && devices.noWeb && devices.noWeb.length) kids.push(h('p.pv-note', noWebWords(devices.noWeb, apkHere())));
      const crashed = stoppedBadly(s); // a website that ended by itself with an error: shown as a start that failed
      if ((s.state === 'failed' || webFail || crashed) && s.tail.length) kids.push(h('pre.pv-tail', s.tail.slice(-12).join('\n')));
      const actions = [];
      if (s.state === 'running') {
        if (s.open && s.address) actions.push(h('a.btn.primary', { href: s.open, target: '_blank', rel: 'noopener', ...(flutter() ? { onclick: openPhoneSize } : {}) }, icon('external', { size: 15 }), flutter() && !onPhone ? OPEN_PHONE_SIZE : 'Open'));
        if (s.address) actions.push(h('button.btn.secondary', { type: 'button', onclick: phoneCode }, PHONE_PRESS));
        if (s.open && s.address && pane && paneFits()) actions.push(h('button.btn.secondary', { type: 'button', onclick: () => pane.show(now) && close(null) }, SHOW_BESIDE));
        else if (s.need && s.need.press && !s.public) actions.push(h('button.btn.primary', { type: 'button', disabled: working, onclick: () => setAddress(s) }, working ? 'Working…' : s.need.press));
        actions.push(h('button.btn.secondary', { type: 'button', disabled: checking, onclick: runCheck }, 'Check'));
        if (flutter()) actions.push(h('button.btn.secondary', { type: 'button', title: 'Hot restart of the app', onclick: reload }, RELOAD_PRESS));
        if (notIn) actions.push(h('button.btn.secondary', { type: 'button', onclick: startAgain }, RESTART_AGAIN_PRESS));
        if (mobile()) actions.push(h('button.btn.secondary', { type: 'button', onclick: () => { choosing = true; paint(); } }, DEVICE_ITEM));
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => run(async () => { now = await papi('/api/preview/stop', { ...who() }); result = null; paintButton(); pane?.close(); }) }, 'Stop'));
      } else if (s.state === 'starting') {
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => run(async () => { now = await papi('/api/preview/stop', { ...who() }); paintButton(); pane?.close(); }) }, 'Stop'));
      } else if (s.state === 'failed' && s.retry) {
        // The address service stayed busy: nothing of the project is at fault, so no log and nothing to fix.
        actions.push(h('button.btn.primary', { type: 'button', onclick: () => start() }, 'Try again'));
      } else if (s.state === 'failed' || crashed) {
        actions.push(h('button.btn.primary', { type: 'button', onclick: () => ask(failedMessage(s)) }, 'Ask the chat to fix it'));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => start() }, 'Start again'));
        // A command he typed: the form again, with his words, to put the right ones (they are kept for this project).
        if (Array.isArray(s.asked) && s.asked.length) actions.push(h('button.btn.secondary', { type: 'button', onclick: () => { asking = true; paint(); } }, 'Change the command'));
      } else if (webFail) {
        if (apkHere() && !(apk && apk.state === 'building')) actions.push(h('button.btn.primary', { type: 'button', onclick: makeApk }, GET_APK_PRESS));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => ask(failedMessage(s)) }, 'Ask the chat to fix it'));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => start() }, 'Start again'));
      } else {
        // With Stop it offered for a held port, that is the one filled press; Start stays beside it.
        const startClass = held && portTakenWords(held).stop ? 'secondary' : 'primary';
        actions.push(h(`button.btn.${startClass}`, { type: 'button', onclick: () => (mobile() ? chooseOrStart() : start()) }, 'Start'));
      }
      if (held && s.state !== 'running' && s.state !== 'starting') {
        // The held port: what to do in one line that stays, Stop it for a program of his own, the process id folded.
        const pw = portTakenWords(held, Array.isArray(s.asked) && s.asked.length > 0);
        kids.push(h('p.pv-line', { dataset: { tone: 'bad' }, role: 'status' }, pw.line), pw.more ? h('details.pv-away', h('summary', 'Details'), h('p.pv-note', pw.more)) : null);
        if (pw.stop) actions.unshift(h('button.btn.primary', { type: 'button', onclick: freeAndStart }, 'Stop it'));
      }
      kids.push(h('div.pv-actions', actions));
      // Before a temporary address exists, On my phone makes one.
      if (s.state === 'running' && s.address && localAddress(s.address) && !phone) kids.push(h('p.pv-note', PHONE_MAKES));
      if (s.state === 'running' && phone) kids.push(phoneBlock(phone));
      if (s.state === 'running') kids.push(details(s));
      if (s.state === 'running' && s.check && !checking && !result) kids.push(h('button.pv-last', { type: 'button', onclick: showLast }, s.check.last));
      if (checking) kids.push(h('p.pv-line.pv-checking', { role: 'status' }, checkingWords(s.checking > 1, s.check && s.check.seconds)));
      if (result) kids.push(h('div.pv-card', card(result)));
      if (apk) kids.push(apkBlock(apk));
      if (emuShown) kids.push(emu.app && emu.app.state !== 'none' ? emuBlock(emu.app) : setupBlock(emu.setup));
      if (simShown) kids.push(simBlock(sim.app));
      put(kids);
    };

    // First look; a mobile app asks where to open it (unless the light Web look he chose last time is Recommended
    // again); a project that cannot be started yet asks how; a first press starts it at once.
    const firstLook = async () => {
      await Promise.all([read(), readDevices()]);
      await Promise.all([readApk(), readEmu(), readSim()]);
      readIos().then(paint, () => {}); // gh answers slower than the rest: the list shows first, the iPhone block after
      const emuOn = (!!emu && ((emu.app && emu.app.state !== 'none') || (emu.setup && !['none', 'done'].includes(emu.setup.state)))) || (!!sim && !!sim.app && sim.app.state !== 'none');
      if (!emuOn && (now.state === 'none' || now.state === 'stopped')) {
        // the APK made last time, or a web build that failed, shows first; Start opens the Device list
        // (and a website that crashed: its reason and last lines show, its command is not run again by opening the sheet)
        const kept = (!!apk && apk.state !== 'none') || !!webBuildWords(now) || stoppedBadly(now);
        if (kept) choosing = false;
        else if (asksDevice(devices)) choosing = true;
        else if (now.needCommand || how.setUp) asking = true;
        else await start();
      }
    };
    run(async () => {
      readAll(home).then((r) => {
        allN = Array.isArray(r && r.list) ? r.list.length : 0;
        paint();
      }, () => {});
      cands = await readCandidates(o.id, home).catch(() => cands);
      const rows = listOf(cands);
      if (!how.setUp && rows.length > 1) {
        const picked = rows.find((x) => x.id === (at || cands.picked));
        if (!picked) {
          listing = true;
          return;
        }
        at = picked.id;
      }
      await firstLook();
    });
    let ticks = 0;
    timer = setInterval(() => {
      ticks += 1;
      if (now && (now.state === 'starting' || now.making || checking || restarting(now))) run(read);
      // Ready: a slow look, so that a stop made elsewhere (another tab, the program ended, archived) shows within 5 s
      else if (now && now.state === 'running' && ticks % Math.round(READY_POLL_MS / POLL_MS) === 0) read().then(paint, () => {});
      else if (apk && apk.state === 'building' && ticks % 4 === 0) run(readApk); // a build takes minutes: about once a second
      if (iosBusy() && ticks % 10 === 0) run(readIos); // a run on GitHub's Mac takes minutes: its step, then its pictures
      if (simBusy() && ticks % 3 === 0) run(readSim); // the iPhone simulator starts, the app builds
      else if (sim && sim.app && sim.app.state === 'running' && ticks % 7 === 0) {
        simShotAt += 1;
        run(readSim);
      }
      if (emuBusy() && ticks % 3 === 0) run(readEmu); // the emulator starts, the app builds, the set-up runs
      else if (emu && emu.app && emu.app.state === 'running' && ticks % 7 === 0) {
        shotAt += 1; // a new picture of its screen, about every 2 s
        run(readEmu);
      }
    }, POLL_MS);
    // Several candidates: the first line names the one shown (head), so no subtitle says it again.
    openSheet({ title: 'Preview', subtitle: listOf(cands).length > 1 ? null : now ? now.project : null }, (c) => {
      close = c;
      sheetDone = c;
      paint();
      return body;
    }).then(stop);
  }
  refresh();
  const stopAll = () => {
    keepSetUp(o.id, null);
    keepPut(o.id, null);
    if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('focus', onFocus);
  };
  return { el, refresh, open, turn, stop: stopAll };
}
