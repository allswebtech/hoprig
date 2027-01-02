// The conversation as it happens: the numbered events of the chat (src/chat/events.mjs) drawn once each, in turns
// (a message of the owner, or a turn Claude starts by itself, and everything up to its end); text that streams and
// is replaced by its final block (same block id); thinking folded with its time; tool cards (tools.js) with a
// subagent's steps inside the call that started it; cards that wait for the owner (asks.js); "Show earlier"; and the
// view stays at the bottom unless the owner scrolled up. A screen reader hears only what is new and whole (a reply,
// a card), never the list as it streams.
import { icon } from '../icons.js';
import { add, ago, api, copyText, dayWords, fill, chatFullTime as fullTime, h, link, timeTip, tipWords, toast, wayLink } from '../lib.js';
import { mdView } from '../mdtext.js';
import { messageFiles } from './attach.js';
import { OUTCOME, askCard } from './asks.js';
import { createWaitDock } from './waitdock.js';
import { pathButton } from './pathmenu.js';
import { imageButton } from './imageview.js';
import { previewEvent } from './previewcard.js';
import { answerLine, waitWords } from '../handsoff.js';
import { taskEndedLine } from './tasknote.js';
import { toolGroups } from './toolgroup.js';
import { outputView, rePaths, toolCard } from './tools.js';
import { thinkingOpen, transcriptView } from './transcript.js';
import { askTitle, failText, modelName, ownMessageView, signInWay, startFold, took, turnErrorWords, turnParts } from './words.js';

const NEAR_PX = 120;

const copyDone = async (text) => toast((await copyText(text)) ? 'Copied' : 'Select it and copy it by hand');
/**
 * A sign of the row under a message: an icon with its name as a tip and for a screen reader. `why()`: the reason it
 * cannot run now (a turn works, a terminal runs the chat), or null; a sign that needs it is greyed with that reason
 * as its tip, and a press says the reason instead of doing it (paintSigns keeps it right as the state changes).
 */
