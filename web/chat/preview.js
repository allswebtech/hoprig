// The Preview button of a chat and its sheet (design B, lane 5): start the project's site, say how it stands, open it,
// Stop it, and Check it (src/check/look.mjs: pictures at three sizes, page errors, failed requests, sideways scroll).
// A mobile app first asks where to open it (the Device list: GET /api/preview/devices); a website never sees it.
// A Flutter app's Web look has Reload (the hot restart) and Open at phone size; My own phone makes the APK
// (GET/POST /api/preview/apk) and gives it to the phone: a download there, a QR code and the link on a wide screen.
// Phone first: one column, presses of 44 px. Everything it knows comes from /api/preview on this computer.
// On a wide screen the running site opens beside the chat (previewpane.js) when it becomes ready, and the sheet's Show
// beside the chat opens it there again; on a phone Open goes to the preview's own tab.
import { icon } from '../icons.js';
import { api, copyText, fill, h, openSheet, qrSvg, toast } from '../lib.js';
import { paneFits } from './previewpane.js';
import { ADD_WEB_PRESS, APK_AGAIN, APK_DOWNLOAD, APK_INSTALL, APK_INSTALL_NOTE, APK_NO_REACH, APK_REMOVE, APK_RETRY, APK_SIGNED_IN, APK_STOP, DEVICE_ITEM, DEVICE_TITLE, NOTHING_PRESS, OPEN_PHONE_SIZE, PHONE_SIZE, POLL_MS, READY_POLL_MS, RECOMMENDED, GET_APK_PRESS, SHOW_BESIDE, RELOAD_BUSY, RELOAD_PRESS, RELOAD_WAITING, RESTART_AGAIN_PRESS, reloadToast, restartFailedWords, restartNews, restarting, addressAction, apkFailedMessage, apkWords, asksDevice, awayWords, buttonTitle, checkingWords, failedMessage, joinWords, noWebWords, pictureWords, pressWords, splitWords, stateWords, webBuildWords } from './previewwords.js';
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
    let devices = null; // a mobile app's Device list (GET /api/preview/devices), or { mobile: false }
    let choosing = false; // the Device list is shown
    let apk = null; // My own phone's APK (GET /api/preview/apk), for a mobile app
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
        else toast(failText(e), { from: e, kind: 'error' });
      }
      paint();
    };
    const start = (command) => run(async () => {
      asking = false;
      now = await api('/api/preview/start', { chat: o.id, ...(command ? { command } : {}) });
      paintButton();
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
    // His press on a row: the device is remembered for this project, then the Web look starts as a preview does, or
    // the APK is made for his phone.
    const pickDevice = (r) => run(async () => {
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
      h('div.pv-actions',
        r.count ? h('button.btn.primary', { type: 'button', onclick: () => ask(r.fix) }, 'Ask the chat to fix it') : null,
        h('button.btn.secondary', { type: 'button', onclick: runCheck }, 'Check again')),
    ];
    const asker = (s) => {
      const input = h('input.field.pv-cmd', { type: 'text', value: joinWords(s.command || s.guess || []), 'aria-label': 'Command that starts it', placeholder: 'npm run dev', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
      const go = () => {
        const words = splitWords(input.value);
        if (words.length) start(words);
      };
      return [
        h('p.pv-line', 'Type the command that starts your site. Hoprig remembers it for this project.'),
        input,
        h('p.pv-note', 'It gets a free port in PORT. If the command takes the port as an option, write {port}.'),
        h('div.pv-actions', h('button.btn.primary', { type: 'button', onclick: go }, 'Start')),
      ];
    };
    // The project's own start words wait for his yes: shown as they are, allowed for exactly those words, then started.
    const confirmer = (a) => [
      h('p.pv-line', 'This project says how to start it. Hoprig will run this on your computer:'),
      h('code.pv-url', a.text),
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
      if ((s.state === 'failed' || webFail) && s.tail.length) kids.push(h('pre.pv-tail', s.tail.slice(-12).join('\n')));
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
      } else if (s.state === 'failed') {
        actions.push(h('button.btn.primary', { type: 'button', onclick: () => ask(failedMessage(s)) }, 'Ask the chat to fix it'));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => start() }, 'Start again'));
      } else if (webFail) {
        if (apkHere() && !(apk && apk.state === 'building')) actions.push(h('button.btn.primary', { type: 'button', onclick: makeApk }, GET_APK_PRESS));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => ask(failedMessage(s)) }, 'Ask the chat to fix it'));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => start() }, 'Start again'));
      } else {
        actions.push(h('button.btn.primary', { type: 'button', onclick: () => (mobile() ? chooseOrStart() : start()) }, 'Start'));
      }
      kids.push(h('div.pv-actions', actions));
      if (s.state === 'running' && s.check && !checking && !result) kids.push(h('button.pv-last', { type: 'button', onclick: showLast }, s.check.last));
      if (checking) kids.push(h('p.pv-line.pv-checking', { role: 'status' }, checkingWords(s.checking > 1, s.check && s.check.seconds)));
      if (result) kids.push(h('div.pv-card', card(result)));
      if (apk) kids.push(apkBlock(apk));
      fill(body, kids);
    };

    // First look; a mobile app asks where to open it (unless the light Web look he chose last time is Recommended
    // again); a project that cannot be started yet asks how; a first press starts it at once.
    run(async () => {
      await Promise.all([read(), readDevices()]);
      await readApk();
      if (now.state === 'none' || now.state === 'stopped') {
        // the APK made last time, or a web build that failed, shows first; Start opens the Device list
        const kept = (!!apk && apk.state !== 'none') || !!webBuildWords(now);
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
