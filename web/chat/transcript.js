// The transcript view of the conversation (the session menu's Transcript view, as the desktop app's): Normal folds
// every call into its line and hides the thinking, Thinking shows the thinking too, Verbose opens everything with each
// turn's line. Kept per chat in this browser (the chat page keeps it, page.js); a chat with no choice of its own opens
// in Normal. The timeline (timeline.js) draws; this decides what is open.
import { viewOk } from './words.js';

const VIEWS_KEY = 'chat.views'; // [[chatId, view], ...], the newest last; Normal is not kept (it is the default)
const OLD_KEY = 'chat.view'; // the one view for every chat of earlier releases: removed, so every chat starts in Normal
const KEEP = 300;

function views() {
  try {
    if (localStorage.getItem(OLD_KEY) !== null) localStorage.removeItem(OLD_KEY);
  } catch {
    /* a private window */
  }
  try {
    const list = JSON.parse(localStorage.getItem(VIEWS_KEY) || '[]');
    return Array.isArray(list) ? list.filter((e) => Array.isArray(e) && typeof e[0] === 'string' && viewOk(e[1])) : [];
  } catch {
    return [];
  }
}

/** The view kept in this browser for chat `chatId`, else Normal. */
export function keptView(chatId) {
  const hit = chatId ? views().find((e) => e[0] === chatId) : null;
  return hit ? hit[1] : 'normal';
}

/** Keeps view `v` for chat `chatId` (the newest 300 chats); Normal takes the chat out, as it is the default. */
export function keepView(chatId, v) {
  if (!chatId || !viewOk(v)) return;
  const list = views().filter((e) => e[0] !== chatId);
  if (v !== 'normal') list.push([chatId, v]);
  try {
    localStorage.setItem(VIEWS_KEY, JSON.stringify(list.slice(-KEEP)));
  } catch {
    /* a private window: for this page only */
  }
}

/** Whether a thinking block is open in view `v`: Thinking and Verbose both show it ("plus Claude's thinking"). */
export const thinkingOpen = (v) => v === 'thinking' || v === 'verbose';

/**
 * root: the timeline's element (its data-view and data-billed say the rest to the CSS); parts() → { cards, blocks }
 * (the tool cards and the text and thinking blocks drawn) → { now(), set(v), billed(on) }
 */
export function transcriptView(root, parts) {
  let view = 'normal'; // the chat page sets the chat's own (keptView)
  root.dataset.view = view;
  return {
    now: () => view,
    /** Another view, applied only (the chat page keeps it, keepView): every card and thinking block drawn follows it. */
    set(v) {
      if (!viewOk(v)) return;
      view = v;
      root.dataset.view = v;
      const { cards, blocks } = parts();
      for (const card of cards) card.applyView(v);
      for (const b of blocks) if (b.kind === 'thinking') b.open = thinkingOpen(v);
    },
    /** Dollars are said only for a provider billed by use (words.js billed). */
    billed(on) {
      if (on) root.dataset.billed = '1';
      else delete root.dataset.billed;
    },
  };
}
