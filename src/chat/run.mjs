// The process of a chat (chat.mjs): started once for a message (or a menu, a rewind), heard through hear.mjs, and
// stopped after a quiet while, on Stop, on a restart or when the chat closes. The conversation stays in its
// transcript, so the next start resumes it; nothing but the process is lost.
import fs from 'node:fs';
import { providerEnv } from '../assistant/engine.mjs';
import { priorityEnv, queuedGateway } from '../addons/gatewaypriority.mjs';
import { readProfile } from '../profiles.mjs';
import { tokenTag, wallsNow } from '../routerstate.mjs';
import { startAsHers } from '../assistant/hersignin.mjs';
import { loadConfig } from '../config.mjs';
import { credsDir } from '../workspace/credlinks.mjs';
import { cancelAsks, syncAllMark } from './asks.mjs';
import { forgetCompact } from './controls.mjs';
import { createChatRun, heldBefore, removeChatLeftovers, removeRun, updateRun } from '../runs.mjs';
import { hear, lostWork, processGone } from './hear.mjs';
import { leadPlan, withOthers } from '../models/lead.mjs';
import { modelsFor } from '../models/catalog.mjs';
import { OWN_ADDRESS_LINE, SUBAGENT_MODEL_LINE, dropRoute, fallNames, leadRouteProblem, routeFor, settingsAddressSet, subagentModelSet, viaAddress } from '../models/helpers.mjs';
import { chatModel } from './providerlimit.mjs';

// The chat's model is the owner's pick on the provider it starts on (chat.mjs modelPickedOn); read from the fields, so a
// record-shaped chat works too.
const pickedHere = (chat) => !!chat.model && chat.modelPickedOn === chat.profile;

const fail = (status, message) => Object.assign(new Error(message), { status });

// The record files of this dashboard's chat processes that have not ended yet, and of starts getting ready: of every
// chat, so a record a closing chat's process still holds is never taken for a leftover by a new chat with the same id
// (a chat closed and opened again at once: the closed one's process may take seconds to end).
const live = new Set();
const drop = (file) => {
  live.delete(file);
  removeRun(file);
};
// A process's route file (helpers on another provider, models/helpers.mjs routeFor) goes when the process ends.
const dropRouteOf = (session) => {
  if (session && session.route) dropRoute(session.route);
  if (session) session.route = null;
};

/** Start the coding tool (once). Resolves false when a stop() came while it was getting ready. */
export function start(chat) {
  if (chat.session) return Promise.resolve(true);
  if (chat.starting) return chat.starting;
  const gen = chat.gen;
  chat.starting = (async () => {
    // The same conversation must not run twice: a process that is still stopping ends first.
    if (chat.ending) await chat.ending;
    if (gen !== chat.gen || chat.closed) return false;
    // A folder that is not here (a chat that moved here without its project, or a folder removed): nothing is started, and
    // the words say what to do; a missing coding tool keeps its own words (its start below). Claude Code starts its process in
    // the folder; OpenCode is asked through its server.
    if (chat.engine.id === 'claude' && !fs.existsSync(chat.cwd)) throw Object.assign(fail(409, `The project folder ${chat.cwd} is not on this computer. Get the project in Workspace, then send again.`), { code: 'no-folder' });
    await (await import('../workspace/instep.mjs')).lookBeforeStart(chat.cwd); // 3 seconds at most; never throws
    if (gen !== chat.gen || chat.closed) return false;
    // The record that this chat runs the conversation (runs.mjs createChatRun), first: a launcher in any terminal reads
    // it before it starts the coding tool there. A launcher whose record came first keeps the conversation.
    const hold = createChatRun({ chat: chat.id, conversation: chat.conversationId, tool: chat.engine.id, cwd: chat.cwd, profile: chat.profile });
    live.add(hold.file);
    chat.startHold = hold.file; // a stop() while it gets ready removes it at once (stop below)
    let session = null;
    try {
      removeChatLeftovers(chat.id, live); // a record of this chat's that no process of it holds any more
      const other = heldBefore(hold.run, chat.conversationId, chat.engine.id);
      // The code says which, for a caller that started the chat and must not report a message as sent (feature.mjs).
      if (other) throw Object.assign(fail(409, other.kind === 'chat' ? 'another chat runs this conversation right now' : 'This conversation runs in a terminal now. Continue it here (that terminal stops), or read along.'), { code: other.kind === 'chat' ? 'in-chat' : 'in-terminal' });
      session = await open(chat, gen, hold);
      return !!session;
    } finally {
      if (chat.startHold === hold.file) chat.startHold = null;
      if (!session) drop(hold.file);
    }
  })().finally(() => {
    chat.starting = null;
  });
  return chat.starting;
}

