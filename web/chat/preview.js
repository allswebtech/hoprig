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
import { add, api, copyText, fill, h, openSheet, qrSvg, toast } from '../lib.js';
import { paneFits } from './previewpane.js';
import { EMU_AGAIN, EMU_PICTURE, EMU_RELOAD, EMU_REMOVE, EMU_RESTART, EMU_SETUP_GO, EMU_SETUP_OPEN, EMU_SETUP_STOP, EMU_SETUP_YES, EMU_STOP, EMU_WEB, emuFailedMessage, emuSetupWords, emuWords, paneShows, reloadWords } from './previewwords.js';
import { createDeviceScreen } from './devicescreen.js';
import { ADD_WEB_PRESS, DEVICE_CHECKING, APK_AGAIN, APK_DOWNLOAD, APK_INSTALL, APK_INSTALL_NOTE, APK_NO_REACH, APK_REMOVE, APK_RETRY, APK_SIGNED_IN, APK_STOP, DEVICE_ITEM, DEVICE_TITLE, NOTHING_PRESS, OPEN_PHONE_SIZE, PHONE_SIZE, POLL_MS, READY_POLL_MS, RECOMMENDED, GET_APK_PRESS, SHOW_BESIDE, OPEN_SCREEN, screenName, RELOAD_BUSY, RELOAD_PRESS, RELOAD_WAITING, RESTART_AGAIN_PRESS, reloadToast, restartFailedWords, restartNews, restarting, addressAction, apkFailedMessage, apkWords, asksDevice, awayWords, buttonTitle, checkingWords, failedMessage, joinWords, noWebWords, pictureWords, pressWords, splitWords, stateWords, webBuildWords } from './previewwords.js';
import { portTakenWords, portUseWords, stoppedBadly } from '../../src/preview/words.mjs';
import { failText } from './words.js';

/**
 * o: { id (the chat's id), put(text) (puts words into the message box, never sends), pane (the pane beside the chat:
 * previewpane.js; none in a page without it) }
 * → { el (the bar's button), refresh() (read the state again: the dot), open() }
 */