function sign(cls, name, label, run, why = null, said = label) {
  const el = h(`button.btn.ghost.icon.chat-sign.${cls}`, {
    type: 'button', title: label, 'aria-label': said,
    onclick: () => {
      const no = why && why();
      if (no) return toast(`${no[0].toUpperCase()}${no.slice(1)}`); // the tip says it after the sign's name; alone it starts a sentence
      return run();
    },
  }, icon(name, { size: 16 }));
  if (why) {
    el.label = label;
    el.why = why;
    el.classList.add('chat-sign-needs');
    paintSign(el);
  }
  return el;
}
function paintSign(el) {
  const no = el.why();
  if (no) el.setAttribute('aria-disabled', 'true');
  else el.removeAttribute('aria-disabled');
  el.setAttribute('title', no ? `${el.label}: ${no}` : el.label);
}
/** The words of an answer for the browser's own voice: the text without the marks of Markdown. */
const spoken = (t) => String(t).replace(/```[\s\S]*?```/g, ' (a code block) ').replace(/[`*_#>|]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
const voice = () => (typeof globalThis.speechSynthesis === 'object' && globalThis.speechSynthesis && typeof globalThis.SpeechSynthesisUtterance === 'function' ? globalThis.speechSynthesis : null);
/** Read aloud (the browser's own voice: no service, no request); a second press stops. Null where the browser has none. */
function readAloud(textOf) {
  const v = voice();
  if (!v) return null;
  let on = false;
  const el = sign('chat-readbtn', 'volume', 'Read aloud', () => {
    const set = (x) => {
      on = x;
      const label = x ? 'Stop reading' : 'Read aloud';
      el.setAttribute('title', label);
      el.setAttribute('aria-label', label);
      el.setAttribute('aria-pressed', x ? 'true' : 'false');
    };
    v.cancel(); // one voice at a time: another answer's reading stops
    if (on) return set(false);
    const u = new globalThis.SpeechSynthesisUtterance(spoken(textOf()));
    u.onend = () => set(false);
    u.onerror = () => set(false);
    set(true);
    v.speak(u);
  });
  el.setAttribute('aria-pressed', 'false');
  return el;
}
/** A code block of a reply, with its Copy at the top right. */
const codeBlock = (code) => h('div.chat-codewrap', h('pre.md-code', code),
  h('button.btn.icon.ghost.chat-codecopy', { type: 'button', title: 'Copy', 'aria-label': 'Copy this code', onclick: () => copyDone(code) }, icon('copy', { size: 14 })));

const FOLD_LINES = 8;
/** The words of a sent message; one that runs past 8 lines is folded, with Show more (and Show less) under it. */
// A "!" run sent with a message (web/chat/bang.js shellText): "$ cmd", its output indented, then how it ended.
const BANG_RUN = /I ran this command in the session's folder:\n(\$ [^\n]*)\n((?:(?: {4}[^\n]*)?\n)*?)(Exit code -?\d+\.|It was stopped after 5 minutes\.|I stopped it\.|It did not finish\.)/g;
/** The bubble's text with each "!" run as a code block of its command and output (LBL-24); the rest as it is. */
function bangParts(text) {
  const out = [];
  let at = 0;
  for (const m of String(text).matchAll(BANG_RUN)) {
    const lead = 'I ran this command in the session\'s folder:';
    out.push(String(text).slice(at, m.index) + lead);
    const lines = m[2].replace(/\n$/, '').split('\n').map((l) => (l.startsWith('    ') ? l.slice(4) : l));
    out.push(h('pre.chat-shell-out.chat-user-run', [m[1], ...lines].join('\n')));
    out.push(m[3]);
    at = m.index + m[0].length;
  }
  if (!out.length) return [text];
  out.push(String(text).slice(at));
  return out.filter((x) => x !== '');
}
function userBubble(text, files) {
  const body = h('div.chat-usertext', ...bangParts(text));
  const bubble = h('div.chat-user', body);
  const lines = String(text).replace(/\s+$/, '').split('\n').length;
  let more = null;
  const set = (open) => {
    body.dataset.fold = open ? 'open' : 'closed';
    more.setAttribute('aria-expanded', open ? 'true' : 'false');
    fill(more, open ? 'Show less' : 'Show more');
  };
  const need = () => {
    if (more) return;
    more = h('button.chat-more', { type: 'button', 'aria-expanded': 'false', onclick: () => set(body.dataset.fold !== 'open') });
    bubble.insertBefore(more, body.nextSibling);
    set(false);
  };
  if (lines > FOLD_LINES) need();
  else if (String(text).length > 120 && typeof requestAnimationFrame === 'function') {
    // Lines that wrap: measured once the bubble is on the page, again when its width changes. The watch ends once the
    // bubble folds or leaves the page, as the other observers of the chat end theirs.
    let width = -1;
    let watch = null;
    const measure = () => {
      if (more || (width >= 0 && !body.isConnected)) return watch?.disconnect();
      if (!body.clientWidth || body.clientWidth === width) return;
      width = body.clientWidth;
      body.dataset.fold = 'closed';
      if (body.scrollHeight > body.clientHeight + 1) {
        need();
        watch?.disconnect();
      } else delete body.dataset.fold;
    };
    requestAnimationFrame(measure);
    if (typeof ResizeObserver === 'function') (watch = new ResizeObserver(measure)).observe(body);
  }
  if (files) add(bubble, files);
  return bubble;
}
/** Hoprig's own set-up message: the same bubble, its full text one press away. */
function setupBubble(fold, name, files) {
  return h('div.chat-user.chat-startfold', h('p.chat-startsaid', `Hoprig asked the AI to set up ${name} from your brief`),
    h('details.chat-startfull', h('summary', 'Show the full message'), h('div.chat-startfulltext', fold.full)),
    fold.brief ? h('div.chat-startbrief', fold.brief) : null, files);
}
/**
 * o: { scroll (the scrolling element), A (the chat's API path), cwd(), stopTask(id), after(), canRewind(), rewind({ messageId, text }),
 *      who() (the coding tool as a sentence names it: "Claude", "OpenCode"), canStopTask(), modes() (the chat's
 *      permission modes, or null), provider() (the chat's { profile: { name, kind, ownFolder? }, tool, remote }, or null) }
 */
// Hoprig's continue message after a dashboard restart (src/chat/restart.mjs restartPrompt): Hoprig's words to the coding
// tool, drawn as Hoprig's note, live and read back from the transcript alike.
const RESTART_SAID = /^The dashboard restarted while you were working\. /;
// Claude Code's own line after /model ("Set model to `haiku (claude-haiku-5-5)`", "Set model to `Haiku 5.5` for this
// session only"): said as the chip says a model.
const MODEL_SET = /^Set model to `?([A-Za-z0-9.[\]_ -]+?)(?:\s*\([^)]*\))?`?(\s+for this session only)?\.?$/i;
// Claude Code gave up on a provider that sent nothing ("Request timed out. No data arrived for more than 5 minutes. …").
const TIMED_OUT = /^Request timed out\b/i;
/** "Plan B did not answer for 5 minutes, so Claude stopped waiting." */
function timeoutLine(error, who, tool) {
  const m = /more than (\d+) minutes?/i.exec(error);
  const name = who.profile && who.profile.label ? who.profile.label : 'The provider';
  return `${name} did not answer${m ? ` for ${m[1]} minute${m[1] === '1' ? '' : 's'}` : ' in time'}, so ${tool} stopped waiting.`;
}
/** The timeout's line keeps its error, so a line drawn before the chat's state can be said again with its provider. */
const unnamedTimeout = (el, error) => ((el.dataset.error = String(error || '')), el);
/** A line of "trying again…" once the turn has ended without an answer: it tries no more. */
const triedNoMore = (t) => String(t).replace(/;\s*trying again…$/i, '.').replace(/\s*Trying again…$/i, '');

/**
 * A turn that ended in an error: a plain line for a known kind (the tool's own text folded), else the text. `who`:
 * the chat's provider and coding tool ({ profile, tool }), so a refused sign-in offers what fixes it for that provider.
 * `ways`: { again() (sends "Try again."), move() (the provider menu), tool (the coding tool's name) }:
 * a provider that did not answer in time offers both.
 */
function errorView(error, who = {}, ways = {}) {
  if (TIMED_OUT.test(String(error || ''))) {
    const once = (fn) => async (e) => {
      const b = e && e.currentTarget;
      if (b) b.disabled = true;
      try {
        await fn();
      } catch (err) {
        toast(failText(err), { kind: 'error' });
        if (b) b.disabled = false;
      }
    };
    return h('div.chat-item.chat-error',
      h('div.banner.error-box', { role: 'alert' }, icon('alert', { size: 18 }), unnamedTimeout(h(`span${who.profile && who.profile.label ? '' : '.chat-timeout-unnamed'}`, timeoutLine(error, who, ways.tool || 'Claude')), error)),
      h('span.chat-banner-actions',
        ways.again ? h('button.btn.small.primary', { type: 'button', onclick: once(ways.again) }, icon('refresh', { size: 16 }), h('span', 'Try again')) : null,
        ways.move ? h('button.btn.small.secondary', { type: 'button', onclick: () => ways.move() }, icon('swap', { size: 16 }), h('span', 'Move to another provider')) : null),
      h('details.adv', h('summary', 'Details'), h('pre.output', String(error))));
  }
  const known = turnErrorWords(error);
  if (!known) return h('div.chat-item.banner.error-box', { role: 'alert' }, icon('alert', { size: 18 }), h('span', error || 'The reply ended with an error.'));
  const way = known.kind === 'auth' ? signInWay(who.profile, who.tool, { remote: who.remote === true }) : null;
  // The sign-in sheet loads on the press only: the timeline stays free of the settings parts.
  const signIn = !way ? null : way.kind === 'claude-signin'
    ? h('button.btn.small.secondary', { type: 'button', onclick: () => import('../claudelogin.js').then((m) => m.claudeSignIn()) }, 'Sign in again')
    : h('a.btn.small.secondary', { href: link(way.hash) }, 'Open the provider');
  return h('div.chat-item.chat-error',
    h('div.banner.error-box', { role: 'alert' }, icon('alert', { size: 18 }), h('span', known.line)),
    signIn,
    h('details.adv', h('summary', 'Details'), h('pre.output', String(error))));
}

export function createTimeline(o) {
  const who = () => (o.who ? o.who() : 'Claude');
  // One task's Stop only where the coding tool can stop one task (else the turn's Stop is the way).
  const canStop = () => (o.canStopTask ? o.canStopTask() : true);
  const moreSlot = h('div.chat-moreslot');
  const olderBox = h('div.chat-older');
  const list = h('div.chat-list');
  const downBtn = h('button.btn.small.primary.chat-down.hidden', { type: 'button', onclick: () => toBottom(true) }, icon('down', { size: 16 }), h('span', 'New messages'));
  const tools = new Map(); // tool call id → its card
  const asks = new Map(); // request id → its card
  // A card that waits sits where the person types (waitdock.js) and goes back to its mark here when it is answered.
  // It grows or shrinks above the box: whoever was at the bottom of the conversation stays there.
  const dock = createWaitDock({ changed: () => stick && toBottom() });
  let lastPending = null; // the requests the state last said still wait
  const partAsks = new Map(); // a part's card for the owner, by part id (part-ask)
  const setupAsks = new Map(); // a set-up change that asks first, by its id (setup-ask, src/chat/setupdoor.mjs)
  const setupLines = new Map(); // a set-up change's line, by its id: Undo goes from it
  const blocks = new Map(); // block id → its element (live while it streams, then final)
  let backOn = null; // whether the session state has a way back waiting (backWait); null before the first state
  let backBtn = null; // "Go back now" of the newest waiting line, while it is there
  let backLine = null; // the newest waiting line: a later backWait(true) puts the button on it (live, events come first)
  const orphans = new Map(); // agent id → where its steps go when its call is not drawn (an earlier window)
  const said = h('div.chat-sr', { role: 'status', 'aria-live': 'polite' }); // what a screen reader hears
  // The end of the conversation: the living line while a turn runs, then the messages waiting to be read (page.js puts them here).
  const tail = h('div.chat-tail');
  let main = { root: list, group: null }; // where new events go
  let first = 0; // the number of the first event drawn
  let starts = 0; // the times the conversation started over: earlier events asked for before the last are not drawn
  let stick = true;
  let lastSaid = null; // the text of the last message that started a turn (a turn to try again)
  let retryNote = null; // the newest "trying again…" line of the turn, while the turn may still get its answer
  let waysBox = null; // the buttons of the newest timeout box: gone once a later message starts a turn
  let errNote = null; // the newest red line of an error the coding tool wrote: its turn's end says it once, with the ways on
  let asked = false; // a card that waits for the owner came while the view was scrolled up
  let view = null; // the transcript view (transcript.js), made with the root below
  const groups = toolGroups({ view: () => view.now() }); // runs of tool calls as one line (toolgroup.js)
  // On a touch screen the row of actions shows under the newest sent message and under one that was tapped.
  let marking = false;
  function markNewest() {
    if (marking) return;
    marking = true;
    queueMicrotask(() => {
      marking = false;
      const rows = o.scroll.querySelectorAll ? [...o.scroll.querySelectorAll('.chat-userrow')] : [];
      rows.forEach((r, i) => r.classList.toggle('chat-newest', i === rows.length - 1));
    });
  }
  // A tap on an older message shows the rows of its whole turn (chat.css); a press inside one of them (its time) keeps them.
  list.addEventListener('click', (e) => {
    const t = e.target;
    const turn = t && t.closest ? t.closest('.chat-turn') : null;
    if (turn && t.closest('.chat-useracts, .chat-copyturn') && turn.querySelector('.chat-userrow.chat-acts-on')) return;
    const row = t && t.closest ? t.closest('.chat-userrow') : null;
    const keep = row && t.closest('.chat-user') && !t.closest('button, a, summary') ? row : null;
    for (const r of list.querySelectorAll('.chat-userrow.chat-acts-on')) if (r !== keep) r.classList.remove('chat-acts-on');
    if (keep) keep.classList.toggle('chat-acts-on');
  });
  // One Copy under the last reply of a turn (not one beside every block): it copies the turn's replies. On a wide screen
  // it shows when the turn is pointed at; on a touch screen only under the last reply of the conversation, once it ended.
  const after = (el, node) => {
    const kids = [...el.parentNode.children];
    el.parentNode.insertBefore(node, kids[kids.indexOf(el) + 1] || null);
  };
  const why = () => (o.why ? o.why() : null);
  const canBranch = () => !!(o.branch && (!o.canBranch || o.canBranch()));
  /** The owner's first message after the answers of group `g`: a copy from there ends with them (none: the newest turn). */
  function nextMessage(g) {
    const rows = o.scroll.querySelectorAll ? [...o.scroll.querySelectorAll('.chat-userrow')] : [];
    const later = rows.map((r) => ({ id: r.dataset.message, i: Number(r.dataset.i) })).filter((r) => r.id && r.i > (g.lastI ?? Infinity)).sort((a, b) => a.i - b.i);
    return later.length ? later[0].id : null;
  }
  let markingCopy = false;
  function markLastCopy() {
    if (markingCopy) return;
    markingCopy = true;
    queueMicrotask(() => {
      markingCopy = false;
      const rows = list.querySelectorAll ? [...list.querySelectorAll('.chat-copyturn')] : [];
      rows.forEach((r, i) => r.classList.toggle('chat-copy-last', i === rows.length - 1));
    });
  }
  function copyUnder(el, at, i, model = '') {
    const g = el.parentNode;
    if (!g || !el.text.trim()) return;
    if (!g.replies) g.replies = [];
    if (!g.replies.includes(el)) g.replies.push(el);
    const whole = () => g.replies.map((x) => x.text.trim()).filter(Boolean).join('\n\n');
    if (!g.copyRow) {
      // Copy (the answer as text, as written), Branch from here (a copy that ends with this answer), Read aloud, then
      // how long the turn took (at its end) and when the answer came.
      g.copyRow = h('div.chat-copyturn',
        sign('chat-copyreply', 'copy', 'Copy', () => copyDone(whole()), null, 'Copy the reply'),
        canBranch() ? sign('chat-branchbtn', 'git', 'Branch from here', () => o.branch({ before: nextMessage(g) }), why) : null,
        readAloud(whole),
        g.tookSlot = h('span.chat-tookslot'), g.timeSlot = h('span.chat-timeslot'), g.modelSlot = h('span.chat-modelslot'));
    }
    if (Number(at) > 0) {
      g.lastI = Math.max(g.lastI ?? -1, Number(i) || 0);
      fill(g.timeSlot, timeTip(Number(at), { said: 'Answered' }));
    }
    // The model that wrote it, after its time (Verbose only, chat-cards.css), as Claude Code's transcript viewer does.
    const m = String(model || '').slice(0, 100);
    if (m && m !== '<synthetic>') fill(g.modelSlot, h('span.chat-replymodel', { title: m }, modelName(m)));
    after(el, g.copyRow);
    markLastCopy();
  }
  // "Hoprig restarted ..." (src/models/partdoor.mjs) is shown only in a chat that really handed a part: it comes before
  // the first card of a part, or the first call of the parts tool.
  let restartNote = null;
  function showRestart(el) {
    el = groups.outer(el); // a Hoprig note is never folded into a group
    if (!restartNote || !el.parentNode) return;
    el.parentNode.insertBefore(h('p.chat-item.chat-note', restartNote), el);
    restartNote = null;
  }
  const cardOpts = () => ({ cwd: o.cwd(), stopTask: canStop() ? o.stopTask : null, view: view.now, fill: o.fill || null });
  // A retry line of the turn got its answer (a reply or a call came after it): Verbose only (chat-cards.css).
  const gotAnswer = () => {
    if (retryNote && retryNote.el.parentNode) retryNote.el.classList.add('chat-retried');
    retryNote = null;
  };

  // ---------- where an event goes ----------
  function group(at, { auto = false } = {}) {
    // Why it went on is said by the line of the task that ended (task-ended), where it ended.
    at.group = h('section.chat-turn', auto ? h('p.chat-auto', icon('refresh', { size: 13 }), h('span', `${who()} went on by itself`)) : null);
    add(at.root, at.group);
    return at.group;
  }
  const groupOf = (at) => at.group || group(at);
  function container(ev, at) {
    if (!ev.agent) return groupOf(at);
    const card = tools.get(ev.agent);
    if (card) return card.steps;
    let box = orphans.get(ev.agent);
    if (!box) {
      box = h('div.chat-steps', h('p.chat-hint', 'Steps of an agent started earlier'));
      orphans.set(ev.agent, box);
      add(groupOf(at), box);
    }
    return box;
  }

  // ---------- blocks ----------
  const thinkHead = (b) => (b.final ? (Number.isFinite(b.ms) && b.ms > 0 ? `Thought for ${took(b.ms)}` : 'Thought') : 'Thinking…');
  function thinkingEl(blockId, agent) {
    const head = h('span.chat-think-head');
    const body = h('div.chat-think-body');
    const el = h('details.chat-item.chat-think', h('summary', h('span.chat-tool-state', { 'aria-hidden': 'true' }, icon('brain', { size: 16 })), head, h('span.chat-tool-chev', { 'aria-hidden': 'true' }, icon('chevronRight', { size: 14 }))), body);
    Object.assign(el, { head, body, kind: 'thinking', agent });
    fill(head, 'Thinking…');
    el.open = thinkingOpen(view.now());
    return el;
  }
  // A reply's text as Markdown: links, a code block with Copy, a `path` or a link to a file of the folder as a button to
  // the editor, a picture (a Markdown image, a link or a path to a picture file) as a button to the popup that shows it
  // (imageview.js). A link is a picture first, then a file, then a web link (mdtext.js inline).
  const reply = (text) => mdView(text, { rich: true, code: codeBlock, onCode: (t) => imageButton(t, { cwd: o.cwd }) || pathButton(t, { cwd: o.cwd() }),
    onImage: (src, alt) => imageButton(src, { cwd: o.cwd, alt }), onLink: (href, t) => pathButton(href, { cwd: o.cwd(), shown: t }) });
  function textEl() {
    const el = h('div.chat-item.chat-text');
    el.kind = 'text';
    return el;
  }
  // Streaming text is drawn as Markdown at most once a frame.
  const pending = new Set();
  let frame = 0;
  function paintBlock(el) {
    pending.add(el);
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        for (const b of pending) {
          if (b.kind === 'text') fill(b, reply(b.text));
          else fill(b.body, b.text);
        }
        pending.clear();
        follow();
      });
    }
  }
  function liveBlock(blockId, kind, agent, at = main) {
    let el = blocks.get(blockId);
    if (el && el.kind !== kind) el = null; // see draw: the same id again with another kind is another block
    if (!el) {
      el = kind === 'thinking' ? thinkingEl(blockId, agent) : textEl();
      el.text = '';
      el.streamedAt = Date.now();
      el.classList.add('chat-is-streaming');
      blocks.set(blockId, el);
      groups.place(container({ agent }, at), el);
    }
    return el;
  }

  // ---------- one event ----------
  function draw(ev, at) {
    switch (ev.kind) {
      case 'user': {
        // Hoprig's own compact before a move (by: 'hoprig'): never a bubble of the person's; the move's one line says it.
        if (ev.by === 'hoprig') return null;
        lastSaid = ev.text;
        retryNote = null;
        errNote = null;
        waysBox?.remove(); // an older timeout's Try again would send a word into a conversation that went on
        waysBox = null;
        if (RESTART_SAID.test(String(ev.text || ''))) {
          return add(group(at), h('div.chat-item.chat-note.chat-hoprigsaid',
            h('p.chat-startsaid', `Hoprig asked ${who()} to carry on after the restart`),
            h('details.chat-startfull', h('summary', 'Show the full message'), h('div.chat-startfulltext', { style: { textAlign: 'left' } }, ev.text))));
        }
        const g = group(at);
        const { text, files } = ownMessageView(ev.text, Array.isArray(ev.attachments) ? ev.attachments : []);
        const fold = startFold(text);
        const name = (fold && fold.name) || String(o.cwd() || '').split('/').filter(Boolean).pop() || 'the project';
        const shown = messageFiles(files, o.A);
        const bubble = fold ? setupBubble(fold, name, shown) : userBubble(text, shown);
        const m = { messageId: ev.messageId, text: ev.text };
        const can = ev.messageId && o.canRewind();
        // Copy, Edit (the words back in the box, the conversation to before it: Rewind does it and asks as it asks),
        // Rewind to here, Branch from here (a copy up to before it, the words in the copy's box), then when it was sent.
        const acts = h('div.chat-useracts',
          sign('chat-copybtn', 'copy', 'Copy', () => copyDone(text), null, 'Copy this message'),
          can && canBranch() ? sign('chat-editbtn', 'pencil', 'Edit', () => o.rewind({ ...m, edit: true }), why) : null,
          can ? sign('chat-rewindbtn', 'undo', 'Rewind to here', () => o.rewind(m), why) : null,
          ev.messageId && canBranch() ? sign('chat-branchbtn', 'git', 'Branch from here', () => o.branch({ before: ev.messageId, text: ev.text }), why) : null,
          Number(ev.at) > 0 ? timeTip(Number(ev.at), { said: 'Sent' }) : null);
        // A line when the day changes ("Yesterday", "December 3"): before the first message of a day that is not the last one's.
        const day = Number(ev.at) > 0 ? new Date(Number(ev.at)).toDateString() : null;
        if (day && at.day && at.day !== day) g.insertBefore(h('p.chat-item.chat-day', { dataset: { day: String(ev.at) } }, dayWords(Number(ev.at))), null);
        if (day) at.day = day;
        const row = h('div.chat-item.chat-userrow', { dataset: { message: ev.messageId || '', i: String(ev.i ?? '') } }, bubble, acts);
        row.said = text;
        markNewest();
        return add(g, row);
      }
      case 'turn-start':
        if (ev.auto) group(at, { auto: true });
        else groupOf(at);
        return null;
      case 'text':
      case 'thinking': {
        let el = blocks.get(ev.blockId);
        // A block id is the coding tool's message id and the block's place in it; one that comes again with another
        // kind (a stand-in whose numbering started over) is another block, never written into the old one.
        if (el && el.kind !== ev.kind) el = null;
        if (!el) {
          el = ev.kind === 'thinking' ? thinkingEl(ev.blockId, ev.agent) : textEl();
          blocks.set(ev.blockId, el);
          groups.place(container(ev, at), el);
        }
        if (ev.kind === 'text') gotAnswer();
        el.classList.remove('chat-is-streaming');
        el.final = true;
        el.text = ev.text || '';
        if (ev.kind === 'thinking') {
          el.ms = Number.isFinite(ev.durationMs) ? ev.durationMs : el.streamedAt ? Date.now() - el.streamedAt : null;
          fill(el.head, thinkHead(el));
          fill(el.body, el.text || h('span.chat-hint', `${who()} did not show what it thought.`));
        } else {
          fill(el, reply(el.text));
          if (!ev.agent) copyUnder(el, ev.at, ev.i, ev.model);
        }
        return el;
      }
      case 'tool': {
        let card = tools.get(ev.id);
        if (card) card.finish(ev);
        else {
          card = toolCard(ev, cardOpts());
          tools.set(ev.id, card);
          groups.place(container(ev, at), card);
          if (/^mcp__hoprig-parts__/.test(ev.name || '')) showRestart(card);
        }
        gotAnswer();
        return card;
      }
      case 'tool-result': {
        const card = tools.get(ev.id);
        if (!card) return null;
        card.result(ev);
        if (card.cancelledAsk) foldCancelled(card.cancelledAsk); // closed and waiting for this: said by the card now
        return null;
      }
      case 'ask': {
        // Always in the main conversation, where it is seen, even when an agent asks: its mark here, the card itself
        // where the person types while it waits (waitdock.js).
        const mark = h('span.chat-askplace', { 'aria-hidden': 'true' });
        add(groupOf(at), mark);
        const had = asks.get(ev.request);
        if (had) {
          // Drawn before its place was: it came with a page that started over (waiting) and this is an earlier chunk.
          if (!had.done) (had.place?.remove(), (had.place = mark));
          else if (had.parentNode && !had.dropped) (mark.parentNode.insertBefore(had, mark), mark.remove());
          else mark.remove();
          return had;
        }
        const card = newAsk(ev);
        card.place = mark;
        dock.hold(card);
        return card;
      }
      case 'ask-closed': {
        const card = asks.get(ev.request);
        if (!card) return null;
        const [text, ok] = OUTCOME[ev.outcome] || ['Answered', true];
        const plan = card.classList.contains('chat-ask-plan');
        const question = card.classList.contains('chat-ask-question');
        // An answered OK folds into the tool card it was about (one step, said once: "Ran npm test · allowed by
        // you"). One no longer waited for (Stop, the turn ended) folds once its tool card says how the call ended
        // (foldCancelled); until then, and without a tool card, it stays closed in place.
        const tool = !plan && !question && card.toolId && OUTCOME[ev.outcome] && ev.outcome !== 'cancelled' ? tools.get(card.toolId) : null;
        if (tool) {
          card.done = true;
          card.remove();
          dropAsk(card);
          tool.answered(ok, ev.outcome);
          return null;
        }
        if (ev.outcome === 'cancelled' && !plan && !question && foldCancelled(card)) return null;
        // Answered by Allow everything (src/chat/allanswer.mjs): what it chose, said on the card.
        const said = ev.outcome === 'answered-all' && ev.said ? `${text}: ${ev.said}` : text;
        card.closed(ev.outcome === 'handsoff' || ev.outcome === 'answered-all' ? said : plan ? (ok ? 'You approved the plan' : ev.outcome === 'denied' ? `${who()} keeps planning` : text) : question && ok ? 'You answered' : text, ok, ev.outcome === 'answered-all' ? ev.answers : null);
        if (card.toolId && ev.outcome !== 'cancelled') tools.get(card.toolId)?.answered(ok); // "Wants to write" → "Writing"
        backInPlace(card);
        return null;
      }
      case 'turn-end': {
        const g = groupOf(at);
        // How long the turn took, at the end of its answer's row, with when it began and ended as its tip.
        if (g.tookSlot && Number.isFinite(ev.durationMs) && ev.durationMs >= 1000 && Number(ev.at) > 0) {
          fill(g.tookSlot, tipWords(`took ${took(ev.durationMs)}`, `Began ${fullTime(Number(ev.at) - ev.durationMs)} · ended ${fullTime(Number(ev.at))}`, '.chat-took'));
        }
        if (ev.ok) {
          // Shown in the Verbose view; its dollars only on a provider billed by use (the root's classes decide).
          const { cost, rest } = turnParts(ev);
          if (cost || rest) {
            add(g, h(`p.chat-item.chat-turnend${rest ? '' : '.chat-moneyonly'}`, icon('check', { size: 13 }),
              h('span', cost ? h('span.chat-money', rest ? `${cost} · ` : cost) : null, rest)));
          }
        }
        // The turn is over without an answer: a "trying again…" line of it tries no more.
        if (!ev.ok && retryNote && retryNote.el.parentNode) fill(retryNote.el, triedNoMore(retryNote.text));
        retryNote = null;
        if (ev.ok) {
          // said above
        } else if (ev.stopped || ev.subtype === 'stopped' || ev.error === 'stopped') add(g, h('p.chat-item.chat-note', `You stopped ${who()}.`));
        // A usage limit, or a refused sign-in, is said by the card over the box with what to do next: here one line of what stopped it.
        else if (ev.limited) add(g, h('p.chat-item.chat-note', ev.signin ? 'Stopped: the provider did not accept the sign-in.' : 'Stopped at the provider\'s usage limit.'));
        else {
          // The coding tool's own red line of the same error (read back from its transcript) is not said twice.
          const same = (a, b) => String(a || '').replace(/\s+/g, ' ').trim().slice(0, 200) === String(b || '').replace(/\s+/g, ' ').trim().slice(0, 200);
          if (errNote && errNote.el.parentNode && same(errNote.text, ev.error)) errNote.el.remove();
          // Try again: the message that failed is still in the conversation, so a short word sends it on (not a copy of it).
          const box = errorView(ev.error, (o.provider && o.provider()) || {}, {
            tool: who(), move: o.moveProvider || null,
            again: lastSaid !== null ? () => api(`${o.A}/send`, { text: 'Try again.' }) : null,
          });
          waysBox = box.querySelector('.chat-banner-actions');
          const way = ev.code ? wayLink({ code: ev.code }) : null; // a start that names a place (no-folder: Workspace)
          if (way) add(box, way);
          add(g, box);
        }
        errNote = null;
        at.group = null;
        return null;
      }
      case 'handsoff': {
        // Hands-off (src/chat/handsoff.mjs): what it answered for the owner and why, or why it left the ask to him.
        if (ev.text) {
          // With its time in the head, as the session's bar says it (web/handsoff.js answeredLines).
          const when = Number(ev.at) > 0 ? ` ${ago(Number(ev.at))}` : '';
          const line = [h('strong', `Answered by Hoprig${when}: `), answerLine({ text: ev.text, because: ev.because })];
          // Said once, on the card it answered (closed just before by ask-closed); a line of its own only without one.
          const card = asks.get(ev.request);
          const st = card && card.done ? card.querySelector('.chat-ask-status') : null;
          if (st) return (fill(st, icon('check', { size: 14 }), h('span', ...line)), null);
          return add(groupOf(at), h('p.chat-item.chat-note.ho-done', { role: 'status' }, ev.question ? `${ev.question} → ` : '', ...line));
        }
        // A loop's or an hour's stop is said once, by the bar over the box with its button (web/handsoff.js handsOffBar).
        if (ev.stopped === 'loop' || ev.stopped === 'hour') return null;
        const words = ev.stopped ? waitWords(ev.stopped) : waitWords(ev.waits);
        return words ? add(groupOf(at), h('p.chat-item.chat-note.ho-wait', { role: 'status' }, words)) : null;
      }
      case 'allowed':
        // Allowed by Hoprig itself in bypass mode (a plain delete: src/chat/asks.mjs), in the words of a terminal's page.
        // The command itself for the shell (no tool name), and where it ran when not in the chat's folder; read out.
        // With the call's card (toolId) the card says it, and the row stands under it for Verbose only.
        {
          const lead = ev.by === 'all' ? 'Allowed without asking (Allow everything): ' : 'Allowed by Hoprig in bypass mode: ';
          const what = `${ev.tool && ev.tool !== 'Bash' ? `${ev.tool}: ` : ''}${ev.what || ev.tool}${ev.folder ? ` · in ${ev.folder}` : ''}`;
          const card = ev.toolId ? tools.get(ev.toolId) : null;
          if (!card) return add(groupOf(at), h('p.chat-item.chat-note.chat-allowed', { role: 'status' }, h('strong', lead), what));
          card.allowedBy(ev.by, `${ev.what || ev.tool || ''}${ev.folder ? ` · in ${ev.folder}` : ''}`);
          after(card, h('p.chat-item.chat-note.chat-allowed.chat-allowed-on-card', h('strong', lead), what));
          return null;
        }
      case 'task-ended':
        // A background task ended (or a watch fired): one line where it happened, with a press to the call that started
        // it (tasknote.js). It closes the open run of calls.
        return add(groupOf(at), taskEndedLine(ev, { who: who(), jump }));
      case 'session-changed':
        at.group = null;
        if (ev.by === 'hoprig') return null; // Hoprig's compact: said in the move's one line
        return add(at.root, h('div.chat-item.chat-divider', h('span', ev.reason === 'compact' ? `Conversation compacted: ${who()} goes on from a summary` : ev.reason === 'clear' ? 'Conversation cleared' : ev.reason === 'fork' ? 'Rewound to here' : 'A new conversation')));
      case 'part-ask': {
        // "Use other providers": a part on a provider billed by use waits for the owner's yes (src/models/partdoor.mjs).
        // The status line can take the focus: after a press its buttons go, and the focus goes there, not to the page.
        const status = h('p.chat-ask-status', { role: 'status', tabindex: '-1' });
        const say = async (allow) => {
          // A browser drops the focus of a button it disables: the focus moves to the status line first, at the press.
          // An empty status line is not shown (chat-cards.css), and what is not shown cannot take the focus: it says
          // what is happening before it takes it.
          const pressed = card.contains(document.activeElement) ? document.activeElement : null;
          fill(status, allow ? 'Handing it over…' : 'Telling the lead…');
          if (pressed) status.focus();
          for (const b of card.querySelectorAll('button')) b.disabled = true;
          try {
            await api(`/api/parts/${ev.part}/answer`, { allow });
          } catch (e) {
            for (const b of card.querySelectorAll('button')) b.disabled = false;
            fill(status);
            if (pressed) pressed.focus();
            toast(failText(e), { from: e, kind: 'error' });
          }
        };
        const card = h('section.chat-item.chat-ask.chat-ask-part', { 'aria-label': `Hand a part to ${ev.label}?`, tabindex: '-1' },
          h('div.chat-ask-head', icon('alert', { size: 18 }), h('strong', `Hand a part to ${ev.label}?`)),
          h('p.chat-hint', `${ev.label} is billed by use: this part costs money there. The part: ${ev.partKind}.`),
          ev.brief ? h('p.chat-hint', `What it would do: ${ev.brief}`) : null,
          h('div.chat-ask-actions',
            h('button.btn.small.primary', { type: 'button', onclick: () => say(true) }, 'Yes, hand it over'),
            h('button.btn.small.secondary', { type: 'button', onclick: () => say(false) }, 'No, the lead does it')),
          status);
        partAsks.set(ev.part, card);
        add(groupOf(at), card);
        showRestart(card);
        return card;
      }
      case 'part-ask-kept': {
        // His yes is kept: nothing starts until the lead asks for the part (src/models/partdoor.mjs).
        const card = partAsks.get(ev.part);
        const text = 'Your yes is kept: the part starts when the lead asks for it. If the lead goes on without it, nothing starts.';
        if (!card) return add(groupOf(at), h('p.chat-item.chat-note', text));
        const had = card.contains(document.activeElement);
        for (const b of card.querySelectorAll('button')) b.remove();
        const st = card.querySelector('.chat-ask-status');
        fill(st, text);
        if (had && st) st.focus();
        return null;
      }
      case 'part-ask-closed': {
        const card = partAsks.get(ev.part);
        const text = ev.outcome === 'yes' ? 'You said yes: the part started there.' : ev.outcome === 'no' ? 'You said no: the lead does this part itself.' : ev.outcome === 'lead' ? 'No answer in time: the lead does this part itself. Nothing was started.' : ev.outcome === 'gone' ? 'The lead went on without it. Nothing was started.' : `It could not start: ${ev.why || 'refused'}. The lead does this part itself.`;
        if (!card) return add(groupOf(at), h('p.chat-item.chat-note', text));
        // Answered by keyboard: the focus was on one of its buttons, which go now; it moves to the line that says what
        // happened, so the next Tab goes on from this card and a screen reader reads the answer.
        const had = card.contains(document.activeElement);
        for (const b of card.querySelectorAll('button')) b.remove();
        const st = card.querySelector('.chat-ask-status');
        fill(st, text);
        if (had && st) st.focus();
        return null;
      }
      case 'setup-line': {
        // "Say how to work, in the chat": what a change did, one quiet line; Undo puts back the newest one.
        const had = setupLines.get(ev.id);
        // `open`: a page of the dashboard, for what is his own typing (a key, a sign-in, a password).
        const page = typeof ev.open === 'string' && ev.open.startsWith('#/') ? h('span.chat-note-act', ' ', h('a.btn.secondary.chat-note-btn', { href: ev.open.startsWith('#/m/') ? ev.open : link(ev.open) }, 'Open the page')) : null;
        const undo = ev.undo === true ? h('span.chat-note-act', ' ', h('button.btn.secondary.chat-note-btn', { type: 'button', onclick: (e) => setupUndo(ev.id, e.currentTarget || e.target) }, 'Undo')) : page;
        if (had) {
          fill(had, ev.text, undo);
          return null;
        }
        const el = h('p.chat-item.chat-note.chat-setup-line', { role: 'status' }, ev.text, undo);
        setupLines.set(ev.id, el);
        return add(groupOf(at), el);
      }
      case 'setup-ask': {
        // A change that costs money or lets more run: the owner's tap first (the part card's pattern).
        const status = h('p.chat-ask-status', { role: 'status', tabindex: '-1' });
        const say = async (allow) => {
          const pressed = card.contains(document.activeElement) ? document.activeElement : null;
          fill(status, allow ? 'Changing it…' : 'Leaving it as it is…');
          if (pressed) status.focus();
          for (const b of card.querySelectorAll('button')) b.disabled = true;
          try {
            await api(`/api/chat-setup/${ev.id}/answer`, { allow });
          } catch (e) {
            for (const b of card.querySelectorAll('button')) b.disabled = false;
            fill(status);
            if (pressed) pressed.focus();
            toast(failText(e), { from: e, kind: 'error' });
          }
        };
        const card = h('section.chat-item.chat-ask.chat-ask-setup', { 'aria-label': ev.head || 'Change the set-up?', tabindex: '-1' },
          h('div.chat-ask-head', icon('alert', { size: 18 }), h('strong', ev.head || 'Change the set-up?')),
          ...(Array.isArray(ev.lines) ? ev.lines : []).map((x) => h('p.chat-hint', String(x))),
          ...(Array.isArray(ev.why) ? ev.why : []).map((x) => h('p.chat-hint', String(x))),
          h('div.chat-ask-actions',
            h('button.btn.small.primary', { type: 'button', onclick: () => say(true) }, 'Change it'),
            h('button.btn.small.secondary', { type: 'button', onclick: () => say(false) }, 'Do not change')),
          status);
        setupAsks.set(ev.id, card);
        return add(groupOf(at), card);
      }
      case 'preview-ask':
      case 'preview-ask-closed':
      case 'preview-card': {
        // A preview's cards (src/preview/chattool.mjs): painted by previewcard.js.
        const el = previewEvent(ev, { chat: o.A, cwd: o.cwd() });
        return el ? add(groupOf(at), el) : null;
      }
      case 'setup-ask-closed': {
        const card = setupAsks.get(ev.id);
        const text = String(ev.text || '');
        if (!card) return add(groupOf(at), h('p.chat-item.chat-note', text));
        const had = card.contains(document.activeElement);
        for (const b of card.querySelectorAll('button')) b.remove();
        const st = card.querySelector('.chat-ask-status');
        fill(st, text);
        if (had && st) st.focus();
        return null;
      }
      case 'notice':
        if (ev.topic === 'parts-restart') {
          restartNote = ev.text || null; // said later, and only if a part was handed
          return null;
        }
        // "Compacted" after /compact: the divider says it already.
        if (ev.local && /^\s*Compacted\.?\s*$/i.test(ev.text)) return null;
        // What Claude Code answered by itself (/cost, /context): its text as it wrote it, in a box.
        const model = ev.local ? MODEL_SET.exec(String(ev.text || '').trim()) : null;
        if (model) return add(groupOf(at), h('p.chat-item.chat-note', `Model: ${modelName(model[1].trim())}${model[2] ? ', for this session only' : ''}`));
        if (ev.local) return add(groupOf(at), h('div.chat-item.chat-local', h('p.chat-local-head', icon('terminal', { size: 13 }), h('span', 'Claude Code')), outputView(ev.text, { cls: 'chat-local-text' })));
        // "X is free again. This chat goes back to it when its background work has ended": with the one way to end it now.
        // Only the newest such line has it, and only while that way back still waits (backWait): an old line keeps its words.
        if (ev.topic === 'back-wait' && o.goBack) {
          backBtn?.remove();
          backBtn = backOn === false ? null : goBackBtn();
          backLine = h('p.chat-item.chat-note', ev.text, backBtn);
          return add(groupOf(at), backLine);
        }
        {
          // A link of the page itself (an address starting with #/), drawn as a small button after the text, on the
          // computer whose chat this is (link: #/m/<computer>/… on another one's page).
          const go = ev.link && typeof ev.link.href === 'string' && /^#\//.test(ev.link.href) && ev.link.text ? h('span.chat-note-act', ' ', h('a.btn.secondary.chat-note-btn', { href: link(ev.link.href) }, String(ev.link.text))) : null;
          const el = h(`p.chat-item.chat-note${ev.level === 'error' ? '.chat-is-err' : ''}`, ev.text, go);
          if (/trying again…$/i.test(String(ev.text || ''))) retryNote = { el, text: ev.text };
          if (ev.level === 'error') errNote = { el, text: ev.text };
          return add(groupOf(at), el);
        }
      default:
        return null;
    }
  }
  // Undo of a set-up change (src/chat/setupdoor.mjs): the line says what came of it (a setup-line event).
  async function setupUndo(id, btn) {
    if (btn) btn.disabled = true;
    try {
      const r = await api(`${o.A.replace('/api/chats/', '/api/chat-setup/')}/undo`, { line: id });
      if (r && r.ok === false && r.text) toast(r.text, { kind: 'error' });
    } catch (e) {
      if (btn) btn.disabled = false;
      toast(failText(e), { from: e, kind: 'error' });
    }
  }
  const goBackBtn = () => h('span.chat-note-act', ' ', h('button.btn.secondary.chat-note-btn', { type: 'button', onclick: () => o.goBack() }, 'Go back now'));
  // An OK no longer waited for (Stop, the turn ended): once its tool card says how the call ended ("Did not write …
  // stopped by you") the card goes, so the step is said once; until then it stays, closed (that tool card may never
  // get a result). → whether it went
  function foldCancelled(card) {
    const tool = card.toolId ? tools.get(card.toolId) : null;
    if (!tool) return false;
    if (!tool.ended()) {
      tool.cancelledAsk = card;
      return false;
    }
    tool.cancelledAsk = null;
    card.done = true;
    card.remove();
    dropAsk(card);
    return true;
  }
  // ---------- the cards that wait (waitdock.js) ----------
  function newAsk(ev) {
    const card = askCard(ev, { A: o.A, cwd: o.cwd(), after: o.after, who: who(), modes: o.modes ? o.modes() : null });
    card.toolId = ev.toolId || null;
    asks.set(ev.request, card);
    if (ev.toolId) tools.get(ev.toolId)?.quiet(); // the card shows what it would do: not twice
    asked = true;
    if (ev.agent) add(card, h('p.chat-hint', 'An agent asks this.'));
    return card;
  }
  // A card that no longer waits goes back to its mark in the conversation, answered; one whose place is not drawn
  // (it came with a page that started over) goes under the newest lines, until an earlier chunk draws its place.
  function backInPlace(card) {
    if (!card.done) return;
    const at = card.place;
    card.place = null;
    if (at && at.parentNode) {
      at.parentNode.insertBefore(card, at);
      at.remove();
    } else if (!card.parentNode || dock.el.contains(card)) add(groupOf(main), card);
    dock.paint();
  }
  // A card that went into its tool card (said once there): its mark goes too.
  function dropAsk(card) {
    card.dropped = true;
    card.place?.remove();
    card.place = null;
    dock.paint();
  }
  // Cards that no longer wait (answered elsewhere, or the turn ended) close.
  function closeStale(ids) {
    for (const [r, card] of asks) {
      if (ids.includes(r) || card.done) continue;
      const kind = card.classList.contains('chat-ask-plan') || card.classList.contains('chat-ask-question');
      if (!(!kind && foldCancelled(card))) {
        card.closed('No longer waiting', false);
        backInPlace(card);
      }
    }
  }
  const drawAll = (events, at) => {
    for (const ev of events) draw(ev, at);
  };

  // ---------- what a screen reader hears: a whole reply, a card, an error; once each ----------
  function announce(events) {
    const words = [];
    for (const ev of events) {
      if (ev.agent) continue;
      if (ev.kind === 'text') words.push(`${who()}: ${ev.text.slice(0, 400)}`);
      else if (ev.kind === 'ask') words.push(ev.type === 'permission' ? `${askTitle(ev.tool, ev.input || {}, who())}: it needs your OK` : `${who()} needs your answer: ${ev.title || 'a question'}`);
      else if (ev.kind === 'notice' && (ev.local || ev.level === 'error')) words.push(ev.text.slice(0, 300));
      else if (ev.kind === 'turn-end' && !ev.ok && !ev.stopped) words.push(ev.error || 'The reply ended with an error.');
    }
    if (!words.length) return;
    said.textContent = '';
    requestAnimationFrame(() => (said.textContent = words.slice(-3).join('. ')));
  }

  // ---------- scrolling ----------
  const nearBottom = () => o.scroll.scrollHeight - o.scroll.scrollTop - o.scroll.clientHeight < NEAR_PX;
  const downText = downBtn.querySelector('span');
  function toBottom(force = false) {
    if (force) stick = true;
    requestAnimationFrame(() => (o.scroll.scrollTop = o.scroll.scrollHeight));
    downBtn.classList.add('hidden');
    asked = false;
  }
  /** Something was added: stay at the bottom when the owner was there, else say there is news. */
  function follow() {
    if (stick) return toBottom();
    paintDown();
    downBtn.classList.remove('hidden');
  }
  // While a turn runs the button says the step (Thinking, Writing, Running, Needs your OK), else that there is news.
  function paintDown() {
    const s = o.down ? o.down() : null;
    const ask = !!(s && s.attention) || (!s && asked);
    fill(downText, s ? s.text : asked ? `${who()} needs your OK` : 'New messages');
    downBtn.classList.toggle('chat-down-ask', ask);
  }
  o.scroll.addEventListener('scroll', () => {
    stick = nearBottom();
    if (stick) {
      downBtn.classList.add('hidden');
      asked = false;
    }
  }, { passive: true });

  // ---------- earlier events ----------
  const paintMore = (more) => fill(moreSlot, more ? h('button.btn.small.secondary.chat-more', { type: 'button', onclick: (e) => older(e.currentTarget) }, 'Show earlier messages') : null);
  async function older(btn) {
    btn.disabled = true;
    const at = starts;
    try {
      const r = await api(`${o.A}/older?before=${first}`);
      if (at !== starts) return;
      const h0 = o.scroll.scrollHeight;
      if (r.events.length) {
        // Earlier events go above what is shown: a chunk of their own, first in the box.
        const chunk = h('div.chat-chunk');
        drawAll(r.events, { root: chunk, group: null });
        fill(olderBox, chunk, [...olderBox.children]);
        first = r.events[0].i;
        if (lastPending) closeStale(lastPending); // an ask of the chunk answered later: not one that waits
      }
      paintMore((r.events.length > 0 && first > r.base) || !!r.more);
      o.scroll.scrollTop += o.scroll.scrollHeight - h0; // what was on screen stays where it was
    } catch (e) {
      btn.disabled = false;
      toast(failText(e), { from: e, kind: 'error' });
    }
  }

  const empty = () => h('div.chat-empty', icon('text', { size: 26 }), h('p', `Write what you want, in your own words. ${who()} reads and changes the files of this project, and asks you before anything that needs your OK.`));

  const root = h('div.chat-col.chat-timeline', { dataset: { chat: o.A || '' } }, moreSlot, olderBox, list, tail, said); // data-chat: imageview.js asks this chat for its pictures
  // The groups follow a change of view too: folded again (toolgroup.js).
  view = transcriptView(root, () => ({ cards: [...tools.values(), ...groups.all()], blocks: blocks.values() }));
  /** The card of call `toolId` opens, in its group, and is shown. */
  function jump(toolId) {
    const card = tools.get(toolId);
    if (!card) return;
    groups.reveal(card);
    card.open = true;
    card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    card.classList.add('chat-is-flash');
    setTimeout(() => card.classList.remove('chat-is-flash'), 1600);
  }
  return {
    el: root,
    /** The transcript view now (normal, thinking or verbose), another one (the session menu's), and the dollars. */
    view: view.now,
    setView: view.set,
    billed: view.billed,
    /** Whether the conversation has thinking to show (the menu offers the Thinking view then). */
    thought: () => [...blocks.values()].some((b) => b.kind === 'thinking'),
    /** The owner's messages drawn (for the more menu's Rewind): [{ messageId, text }], oldest first. */
    messages: () => [...o.scroll.querySelectorAll('.chat-userrow')].map((e) => ({ messageId: e.dataset.message, text: e.said || '' })),
    downBtn,
    /** Where a card that waits for the person shows: page.js puts it right above the message box. */
    waitEl: dock.el,
    /** The end of the conversation: the living line, then the messages waiting to be read. */
    tail,
    /** The tail grew or shrank: stay at the bottom where the owner was. A step changed: the jump button says it. */
    settle() {
      if (stick) toBottom();
    },
    status() {
      if (!downBtn.classList.contains('hidden')) paintDown();
    },
    /** Whether tool call `id` runs: false while its OK waits, after a no, and for a start in the background. */
    runs(id) {
      const card = tools.get(id);
      return card ? card.runs() : true;
    },
    asks,
    /** The state changed (a turn began or ended, a terminal took the chat): the signs that need it say whether they can run. */
    paintSigns() {
      for (const el of o.scroll.querySelectorAll ? o.scroll.querySelectorAll('.chat-sign-needs') : []) if (el.why) paintSign(el);
    },
    /** Numbered events: { reset, events, first?, older? } */
    apply(r) {
      if (r.reset) {
        starts++;
        for (const m of [tools, asks, blocks, orphans, partAsks, setupAsks, setupLines]) m.clear();
        dock.clear();
        groups.clear();
        restartNote = null;
        fill(olderBox);
        fill(list);
        main = { root: list, group: null };
        first = r.events.length ? r.events[0].i : r.next || 0;
        paintMore(r.older ?? first > 0);
        if (!r.events.length && !(r.older ?? first > 0)) add(list, empty());
        // What still waits and is older than these events (src/chat/waiting.mjs): its card, before theirs.
        for (const ev of Array.isArray(r.waiting) ? r.waiting : []) if (ev && ev.kind === 'ask' && !asks.has(ev.request)) dock.hold(newAsk(ev));
      } else if (r.events.length) list.querySelector('.chat-empty')?.remove();
      drawAll(r.events, main);
      if (!r.reset) announce(r.events);
      if (r.reset) toBottom(true);
      else if (r.events.length) follow();
    },
    /** The folder became known (the first state): paths drawn before it are said relative to it. */
    folder(cwd) {
      rePaths(list.parentNode || list, cwd);
      // A timeout drawn before the first state (a fresh page gets its events first) names the chat's provider now.
      const who = (o.provider && o.provider()) || {};
      if (who.profile && who.profile.label) {
        for (const box of (list.parentNode || list).querySelectorAll('.chat-timeout-unnamed')) {
          fill(box, timeoutLine(box.dataset.error || '', who, o.who ? o.who() : 'Claude'));
          box.classList.remove('chat-timeout-unnamed');
        }
      }
    },
    /** Live deltas (never numbered). */
    live(evs) {
      for (const ev of evs) {
        if (ev.kind === 'text-delta' || ev.kind === 'thinking-delta') {
          const was = blocks.get(ev.blockId);
          if (was && was.final && was.kind === (ev.kind === 'text-delta' ? 'text' : 'thinking')) continue;
          list.querySelector('.chat-empty')?.remove();
          const el = liveBlock(ev.blockId, ev.kind === 'text-delta' ? 'text' : 'thinking', ev.agent);
          if (ev.kind === 'text-delta') gotAnswer();
          el.text += ev.text || '';
          if (ev.tokens) el.tokens = ev.tokens;
          paintBlock(el);
        } else if (ev.kind === 'tool-start') {
          let card = tools.get(ev.id);
          if (!card) {
            card = toolCard(ev, cardOpts());
            tools.set(ev.id, card);
            groups.place(container(ev, main), card);
            gotAnswer();
            follow();
          }
        } else if (ev.kind === 'tool-progress') tools.get(ev.id)?.progress(ev.elapsedS);
      }
    },
    /** What still streams, from the state (a page that came in the middle of a reply): the whole text so far. */
    liveState(items) {
      for (const b of items || []) {
        if (b.kind === 'text' || b.kind === 'thinking') {
          const el = blocks.get(b.blockId);
          if (el && el.final) continue;
          const live = liveBlock(b.blockId, b.kind, b.agent);
          if ((b.text || '').length >= live.text.length) {
            live.text = b.text || '';
            paintBlock(live);
          }
        } else if (b.kind === 'tool' && b.name && !tools.has(b.id)) this.live([{ kind: 'tool-start', id: b.id, name: b.name, title: b.title, toolKind: b.toolKind, agent: b.agent }]);
        if (b.kind === 'tool' && Number.isFinite(b.elapsedS)) tools.get(b.id)?.progress(b.elapsedS);
      }
    },
    /** The task table: each task on the card of the call that started it. */
    tasks(list2) {
      for (const t of list2 || []) if (t.toolId) tools.get(t.toolId)?.task(t);
    },
    /** The session state's way back (backWait): once nothing waits any more, the waiting line loses its "Go back now". */
    backWait(on) {
      backOn = !!on;
      if (backOn && !backBtn && backLine && o.goBack) {
        backBtn = goBackBtn();
        add(backLine, backBtn);
      } else if (!backOn && backBtn) {
        backBtn.remove();
        backBtn = null;
      }
    },
    /** Cards that no longer wait (answered elsewhere, or the turn ended) close. */
    pending(ids) {
      lastPending = ids;
      closeStale(ids);
    },
    /** The card that waits and shows (the number keys answer it). */
    openAsk() {
      return dock.current();
    },
    jump,
    toBottom,
  };
}
