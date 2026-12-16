// What the owner changes in a running chat without a restart (model, effort, ultracode, permission mode) and what
// the chat asks of the running coding tool (context and plan usage). Where the engine cannot change a setting live
// (its capabilities, or the request fails), the coding tool starts again with the conversation resumed once idle.
import { setOwnName } from '../titles.mjs';
import { sdkMode } from './engines/claude-lines.mjs';
import { syncAllMark } from './asks.mjs';

/**
 * Change `chat`'s settings: in the running process where its engine can, else at its next start. → { restart }
 * An effort change always carries the ultracode value (without it Claude Code turns ultracode off).
 */
export async function applySettings(chat, { model, effort, ultracode, mode, lead, others, helpers }) {
  const caps = chat.engine.capabilities;
  const live = () => !!(chat.session && chat.session.alive);
  const tryLive = async (can, fn) => {
    if (!live()) return true; // the next start has it
    if (!can) return false;
    try {
      await fn(chat.session);
      chat.knowSize(); // what it wrote for it (a mode line) is the session's own, not someone else's (growth.mjs)
      return true;
    } catch {
      return false;
    }
  };
  let restart = false;
  // A model sent here is the owner's pick on this chat's provider (chat.mjs modelPickedOn); one of the same value that
  // was no pick yet goes to the running process too, which may run the provider's own model.
  const pickOnly = model !== undefined && model !== null && model === chat.model && !chat.modelPicked();
  if (model !== undefined) chat.modelPickedOn = model ? chat.profile : null;
  if (pickOnly) {
    // Where the provider's own model is another one (or not known here), it gives way to the pick: another auto-compact
    // window, and another model's window: the one a result named for it is not shown for the pick (the page says "Not
    // known yet" until the next result names the pick's, chat.mjs usageView), also after a restart. The provider's own
    // model equal to the pick ran already: its window and its auto-compact window stay.
    const ran = typeof chat.providerModel === 'function' ? chat.providerModel() : null;
    if (ran !== model) {
      if (chat.usage) forgetCompact(chat.usage);
      if (chat.usage) delete chat.usage.contextWindow;
      if (chat.modelWindow) {
        chat.modelWindow = null;
        chat.emit('record');
      }
    }
    if (!(await tryLive(caps.liveModel, (s) => s.setModel(model)))) restart = true;
  }
  if (model !== undefined && model !== chat.model) {
    chat.model = model;
    if (chat.usage) forgetCompact(chat.usage); // another model, another auto-compact window: the next /context answer says it
    chat.autoSeen = false; // auto mode needs a model that has it: learned again from the process's next report
    if (!(await tryLive(caps.liveModel, (s) => s.setModel(model)))) restart = true;
  }
  const effortChanged = effort !== undefined && effort !== chat.effort;
  const ultraChanged = ultracode !== undefined && ultracode !== chat.ultracode;
  if (effortChanged || ultraChanged) {
    if (effortChanged) chat.effort = effort;
    if (ultraChanged) chat.ultracode = ultracode;
    if (!(await tryLive(caps.liveEffort && (!ultraChanged || caps.ultracode), (s) => s.setEffort({ effort: chat.effort, ultracode: chat.ultracode })))) restart = true;
    // A process started without the Workflow tool (chip off) cannot get it back live: it starts again with it.
    if (ultraChanged && chat.ultracode && live() && chat.session.noWorkflow) restart = true;
  }
  // The mode that runs counts too: "Allow all edits in this session" switches the process to Accept edits while the
  // saved mode stays (CHATS-6), and Claude may enter plan mode by itself. A mode that waits for the next start does not.
  const runsOther = mode !== undefined && live() && !!chat.liveMode && !chat.modeLater && sdkMode(mode) !== sdkMode(chat.liveMode);
  if (mode !== undefined && (mode !== chat.permissionMode || runsOther)) {
    chat.permissionMode = mode;
    // His own choice of a mode ends the mode a grant gave: a new process does not get Accept edits again from it.
    if (chat.grants) chat.grants.delete('mode:acceptEdits');
    syncAllMark(chat);
    if (!(await tryLive(caps.liveMode, (s) => s.setMode(mode)))) {
      restart = true;
      // The process keeps its mode until it ends (a process started before Settings allowed bypass refuses it): the
      // page shows the mode chosen, with its note, and Shift+Tab goes on from it.
      if (live()) chat.modeLater = mode;
    } else if (live()) {
      chat.modeLater = null;
      chat.bypass = sdkMode(mode) === 'bypassPermissions';
      chat.liveMode = sdkMode(mode);
      if (chat.bypass) chat.allowPending();
    }
  }
  // Lead's helpers are given at the start only: a change takes effect when the process starts again.
  if (typeof lead === 'boolean' && lead !== chat.lead) {
    chat.lead = lead;
    if (chat.session) restart = true;
  }
  // The ticks are named to the lead at its start: a change is told with the next start.
  if (Array.isArray(others) && JSON.stringify(others) !== JSON.stringify(chat.others)) {
    chat.others = others;
    if (chat.session && chat.lead) restart = true;
  }
  // "Helpers run on" is given at the start, as Lead's helpers are: a change takes effect at the next start.
  if (helpers !== undefined) chat.helpersChosen = true; // said for this chat (the sheet, or by saying it): its folder keeps it
  if (helpers !== undefined && JSON.stringify(helpers) !== JSON.stringify(chat.helpers)) {
    chat.helpers = helpers;
    if (chat.session && chat.lead) restart = true;
  }
  if (restart && chat.session) {
    if (chat.busy()) chat.restart = true;
    else chat.stop();
  }
  chat.emit('record');
  chat.emit('state');
  return { restart };
}