export function createPreview(o) {
  const dot = h('span.chat-pvdot', { 'aria-hidden': 'true' });
  const word = h('span.chat-pvword', 'Preview');
  const el = h('button.btn.ghost.chat-pvbtn', { type: 'button', title: 'Preview', 'aria-label': 'Preview', onclick: () => open() }, icon('play', { size: 16 }), word, dot);
  const q = `chat=${encodeURIComponent(o.id)}`;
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
    now = await api(`/api/preview?${q}`);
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
  const refresh = async () => {
    try {
      await read();
    } catch {
      /* the button stays plain: a chat that is not a project, or a computer without the feature */
    }
  };

  let sheetOpen = false;
  async function open() {
    if (sheetOpen) return;
    sheetOpen = true;
    const body = h('div.pv');
    let result = null; // the Check shown, or null
    let checking = false;
    let asking = false; // the start-words form is shown
    let held = null; // the port a start needs is held: the 409 "port-taken" answer { port, owner }, said in the sheet
    let devices = null; // a mobile app's Device list (GET /api/preview/devices), or { mobile: false }
    let choosing = false; // the Device list is shown
    let apk = null; // My own phone's APK (GET /api/preview/apk), for a mobile app
    let emu = null; // the Android emulator: { app, setup } (GET /api/preview/emulator), for a mobile app that offers it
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
    const start = (command) => run(async () => {
      asking = false;
      now = await api('/api/preview/start', { chat: o.id, ...(command ? { command } : {}) });
      held = null;
      paintButton();
    });
    // Stop it: the program of his own that holds the port ends (POST /api/preview/free), then the preview starts.
    const freeAndStart = () => run(async () => {
      await api('/api/preview/free', { port: held.port });
      await start();
    });
    let working = false; // the one press of a missing address is under way
    const setAddress = (s) => {
      if (working) return;
      working = true;
      paint();
      run(async () => {
        try {
          const r = await api('/api/preview/address', { chat: o.id, action: addressAction(s.need.kind) });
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
          result = await api('/api/preview/check', { chat: o.id });
        } finally {
          checking = false;
        }
        await read();
      });
    };
    const showLast = () => run(async () => {
      result = await api(`/api/preview/check?${q}`);
    });
    const ask = (text) => {
      o.put(text);
      close(null);
    };
    const readDevices = async () => {
      devices = await api(`/api/preview/devices?${q}`).catch(() => ({ mobile: false })); // a computer without the route: a website's sheet
    };
    const mobile = () => !!devices && devices.mobile === true;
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
      if (apkHere()) setApk(await api(`/api/preview/apk?${q}`).catch(() => null));
    };
    const makeApk = () => run(async () => {
      setApk(await api('/api/preview/apk', { chat: o.id }));
    });
    const stopApk = () => run(async () => {
      setApk(await api('/api/preview/apk/stop', { chat: o.id }));
    });
    // The Android emulator: read for every mobile project (an emulator that runs shows with its Stop even when its row
    // is not offered now, as when it uses the memory itself), or when something of it runs.
    // The sheet stays open the whole way (starting, building, running or failed) and says each step; the device's
    // screen opens on his press of Open, never by itself over the words of a build that still runs.
    const readEmu = async () => {
      if (mobile() || (emu && emu.app && emu.app.state !== 'none')) emu = await api(`/api/preview/emulator?${q}`).catch(() => emu);
    };
    const emuPost = (what, extra = {}) => run(async () => {
      emu = await api(`/api/preview/emulator/${what}`, { chat: o.id, ...extra });
      if (what === 'setup' || what === 'remove') await readDevices(); // the row changes with what is set up
      if (what === 'stop' && !(now && now.state === 'running')) pane?.close(); // its screen beside the chat ends with it
      // After Stop the device list shows again (its rows read anew), so the next Open is one press, not Start first.
      if (what === 'stop' && mobile() && !(now && (now.state === 'running' || now.state === 'starting'))) {
        await readDevices();
        choosing = mobile();
      }
      if (emu.reloaded) toast(emuWords(emu.app).line, { kind: emu.reloaded === 'done' ? 'info' : 'error' });
    });
    const emuOpen = () => run(async () => {
      choosing = false;
      emu = await api('/api/preview/emulator/open', { chat: o.id });
      await readEmu();
    });
    // His press on a row: the device is remembered for this project, then the Web look starts as a preview does, or
    // the APK is made for his phone; the emulator is opened, or its set-up shown.
    const pickDevice = (r) => {
      if (r.id === 'android') {
        choosing = false;
        return r.state === 'setup' ? emuPost('setup') : emuOpen();
      }
      return pickWeb(r);
    };
    const pickWeb = (r) => run(async () => {
      devices = await api('/api/preview/device', { chat: o.id, device: r.id });
      choosing = false;
      if (r.id === 'web' && now.state !== 'running' && now.state !== 'starting') {
        now = await api('/api/preview/start', { chat: o.id });
        paintButton();
      }
      if (r.id === 'phone' && !(apk && apk.state === 'building')) setApk(await api('/api/preview/apk', { chat: o.id }));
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
      if (d.nothing) kids.push(h('p.pv-line', d.nothing), h('div.pv-actions', h('button.btn.primary', { type: 'button', onclick: () => ask(d.ask) }, NOTHING_PRESS)));
      if (d.away.length) {
        kids.push(h('details.pv-away', h('summary', awayWords(d.away.length)),
          h('ul.pv-awaylist', d.away.map((a) => h('li', h('p', h('strong', a.name), ` ${a.line}`),
            a.ask ? h('button.btn.secondary', { type: 'button', onclick: () => ask(a.ask) }, ADD_WEB_PRESS) : null)))));
      }
      return kids;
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
      if (a.state === 'running') kids.push(h('div.pv-pics', h('img.pv-emushot', { src: `/api/preview/emulator/shot?${q}&n=${shotAt}`, alt: EMU_PICTURE, title: EMU_PICTURE })));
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
      now = await api('/api/preview/reload', { chat: o.id });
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
      const v = createDeviceScreen({ id: sc.id, name: screenName(dev), full: true, reload: reloadQuiet });
      add(document.body, v.el);
    };
    const reloadQuiet = () => api('/api/preview/emulator/reload', { chat: o.id, how: 'reload' }).then((r) => toast(reloadWords(r.app && r.app.reload) || emuWords(r.app).line, { kind: r.reloaded === 'done' ? 'info' : 'error' }), (e) => toast(failText(e), { from: e, kind: 'error' }));
    const startAgain = () => run(async () => {
      await api('/api/preview/stop', { chat: o.id });
      now = await api('/api/preview/start', { chat: o.id });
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
    const asker = (s) => {
      const said = Array.isArray(s.asked) ? joinWords(s.asked) : '';
      const go = () => {
        const words = splitWords(input.value);
        if (words.length) start(words);
      };
      const press = h('button.btn.primary', { type: 'button', onclick: go }, 'Start');
      const input = h('input.field.pv-cmd', { type: 'text', value: said, 'aria-label': 'Command that starts it', placeholder: 'npm run dev', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, oninput: () => { press.disabled = !splitWords(input.value).length; } });
      press.disabled = !splitWords(said).length;
      return [
        h('p.pv-line', 'Type the command that starts your site. Hoprig remembers it for this project.'),
        input,
        h('p.pv-note', 'It gets a free port in PORT. If the command takes the port as an option, write {port}.'),
        h('div.pv-actions', press),
      ];
    };
    // The project's own start words wait for his yes: shown as they are, allowed for exactly those words, then started.
    const confirmer = (a) => [
      h('p.pv-line', 'This project says how to start it. Hoprig will run this on your computer:'),
      h('code.pv-url', a.text),
      h('p.pv-note', portUseWords(a)), // the port it will use, before his yes
      h('div.pv-actions', h('button.btn.primary', { type: 'button', onclick: () => run(async () => {
        await api('/api/preview/command', { dir: a.dir, seen: a.seen });
        await start();
      }) }, 'Allow and start')),
    ];
    const paint = () => {
      const s = now;
      const w = stateWords(s);
      if (!s) return fill(body, h('p.pv-line', 'Looking…'));
      if (choosing && mobile()) return fill(body, chooser(devices));
      // The emulator in use (or being set up) is the sheet: the Web look's own block stays below only while it runs.
      const emuShown = !!emu && ((emu.app && emu.app.state !== 'none') || (emu.setup && emu.setup.state !== 'none' && emu.setup.state !== 'done') || (emu.setup && emu.setup.state === 'done' && emu.app && emu.app.state === 'none'));
      if (emuShown && s.state !== 'running' && s.state !== 'starting') {
        const device = h('button.btn.secondary', { type: 'button', onclick: () => { choosing = true; paint(); } }, DEVICE_ITEM);
        return fill(body, emu.app && emu.app.state !== 'none' ? emuBlock(emu.app, [device]) : [setupBlock(emu.setup), h('div.pv-actions', device)]);
      }
      if (asking) return fill(body, asker(s));
      if (s.ask && s.ask.kind === 'confirm' && (s.state === 'none' || s.state === 'stopped')) return fill(body, confirmer(s.ask));
      const webFail = webBuildWords(s); // a Flutter web build that failed: its first error, and the APK still works
      const kids = [h('p.pv-state', { dataset: { tone: webFail ? 'bad' : w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), webFail ? 'It did not start' : w.head), webFail ? h('p.pv-line', webFail) : w.line ? h('p.pv-line', w.line) : null];
      if (s.state === 'running' && s.address) {
        kids.push(h('div.pv-addr', h('code.pv-url', s.address),
          h('button.btn.icon.ghost', { type: 'button', title: 'Copy', 'aria-label': 'Copy the address', onclick: async () => toast(await copyText(s.address) ? 'Copied' : 'The browser did not let the page copy', { kind: 'info' }) }, icon('copy', { size: 16 }))));
      }
      if (s.state === 'running' && s.address && s.note) kids.push(h('p.pv-note', s.note));
      if (s.state === 'running' && flutter() && restarting(s)) kids.push(h('p.pv-line.pv-restart', { role: 'status' }, `${RELOAD_BUSY} ${s.restart.state === 'waiting' ? RELOAD_WAITING : ''}`.trim()));
      const notIn = s.state === 'running' && flutter() && s.restart && s.restart.state === 'failed';
      if (notIn) kids.push(h('p.pv-line.pv-restart', { dataset: { tone: 'bad' } }, `${restartFailedWords(s)} ${RESTART_AGAIN_PRESS} builds it again.`));
      if (s.state === 'running' && flutter() && mobile() && devices.noWeb && devices.noWeb.length) kids.push(h('p.pv-note', noWebWords(devices.noWeb, apkHere())));
      const crashed = stoppedBadly(s); // a website that ended by itself with an error: shown as a start that failed
      if ((s.state === 'failed' || webFail || crashed) && s.tail.length) kids.push(h('pre.pv-tail', s.tail.slice(-12).join('\n')));
      const actions = [];
      if (s.state === 'running') {
        if (s.open) actions.push(h('a.btn.primary', { href: s.open, target: '_blank', rel: 'noopener', ...(flutter() ? { onclick: openPhoneSize } : {}) }, icon('external', { size: 15 }), flutter() && !onPhone ? OPEN_PHONE_SIZE : 'Open'));
        if (s.open && pane && paneFits()) actions.push(h('button.btn.secondary', { type: 'button', onclick: () => pane.show(now) && close(null) }, SHOW_BESIDE));
        else if (s.need) actions.push(h('button.btn.primary', { type: 'button', disabled: working, onclick: () => setAddress(s) }, working ? 'Working…' : s.need.press));
        actions.push(h('button.btn.secondary', { type: 'button', disabled: checking, onclick: runCheck }, 'Check'));
        if (flutter()) actions.push(h('button.btn.secondary', { type: 'button', title: 'Hot restart of the app', onclick: reload }, RELOAD_PRESS));
        if (notIn) actions.push(h('button.btn.secondary', { type: 'button', onclick: startAgain }, RESTART_AGAIN_PRESS));
        if (mobile()) actions.push(h('button.btn.secondary', { type: 'button', onclick: () => { choosing = true; paint(); } }, DEVICE_ITEM));
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => run(async () => { now = await api('/api/preview/stop', { chat: o.id }); result = null; paintButton(); pane?.close(); }) }, 'Stop'));
      } else if (s.state === 'starting') {
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => run(async () => { now = await api('/api/preview/stop', { chat: o.id }); paintButton(); pane?.close(); }) }, 'Stop'));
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
      if (s.state === 'running' && s.check && !checking && !result) kids.push(h('button.pv-last', { type: 'button', onclick: showLast }, s.check.last));
      if (checking) kids.push(h('p.pv-line.pv-checking', { role: 'status' }, checkingWords(s.checking > 1, s.check && s.check.seconds)));
      if (result) kids.push(h('div.pv-card', card(result)));
      if (apk) kids.push(apkBlock(apk));
      if (emuShown) kids.push(emu.app && emu.app.state !== 'none' ? emuBlock(emu.app) : setupBlock(emu.setup));
      fill(body, kids);
    };

    // First look; a mobile app asks where to open it (unless the light Web look he chose last time is Recommended
    // again); a project that cannot be started yet asks how; a first press starts it at once.
    run(async () => {
      await Promise.all([read(), readDevices()]);
      await Promise.all([readApk(), readEmu()]);
      const emuOn = !!emu && ((emu.app && emu.app.state !== 'none') || (emu.setup && !['none', 'done'].includes(emu.setup.state)));
      if (!emuOn && (now.state === 'none' || now.state === 'stopped')) {
        // the APK made last time, or a web build that failed, shows first; Start opens the Device list
        // (and a website that crashed: its reason and last lines show, its command is not run again by opening the sheet)
        const kept = (!!apk && apk.state !== 'none') || !!webBuildWords(now) || stoppedBadly(now);
        if (kept) choosing = false;
        else if (asksDevice(devices)) choosing = true;
        else if (now.needCommand) asking = true;
        else await start();
      }
    });
    let ticks = 0;
    timer = setInterval(() => {
      ticks += 1;
      if (now && (now.state === 'starting' || now.making || checking || restarting(now))) run(read);
      // Ready: a slow look, so that a stop made elsewhere (another tab, the program ended, archived) shows within 5 s
      else if (now && now.state === 'running' && ticks % Math.round(READY_POLL_MS / POLL_MS) === 0) read().then(paint, () => {});
      else if (apk && apk.state === 'building' && ticks % 4 === 0) run(readApk); // a build takes minutes: about once a second
      if (emuBusy() && ticks % 3 === 0) run(readEmu); // the emulator starts, the app builds, the set-up runs
      else if (emu && emu.app && emu.app.state === 'running' && ticks % 7 === 0) {
        shotAt += 1; // a new picture of its screen, about every 2 s
        run(readEmu);
      }
    }, POLL_MS);
    openSheet({ title: 'Preview', subtitle: now ? now.project : null }, (c) => {
      close = c;
      sheetDone = c;
      paint();
      return body;
    }).then(stop);
  }
  refresh();
  return { el, refresh, open };
}