/** The coding tool's process for chat `chat` (its record `hold` is written): the session, or null when a stop() came meanwhile. */
async function open(chat, gen, hold) {
  // The provider's environment may take a while (its PRERUN starts a gateway, Auto mode starts the router).
  const envAt = Date.now();
  // An Auto chat moved off a provider at its wall (automove.mjs, R1) does not start there again until its window resets.
  const avoid = chat.profile === 'auto' && Array.isArray(chat.avoidAs) ? chat.avoidAs.filter((n) => n in wallsNow()) : [];
  // …and starts where its move's line said it goes (automove.mjs c.autoTo), once, while that one is usable (launch.mjs).
  const prefer = chat.profile === 'auto' && chat.autoTo ? chat.autoTo : null;
  chat.autoTo = null;
  // …and for the chat's model, as its way back asks (automove.mjs backTo): a provider at the limit of another model only
  // is not passed over. Not known: every mark counts (launch.mjs autoIdentityFor).
  const model = chat.profile === 'auto' ? chatModel(chat) : '';
  const pick = { ...(avoid.length ? { avoid } : {}), ...(prefer ? { prefer } : {}), ...(model ? { model } : {}) };
  let env = await (chat.o.resolveEnv || providerEnv)(chat.profile, undefined, Object.keys(pick).length ? pick : undefined);
  // A session Tia started is marked hers (the hold src/hook.mjs sessionByTia reads to hold her administrator commands
  // below Full, hermark.mjs) and signs in to the git server with the file the owner chose in place of his own;
  // both through the one startAsHers, keyed to this chat's run record. With no file chosen the sign-in is his, as
  // today. Only hers: his own chats keep his sign-in and are not marked. The mark goes with the record (runs.mjs
  // removeRun) when the process ends, a restart on a new record re-marks here.
  if (chat.byTia || chat.hers || chat.restoredMark) {
    env = startAsHers(hold.file, env, { cfg: loadConfig(), credsDir: credsDir(), onProblem: (why) => chat.push({ kind: 'notice', level: 'warning', text: `Tia's git sign-in could not be used (${why}); her session signs in to git with no token until the file is fixed.` }) });
  }
  if (gen !== chat.gen || chat.closed) return null;
  // At a busy shipped gateway the person's own chat waits ahead of runs nobody waits on; Tia's own chats do not.
  env = priorityEnv(env, chat.profile, chat.byTia || chat.hers ? 'background' : 'interactive');
  chat.titleEnv = env; // the provider's address and key for its short-title ask (chat.mjs askTitle); never written down
  const resume = await chat.engine.exists(chat.cwd, chat.conversationId, chat.o.engineOpts); // a promise for a tool read through its server
  if (gen !== chat.gen || chat.closed) return null;
  // A conversation rewound to an earlier message goes on as a copy of the old one up to there (a fork): until its
  // first turn has written a file of its own.
  const fork = !resume && chat.fork && chat.fork.at ? { from: chat.fork.from, at: chat.fork.at } : null;
  if (!resume && !fork) chat.costTotal = 0; // a new conversation starts at nothing
  // The extra folders, decided at this start (workspace/needs.mjs): Claude Code only (another coding tool is told).
  const extras = await chatExtras(chat);
  if (gen !== chat.gen || chat.closed) return null;
  // "Lead model": its helpers from the provider's own list, given at this start; nothing when off. The list is asked
  // here when it is not known (a first start after a restart, a chat Tia or a schedule starts): the picker's own ask,
  // shared and kept ten minutes, so nothing more is asked when it is known. With "Use other providers" ticked, also the
  // one tool that hands a part to one of them (partdoor.mjs).
  let lead = null;
  let route = null;
  if (chat.lead && chat.engine.id === 'claude') {
    await modelsFor(chat.profile).catch(() => null);
    // "Helpers run on" another provider: its list too (the same shared ask, kept ten minutes).
    const helpers = chat.helpers && chat.helpers.provider !== chat.profile ? chat.helpers : null;
    if (helpers) await modelsFor(helpers.provider).catch(() => null);
    // …and of every provider the route's fall may name, so one nobody asked yet is not left out of it.
    if (helpers) await Promise.all(fallNames(helpers.provider).map((n) => modelsFor(n).catch(() => null)));
    if (gen !== chat.gen || chat.closed) return null;
    // CLAUDE_CODE_SUBAGENT_MODEL (in the environment or a settings file of Claude Code's) puts every helper on one model,
    // whatever --agents says: no route then. Nor for a lead whose key is a Claude sign-in: the router never passes it on.
    const oneModel = !!helpers && subagentModelSet(env, chat.cwd);
    // …and an ANTHROPIC_BASE_URL in such a file wins over the route's address: no route then either, said once.
    const ownAddress = !!helpers && !oneModel && settingsAddressSet(env, chat.cwd);
    const noRoute = helpers && !oneModel ? (ownAddress ? OWN_ADDRESS_LINE : leadRouteProblem(chat.profile)) : '';
    // Helpers on the chat's own provider with models chosen: those models in their kinds' places, no route.
    const plan = leadPlan(chat.profile, oneModel || noRoute ? {} : { helpers: helpers || chat.helpers });
    // Said once per start where it cannot lead: the switch still reads on, and every part runs on the lead's own model.
    if (!plan.can) chat.push({ kind: 'notice', level: 'warning', text: `Lead model started without helpers: ${plan.why}` });
    else if (oneModel) chat.push({ kind: 'notice', level: 'warning', text: SUBAGENT_MODEL_LINE });
    else if (noRoute) chat.push({ kind: 'notice', level: 'warning', text: noRoute });
    else if (plan.helpersWhy) chat.push({ kind: 'notice', level: 'warning', text: plan.helpersWhy });
    if (plan.can && plan.helpers) {
      // The process talks to the router under the address of this chat's route; the router sends a helper's request to
      // the helpers' provider and everything else where it goes today (an Auto chat keeps its own /as/<identity>).
      const url = await (chat.o.routerUrl || (async () => (await import('../router.mjs')).ensureRouter()))();
      if (gen !== chat.gen || chat.closed) return null;
      const autoBase = chat.profile === 'auto' ? String((env && env.ANTHROPIC_BASE_URL) || '') : '';
      const identity = chat.profile === 'auto' ? ((/\/as\/([^/]{1,64})$/.exec(autoBase) || [])[1] || null) : chat.profile;
      if (identity) {
        route = routeFor(chat, plan, { identity });
        env = { ...env, ANTHROPIC_BASE_URL: viaAddress(url, route.id, identity, autoBase) };
      }
    }
    lead = withOthers(plan, chat.others, chat.o.partsConfig ? chat.o.partsConfig(chat) : null);
  }
  // A chat with no route on the gateway that orders its queue by a header (priorityEnv above): its helpers send from the
  // same process with the same headers, and only the router can tell them from the lead. So its process talks to the
  // router under /lead/<provider>, which passes every request on to that provider as it came and never moves it, but
  // takes the header off a helper's request (router.mjs). No router, or one older than /lead/ (left running from before
  // an update, it would pass the request on unrouted to Auto's provider): straight to the provider, as before.
  if (!route && chat.engine.id === 'claude' && chat.profile !== 'auto' && queuedGateway(readProfile(chat.profile)) && !leadRouteProblem(chat.profile) && !settingsAddressSet(env, chat.cwd)) {
    try {
      const url = await (chat.o.routerUrl || (async () => (await import('../router.mjs')).ensureRouter()))();
      if (gen !== chat.gen || chat.closed) return null;
      const knows = url && (await (chat.o.knowsLead || (async (u) => (await import('../router.mjs')).knowsLead(u)))(url));
      if (gen !== chat.gen || chat.closed) return null;
      if (knows) env = { ...env, ANTHROPIC_BASE_URL: `${url}/lead/${chat.profile}` };
    } catch {
      /* the router could not start: the chat runs straight to its provider */
    }
  }
  // A part's budget (feature.mjs partBudget) is asked here, after the last wait and before anything of the coding tool
  // starts: a later start with no room left throws, so its process is never spawned (the send says it could not start).
  const budgetOf = chat.o.engineOpts ? chat.o.engineOpts.maxBudgetUsd : undefined;
  let session = null;
  try {
    const budget = typeof budgetOf === 'function' ? budgetOf() : undefined;
    syncAllMark(chat, hold.file); // "Allow everything": the floor's pre-check reads it (asks.mjs syncAllMark)
    session = chat.engine.open({
      extras,
      cwd: chat.cwd, env, profile: chat.profile, sessionId: chat.conversationId, resume, fork, model: chat.model, modelPicked: pickedHere(chat), effort: chat.effort, ultracode: chat.ultracode,
      mode: chat.permissionMode, grants: [...chat.grants], runFile: hold.file, emit: (ev) => heard(chat, session, ev), scope: chat.id,
      hers: !!(chat.byTia || chat.hers || chat.restoredMark), // the wall's hook with no Hands-off gate (launch.mjs chatHooks)
      ...(lead ? { lead } : {}),
      more: chat.o.startMore ? chat.o.startMore(chat) : null, // what other parts add to the start (lead.mjs startArgs)
      allowBypass: chat.o.allowBypass ? chat.o.allowBypass() : true, // the owner's switch (bypassgate.mjs)
      command: chat.o.command, spawnImpl: chat.o.spawnImpl, termMs: chat.o.termMs, killMs: chat.o.killMs, drainMs: chat.o.drainMs,
      ...(chat.o.engineOpts || {}), // stand-ins of a tool's server (tests)
      ...(budget !== undefined ? { maxBudgetUsd: budget } : {}), // asked once, above
    });
  } catch (e) {
    if (route) dropRoute(route.file); // no process came: its route goes with the start
    throw e;
  }
  // The record goes with the process from here on (release), and follows it into another conversation (heard).
  session.hold = hold.file;
  session.holds = chat.conversationId;
  session.route = route ? route.file : null;
  chat.route = route ? { id: route.id, helpers: route.route.helpers.provider } : null; // the router's notes are read by it (parts)
  chat.session = session;
  chat.autoAs = chat.profile === 'auto' ? ((/\/as\/([^/]{1,64})$/.exec(String((env && env.ANTHROPIC_BASE_URL) || '')) || [])[1] || null) : null; // the account this process runs as (automove.mjs backTo)
  chat.startTag = tokenTag(env && env.CLAUDE_CODE_OAUTH_TOKEN); // a short hash of the sign-in it starts with, never the token (providerlimit.mjs oldSignin)
  chat.envStamp = envAt; // the provider's file is read here: a token written later is not in this process (providerlimit.mjs tokenRenewed)
  chat.liveMode = null;
  chat.modeLater = null; // this process starts in the mode set
  chat.autoSeen = false; // auto mode is a fact about one process (its provider and model): it says so again or not at all
  chat.bypass = false; // until this process says so itself
  return session;
}