/**
 * One window of the plan's limits (five_hour, seven_day, …) into `limits`: { status, percent used, resetsAt (ms) }.
 * Two sources say it differently (both seen on a subscription sign-in): the live limit line (utilization 0…1, reset
 * in seconds) and the usage request (percent, a date). What one does not say keeps what the other said; a window
 * neither says anything about is left out.
 */
export function mergeLimit(limits, window, { status, percent, resetsAt }) {
  const at = typeof resetsAt === 'string' ? Date.parse(resetsAt) || null : Number.isFinite(resetsAt) ? (resetsAt < 1e12 ? resetsAt * 1000 : resetsAt) : null;
  const now = { status: typeof status === 'string' ? status : null, percent: Number.isFinite(percent) ? percent : null, resetsAt: at };
  const old = limits[window];
  if (!old && now.status === null && now.percent === null && now.resetsAt === null) return;
  limits[window] = { ...old, ...Object.fromEntries(Object.entries(now).filter(([, x]) => x !== null)), at: Date.now() };
}

/** What a /context answer said of the auto-compact window (usageNow): of one process and one model, forgotten when either changes. */
export const COMPACT_KEYS = ['contextRaw', 'compactWindow', 'compactSource', 'compactRaise', 'compactOn'];
export function forgetCompact(usage) {
  for (const k of COMPACT_KEYS) delete usage[k];
}

const RING_MAX = 20;
/** A small record of the last figures of a chat's context and where each came from (to find which window gave a percent). */
export function noteUsage(chat, e) {
  const ring = chat.usageRing || (chat.usageRing = []);
  ring.push({ at: Date.now(), ...e });
  if (ring.length > RING_MAX) ring.shift();
}

// A /context row of the auto-compact window's own: free space up to it, or the buffer kept for compaction. Claude Code
// says what a row is in `kind` ("classify on this, never on the English name"); an older one by its `id`, else its name.
function freeOrBuffer(x) {
  if (typeof x.kind === 'string') return x.kind === 'free' || x.kind === 'buffer';
  if (typeof x.id === 'string') return x.id === 'free_space' || x.id === 'autocompact_buffer' || x.id === 'compact_buffer';
  return /^(free space|autocompact buffer|compact buffer)$/i.test(x.name);
}

