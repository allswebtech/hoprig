// The Preview button of a chat and its sheet (design B, lane 5): start the project's site, say how it stands, open it,
// Stop it, and Check it (src/check/look.mjs: pictures at three sizes, page errors, failed requests, sideways scroll).
// Phone first: one column, presses of 44 px. Everything it knows comes from /api/preview on this computer.
import { icon } from '../icons.js';
import { api, copyText, fill, h, openSheet, toast } from '../lib.js';
import { POLL_MS, addressAction, buttonTitle, checkingWords, failedMessage, joinWords, pictureWords, splitWords, stateWords } from './previewwords.js';
import { failText } from './words.js';

/**
 * o: { id (the chat's id), put(text) (puts words into the message box, never sends) }
 * → { el (the bar's button), refresh() (read the state again: the dot), open() }
 */
export function createPreview(o) {
  const dot = h('span.chat-pvdot', { 'aria-hidden': 'true' });
  const word = h('span.chat-pvword', 'Preview');
  const el = h('button.btn.ghost.chat-pvbtn', { type: 'button', title: 'Preview', 'aria-label': 'Preview', onclick: () => open() }, icon('play', { size: 16 }), word, dot);
  const q = `chat=${encodeURIComponent(o.id)}`;
  let now = null; // the last state read
  const paintButton = () => {
    const on = !!now && (now.state === 'running' || now.state === 'starting');
    el.dataset.state = now ? now.state : '';
    el.title = buttonTitle(now);
    el.setAttribute('aria-label', buttonTitle(now));
    fill(word, now && now.state === 'starting' ? 'Starting…' : 'Preview');
    dot.hidden = !on;
  };
  const read = async () => {
    now = await api(`/api/preview?${q}`);
    paintButton();
    return now;
  };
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
    let timer = null;
    let close = () => {};
    const stop = () => {
      sheetOpen = false;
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
      if (asking) return fill(body, asker(s));
      if (s.ask && s.ask.kind === 'confirm' && (s.state === 'none' || s.state === 'stopped')) return fill(body, confirmer(s.ask));
      const kids = [h('p.pv-state', { dataset: { tone: w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), w.head), w.line ? h('p.pv-line', w.line) : null];
      if (s.state === 'running' && s.address) {
        kids.push(h('div.pv-addr', h('code.pv-url', s.address),
          h('button.btn.icon.ghost', { type: 'button', title: 'Copy', 'aria-label': 'Copy the address', onclick: async () => toast(await copyText(s.address) ? 'Copied' : 'The browser did not let the page copy', { kind: 'info' }) }, icon('copy', { size: 16 }))));
      }
      if (s.state === 'running' && s.address && s.note) kids.push(h('p.pv-note', s.note));
      if (s.state === 'failed' && s.tail.length) kids.push(h('pre.pv-tail', s.tail.slice(-12).join('\n')));
      const actions = [];
      if (s.state === 'running') {
        if (s.open) actions.push(h('a.btn.primary', { href: s.open, target: '_blank', rel: 'noopener' }, icon('external', { size: 15 }), 'Open'));
        else if (s.need) actions.push(h('button.btn.primary', { type: 'button', disabled: working, onclick: () => setAddress(s) }, working ? 'Working…' : s.need.press));
        actions.push(h('button.btn.secondary', { type: 'button', disabled: checking, onclick: runCheck }, 'Check'));
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => run(async () => { now = await api('/api/preview/stop', { chat: o.id }); result = null; paintButton(); }) }, 'Stop'));
      } else if (s.state === 'starting') {
        actions.push(h('button.btn.ghost.danger-text', { type: 'button', onclick: () => run(async () => { now = await api('/api/preview/stop', { chat: o.id }); paintButton(); }) }, 'Stop'));
      } else if (s.state === 'failed') {
        actions.push(h('button.btn.primary', { type: 'button', onclick: () => ask(failedMessage(s)) }, 'Ask the chat to fix it'));
        actions.push(h('button.btn.secondary', { type: 'button', onclick: () => start() }, 'Start again'));
      } else {
        actions.push(h('button.btn.primary', { type: 'button', onclick: () => start() }, 'Start'));
      }
      kids.push(h('div.pv-actions', actions));
      if (s.state === 'running' && s.check && !checking && !result) kids.push(h('button.pv-last', { type: 'button', onclick: showLast }, s.check.last));
      if (checking) kids.push(h('p.pv-line.pv-checking', { role: 'status' }, checkingWords(s.checking > 1)));
      if (result) kids.push(h('div.pv-card', card(result)));
      fill(body, kids);
    };

    // First look; a project that cannot be started yet asks how; a first press starts it at once.
    run(async () => {
      await read();
      if (now.state === 'none' || now.state === 'stopped') {
        if (now.needCommand) asking = true;
        else await start();
      }
    });
    timer = setInterval(() => { if (now && (now.state === 'starting' || now.making || checking)) run(read); }, POLL_MS);
    openSheet({ title: 'Preview', subtitle: now ? now.project : null }, (c) => {
      close = c;
      paint();
      return body;
    }).then(stop);
  }
  refresh();
  return { el, refresh, open };
}