/**
 * A chat's extra folders: its project's needs that are here and the names "Also open" chose (`chat.withs`, checked
 * again here). Said once in the chat, at its first start: which folders, each missing need with its get, and for a
 * coding tool that cannot keep them read-only that none is opened. → { dirs, refs, settings } | null
 */
async function chatExtras(chat) {
  let ex;
  try {
    ex = await (await import('../workspace/needs.mjs')).sessionExtras(chat.cwd, { withs: chat.withs || [] });
  } catch (e) {
    ex = { dirs: [], refs: [], missing: [], warnings: [`the extra folders could not be read: ${e.message}`], refused: [] };
  }
  const claude = !chat.engine.id || chat.engine.id === 'claude';
  const N = await import('../workspace/needs.mjs');
  const lines = [...N.startNote(claude ? ex : { ...ex, refs: [] }), ...ex.refused.map((r) => `not opened: ${r}`)];
  if (!claude && ex.refs.length) lines.unshift(`${chat.engine.label || 'this coding tool'} gets no extra folders: Hoprig cannot keep them read-only there (${ex.refs.join(', ')})`);
  const said = lines.join(' · ');
  if (said && chat.extrasSaid !== said) {
    chat.extrasSaid = said;
    chat.push({ kind: 'notice', level: ex.missing.length || ex.refused.length || ex.warnings.length ? 'warning' : 'info', text: said });
  }
  chat.extras = claude ? ex.refs : [];
  if (!claude || !ex.dirs.length) return null;
  return { dirs: ex.dirs, refs: ex.refs, settings: await N.extraSettings(ex.dirs, { walked: ex.walked }) };
}

