// Code in the menu (#/chat, the chat page's own address without a chat): it opens the coding chat, as Code does in the
// desktop app. The chat last opened on this device (prefs "chat.last") while its computer answers, else the App chat
// with the latest activity, never a terminal session; with no App chat, the page Code: one sentence, one button.
import { icon } from '../icons.js';
import { fill, h, link, prefs as PREFS } from '../lib.js';
import { openNewSession } from '../newsession-popup.js';
import { emptyState, skeletonRows } from '../shell.js';
import { store as STORE } from '../store.js';
import { forgetHere } from '../trail.js';
import { sideGroups } from './sidebar.js';

const KEY = 'chat.last';
const NO_CHAT = 'No chat yet. New session starts one in a project; it keeps running when you close this page.';
const NO_ANSWER = 'No chat on the computers that answer. Home says which one cannot be reached.';
// A chat's own address (#/chat/<id>, #/m/<computer>/chat/<id>).
const CHAT_RE = /^#(\/m\/[a-z0-9][a-z0-9_-]{0,31})?\/chat\/./;

/** A chat page opened by its address: this device remembers it ({ id, machine }, null: this computer). */
export function rememberChat(id, machine = null, prefs = PREFS) {
  prefs.set(KEY, { id: String(id), machine: machine ?? null });
}

/**
 * The chat Code opens: { chatId, machine } or null. machines: the store's (store.all); last: prefs "chat.last". The
 * list is the session list's (sidebar.js sideGroups: a computer that does not answer adds nothing), newest first.
 */
export function codeTarget(machines, last) {
  const chats = sideGroups(machines, { group: 'none', sort: 'recent' }).flatMap((g) => g.sessions).filter((s) => s.kind === 'chat' && s.chatId);
  const kept = last && typeof last === 'object' ? chats.find((s) => s.chatId === last.id && (s.machine ?? null) === (last.machine ?? null)) : null;
  const s = kept || chats[0];
  return s ? { chatId: s.chatId, machine: s.machine ?? null } : null;
}

// The address just left: the router's own listener runs after this one (app.js adds it after its imports).
let left = null;
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', (e) => {
    try {
      left = e && e.oldURL ? new URL(e.oldURL).hash || '#/' : null;
    } catch {
      left = null;
    }
  });
}

/**
 * The door: ctx from the router (ctx.frame); parts given in for a test: { store, prefs, replace (the address), newSession,
 * left (the address just left) }. Returns its cleanup.
 */
export function viewCode(ctx, parts = {}) {
  const store = parts.store || STORE;
  const prefs = parts.prefs || PREFS;
  const replace = parts.replace || ((to) => location.replace(to));
  const newSession = parts.newSession || (() => openNewSession({}));
  // The browser's Back from a chat: the door would open the same chat again. It goes Home instead.
  if (CHAT_RE.test(String(('left' in parts ? parts.left : left) || ''))) {
    replace('#/');
    return () => {};
  }
  let slot = null;
  const decide = () => {
    const to = codeTarget(store.all, prefs.get(KEY, null));
    if (to) return replace(link(`#/chat/${to.chatId}`, to.machine));
    const silent = store.all.some((m) => m && m.status !== 'online');
    const button = h('button.btn.primary', { type: 'button', onclick: () => newSession() }, icon('plus', { size: 18 }), h('span', 'New session'));
    const empty = emptyState('code', silent ? NO_ANSWER : NO_CHAT, button);
    if (slot) return fill(slot, empty);
    draw(empty);
  };
  const draw = (content) => {
    slot = h('div.code-page', content);
    ctx.frame({ title: 'Code', page: 'chat', intro: 'Code in a chat, on any of your computers.', body: [slot] });
    forgetHere(); // a chat started from here goes back to where he was before, never to Code
  };
  if (store.all.length) {
    decide();
    return () => {};
  }
  // The computers have not answered yet: the page's shape, then one of the above.
  draw(skeletonRows());
  let done = false;
  let off = null;
  off = store.subscribe(() => {
    if (done || !store.all.length) return;
    done = true;
    if (off) off();
    decide();
  });
  if (done) off();
  return () => {
    if (!done) off();
    done = true;
  };
}