/** Context and plan usage, asked of `chat`'s running process (null when it does not run). */
export async function usageNow(chat) {
  if (!chat.session || !chat.engine.capabilities.usage) return null;
  const [context, usage] = await Promise.all([chat.session.contextUsage().catch(() => null), chat.session.usage().catch(() => null)]);
  if (context && Number.isFinite(context.totalTokens)) {
    // The used part against the MODEL's window, which a result names (modelUsage contextWindow, claude-parse.mjs; 1M for
    // a 1M model; kept in the chat's record, chat.mjs knownWindow). Read in 2.1.337: the model's window is what Claude
    // Code gives a status line script (context_window_size) and a result's modelUsage; the terminal's /context and its
    // footer ("N% until auto-compact") measure against the auto-compact window instead. This answer's maxTokens and
    // rawMaxTokens are that auto-compact window (its percentage and its rows "Free space" and "Autocompact buffer" are of
    // it too): kept apart, and said as /context's own row "Auto-compact window" says it (words.js compactAtWords).
    chat.usage.contextUsed = context.totalTokens;
    delete chat.usage.contextPercent;
    delete chat.usage.contextRaw; // the compaction window a record of an older Hoprig kept as the context's
    const at = Number.isFinite(context.rawMaxTokens) && context.rawMaxTokens > 0 ? context.rawMaxTokens : null;
    if (at) chat.usage.compactWindow = at;
    else delete chat.usage.compactWindow;
    if (at && typeof context.autocompactSource === 'string') chat.usage.compactSource = context.autocompactSource.slice(0, 40);
    else delete chat.usage.compactSource;
    const raise = context.loadRaise;
    if (at && raise && Number.isFinite(raise.fromWindow) && Number.isFinite(raise.toWindow)) chat.usage.compactRaise = { from: raise.fromWindow, to: raise.toWindow };
    else delete chat.usage.compactRaise;
    if (typeof context.isAutoCompactEnabled === 'boolean') chat.usage.compactOn = context.isAutoCompactEnabled;
    else delete chat.usage.compactOn;
    const over = context.overLimit || context.over_limit;
    if (over && typeof over.kind === 'string') chat.usage.contextOver = over.kind.slice(0, 40);
    else delete chat.usage.contextOver;
    noteUsage(chat, { source: 'context', used: context.totalTokens, window: context.maxTokens, rawMax: context.rawMaxTokens ?? null, percent: context.percentage });
    // What fills it, as Claude Code's /context counts it (the session rail's Context card, when opened): what is in the
    // window. Free space and the compaction buffer are parts of the auto-compact window, not of the model's: left out.
    const cats = Array.isArray(context.categories) ? context.categories : [];
    chat.usage.contextCategories = cats.filter((x) => x && typeof x.name === 'string' && Number.isFinite(x.tokens) && x.tokens > 0 && !freeOrBuffer(x))
      .slice(0, 20).map((x) => ({ name: x.name.slice(0, 60), tokens: Math.round(x.tokens) }));
  }
  if (usage && usage.rate_limits && typeof usage.rate_limits === 'object') {
    for (const [w, r] of Object.entries(usage.rate_limits)) if (r && typeof r === 'object') mergeLimit(chat.limits, w, { status: r.status, percent: r.utilization, resetsAt: r.resets_at ?? r.resetsAt });
  }
  chat.emit('state');
  return { usage: chat.usageView ? chat.usageView() : chat.usage, limits: chat.limits, subscription: usage ? usage.subscription_type || null : null, limitsKnown: !!(usage && usage.rate_limits_available) };
}

/**
 * The owner names `chat` in the dashboard. The running coding tool is told too where it can (then a terminal that
 * resumes the conversation shows the same name); the name is kept with the chat either way.
 */
export async function renameChat(chat, title) {
  chat.title = title;
  chat.named = true;
  // Kept per conversation in the state folder (titles.mjs), before the coding tool is told: the person's newest rename
  // wins, wherever it was typed; a generated title never wins over it, also after a restart, in every list.
  setOwnName(chat.conversationId, title, chat.file());
  chat.emit('record');
  chat.emit('state');
  if (chat.session && chat.session.alive && chat.engine.capabilities.rename) {
    await chat.session.rename(title).then(() => chat.knowSize(), () => {}); // its custom-title line is the session's own
  }
}