/** The process of `session` has ended: its record goes (it held the conversation; now nothing does). */
function release(session) {
  dropRouteOf(session);
  if (!session || !session.hold) return;
  drop(session.hold);
  session.hold = null;
}

/**
 * The process of `session` goes on in conversation `id` (a clear in Claude Code; OpenCode names a new chat's
 * conversation itself): its record says so (runs.mjs runsConversation reads sessionId first), so a launcher on `id`
 * finds it, and the conversation it left is free at once.
 */
function moved(session, id) {
  if (!session || !session.hold || !id || id === session.holds) return;
  session.holds = id;
  updateRun(session.hold, { sessionId: id });
}

/** The process runs (started for a menu or a rewind, not for a message: the idle timer applies). */
export async function ensure(chat) {
  if (chat.closed) throw fail(409, 'this chat is closed');
  if (chat.session) return chat.session;
  if (!(await start(chat)) || !chat.session) throw fail(409, `${chat.engine.label} did not start`);
  if (!chat.busy()) chat.idleLater();
  return chat.session;
}

function heard(chat, session, ev) {
  if (ev.kind === 'exit') release(session);
  else if (ev.kind === 'conversation' || (ev.kind === 'session-changed' && ev.reason === 'clear')) moved(session, ev.id);
  if (chat.session !== session) return; // a stopped process: stop() took what it wrote when it ended
  hear(chat, ev);
}

/**
 * End the process (the conversation stays in its transcript). now: a move to another provider: its turn and background
 * tasks are told to stop and the process ends at once (engine close), so nothing of it asks the old provider again.
 */
export function stop(chat, { now = false } = {}) {
  chat.gen++; // a start that is still getting ready does not go on
  // …and holds nothing from now on: its record goes at once, not when its provider's environment is ready (a terminal
  // the chat is handed to must not find it).
  if (chat.startHold) {
    drop(chat.startHold);
    chat.startHold = null;
  }
  clearTimeout(chat.idleTimer);
  clearTimeout(chat.stopTimer);
  const session = chat.session;
  chat.session = null;
  chat.startTag = '';
  chat.autoAs = null; // heard() ignores the ended process, so its exit would never clear the chip
  // The auto-compact window was this process's (its provider's settings file, compactwindow.mjs): the next one says its own.
  forgetCompact(chat.usage);
  // Not its agents and workflows: Claude Code keeps one stopped that way as cancelled for good, so the next provider could
  // never resume it (F26). They end with the process, which SIGTERM ends at once.
  const tasks = now && chat.tasks && chat.tasks.work ? chat.tasks.work().filter((w) => w.type !== 'agent' && w.type !== 'workflow').map((w) => String(w.taskId || '')).filter(Boolean) : [];
  if (session) processGone(chat, !!chat.turn); // a turn cut short has not reported its cost
  chat.restart = false;
  // What the ended process reported is not the chat's mode any more: the next one starts in the mode set.
  chat.liveMode = null;
  chat.modeLater = null;
  chat.bypass = false;
  chat.stopping = false;
  if (chat.turn || chat.pending.size) {
    cancelAsks(chat);
    chat.push({ kind: 'notice', level: 'info', text: 'Stopped.' });
    chat.endMessages(null); // stopped: no cost reported, its hold stays for the day
    chat.turn = null;
  }
  lostWork(chat);
  for (const q of chat.queue.items) chat.gaveBack(q.id); // they never ran
  chat.queue.clear();
  if (session) {
    const ended = session.close(now ? { now: true, tasks } : undefined).then(() => {
      // What it wrote until it ended is the chat's own: taken now, before its record goes. Its 'exit' event comes
      // later (its output is read to the end first), when a terminal may already have gone on with the conversation.
      chat.knowSize();
      release(session);
      if (chat.ending === ended) chat.ending = null;
    });
    chat.ending = ended;
    chat.endingSession = session;
  }
  chat.changed();
}

/** stop(), and resolve once the process has really ended (SIGKILL after `ms`): nothing else may run it before. */
export async function stopAndWait(chat, ms = 6000) {
  stop(chat);
  if (!chat.ending) return;
  let t;
  await Promise.race([chat.ending, new Promise((r) => (t = setTimeout(r, ms)))]);
  clearTimeout(t);
  if (chat.ending && chat.endingSession) {
    chat.endingSession.kill();
    await chat.ending;
  }
}
