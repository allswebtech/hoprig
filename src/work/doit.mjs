// "Do it": a task done by a coding session, started from the task, and what the session did brought back onto it.
//
// Start opens an App session (the chat feature's open, the same call a schedule makes) in a folder of a project of
// the workspace (folders.mjs), whose first message is the task's brief and one fixed sentence that asks for a short
// report. A RUN records it (runs.mjs: a file of its own in the Work folder, one writer: this dashboard). The task's
// status follows the run:
//   doing   while the session works
//   review  its turn ended well: the session's last answer, the commits made in the folder's repositories since the
//           start and the files changed and not committed are on the run
//   open    it ended in an error, at a usage limit (no other provider went on with it), or the owner stopped it; the
//           reason is on the run (waiting again, when the task was waiting for the owner when it started)
// The run file and the status are written under Work's file lock; a status write that is refused (the file needs a
// tidy, ids that two tasks share) never loses the result: the run is written anyway, with why the status stayed. At
// the end the status is written before the run's final record, so a run is never finished while its task waits.
//
// A dashboard restart while a session works: the run stays "running" and is settled when the dashboard is back,
// from the session's own record of how its turn ended (the chat feature's turnEnd); a run whose session is gone for
// good is "stopped", with that reason. Two presses of Start make one run, and a task with a running run of this
// dashboard offers its session, not a second start (another computer's running run is only said: this one cannot
// settle it, and it must not block the task here). Nothing here pushes, merges or publishes: the session's own rules decide what it
// changes in its folder.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { listProfiles, publicProfile } from '../profiles.mjs';
import { realOr, resolveRoots, within } from '../server/folders.mjs';
import { chatTool, chatToolList, choicesOf, modelOk, modelRefusal, serves } from '../chat/tools.mjs';
import { capture } from '../setup/system.mjs';
import { projectsIn, workspaceDir } from '../workspace/layout.mjs';
import { branchOf } from './alone.mjs';
import { dropCopy, keptTree, nestedIn, nestedOf, releaseCopy, repoTop, treeBranch, treeFor } from './alonegit.mjs';
import { dirtyOf, folderChoices, folderOf, headsOf, leftIn, projectsByName, reposOf } from './folders.mjs';
import { withLock } from './lock.mjs';
import { AFTER_RUN, BRIEF_MAX, CLOSED, FROM_FENCE, briefOf, checkBrief, fencedFrom, findItem, fromOf, setBrief, setStatus, statusOf, todayIn } from './model.mjs';
import { WAIT_OVER } from './planview.mjs';
import { resolvePlace } from './place.mjs';
import { chatFacts, cleanFolder, cleanText, dropStart, endsByItself, keepStart, listRuns, newRunId, pathsOf, readRun, readStart, treePaths, viewRun, writeRun, writerId } from './runs.mjs';
import { afterClose, changeHeld, readDoc } from './store.mjs';
import { markPublished, markPublishedAlready, publishBrief, publishable, readPublished, replaces, repoLabel, repoParts, splitParts, unmarkPublished } from './publish.mjs';
import { runState } from './pubstate.mjs';
import { seriesOf } from './repeat.mjs';

// What every brief ends with: the run's answer is the session's last message, so it is asked to be a report.
const AFTER = AFTER_RUN; // what stands before each text the owner sent back, in the brief
export const REPORT_ASK = 'When you are done, end with a short report: what you did, what you checked, and what is left.';
const TICK_MS = 30_000; // how often running runs are looked at besides their chat's own events
const REASONS = {
  failed: (e) => `The session ended in an error${e ? `: ${e}` : ''}`,
  limit: 'The provider reached its usage limit and no other provider went on with it',
  stopped: 'You stopped the session',
  closed: 'The session was closed before its turn ended',
  gone: 'The session is gone: the dashboard stopped while it worked, and its turn has no end on record',
  never: 'The session did not start',
};

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** How a chat's turn ended (its lastEnd, or a kept turn-end event) as a run's state and reason. */
function endOf(lastEnd, error) {
  if (lastEnd === 'ok') return { state: 'done', reason: null };
  if (lastEnd === 'limit') return { state: 'limit', reason: REASONS.limit };
  if (lastEnd === 'stopped') return { state: 'stopped', reason: REASONS.stopped };
  return { state: 'failed', reason: REASONS.failed(error ? String(error).replace(/\s+/g, ' ').slice(0, 300) : '') };
}
const endOfRecord = (e) => endOf(e.ok ? 'ok' : e.stopped ? 'stopped' : e.limited ? 'limit' : 'error', e.error);

/**
 * o: { config(), places() ({ workspace, projects } stand-ins), chat (the chat feature: open, peek, follow, turnEnd),
 * defaultProvider(dir, last, tool), run (git, tests), now(), log }.
 */
export function workRuns(o) {
  const cfg = () => (o.config ? o.config() : {});
  const places = () => (o.places ? o.places() : {});
  const run = o.run || capture;
  const now = o.now || (() => new Date());
  const log = o.log || ((s) => console.error(`work: ${s}`));
  const place = () => resolvePlace(cfg(), places());
  const projectsDir = () => places().projects || projectsIn(cfg());
  const workspace = () => places().workspace || workspaceDir(cfg());
  const me = () => writerId();
  const starting = new Map(); // item key → the start under way (two presses: one run)
  const publishing = new Map(); // run id → its publish under way (two presses: one chat)
  const followed = new Map(); // run id → stop following its chat
  const settling = new Set(); // run ids being settled now
  let timer = null;

  const projectFolder = (name) => {
    const dir = projectsByName(projectsDir()).get(name);
    if (!dir) throw fail(400, `"${String(name).slice(0, 100)}" is not a project of the workspace`);
    return dir;
  };
  // tree: a run's worktree, named as its folder (".") in what the session said.
  const words = (s, max, tree = null) => cleanText(s, max, [...treePaths(tree), ...pathsOf({ projectsDir: projectsDir(), workspace: workspace() })]);

  /**
   * Where a run of item `id` in the folder `dir` works on a branch of its own (alonegit.mjs: a linked worktree in
   * Hoprig's state folder, the branch work/<id>): { top, asked (the branch asked for), kept (its worktree from an
   * earlier run, or null) }, or { why } when it cannot: 'not-git' (the folder is no git repository) or 'outside' (the
   * state folder is not inside the allowed folders, where a session may open).
   */
  async function branchPlace(id, dir) {
    const top = await repoTop(dir, run);
    if (!top) return { why: 'not-git' };
    const base = realOr(path.join(stateDir(), 'work-trees'));
    if (!resolveRoots((cfg().server || {}).roots).some((r) => within(base, r))) return { why: 'outside' };
    const asked = branchOf(id);
    return { top, asked, kept: keptTree(top, asked) };
  }
  /** The repositories a run reads what it left from: its worktree's (a run on a branch), else its folder's. */
  async function runRepos(r) {
    const pdir = projectFolder(r.project);
    if (!r.branch) return { repos: reposOf(pdir, r.folder), tree: null };
    const fdir = folderOf(pdir, r.folder);
    const top = await repoTop(fdir, run);
    const tree = top ? keptTree(top, branchOf(r.item)) : null;
    if (!tree) return { repos: [], tree: null };
    return { repos: [{ repo: r.folder, dir: path.join(tree, path.relative(top, fdir)) }], tree };
  }
  const where = (r) => (r.folder === '.' ? r.project : `${r.project}/${r.folder}`);

  /** The item `ref` names, read fresh, with its place in the list. */
  function itemOf(ref) {
    const p = place();
    const { doc } = readDoc(p.file);
    const raw = findItem(doc, ref);
    const at = doc.items.indexOf(raw);
    return { p, doc, raw, at };
  }

  /** A provider's label as the page shows it ("Main"), by its name; the name when it has none or is gone. */
  const labels = () => {
    const m = new Map(listProfiles().map((p) => [p.name, publicProfile(p).label || p.name]));
    m.set('auto', 'Auto mode');
    return (name) => m.get(name) || name;
  };
  const shown = (r, label) => ({ ...viewRun(r, me()), providerLabel: label(r.provider) });
  /** A provider's kind and whether it is billed by use straight to the API ({ kind, paid }), by its name; null for Auto mode or one gone (runuse.mjs: its cost and money saving are then not measured). */
  const billings = () => {
    const m = new Map(listProfiles().map((p) => {
      const v = publicProfile(p);
      return [p.name, { kind: v.kind || null, paid: v.paid === true }];
    }));
    return (name) => m.get(name) || null;
  };

  /** The providers a session of `tool` may run on: [{ name, label, kind }] (Auto mode while it is on, for Claude Code). */
  function providersFor(tool) {
    const out = listProfiles().filter((p) => serves(p.name, tool)).map((p) => {
      const v = publicProfile(p);
      return { name: v.name, label: v.label || v.name, kind: v.kind };
    });
    if (serves('auto', tool)) out.unshift({ name: 'auto', label: 'Auto mode', kind: 'auto' });
    return out;
  }
  // The saved values a check keeps accepting (the default of Settings → New sessions); the provider's own list
  // comes from src/models/catalog.mjs (chat/tools.mjs choicesOf).
  const models = () => {
    const saved = (cfg().sessionDefaults || {}).model;
    return saved ? [saved] : [];
  };

  /**
   * What "Do it" would start for item `ref`, for the sheet: the brief, the projects and their folders, the coding
   * tools, the providers, models and efforts, and the defaults. `want`: { project, folder, tool } to work the defaults
   * out for (the sheet asks again when one changes).
   */
  async function plan(ref, want = {}) {
    const { raw, at } = itemOf(ref);
    const item = { id: raw.id, at, title: String(raw.title || raw.id), status: statusOf(raw), project: typeof raw.project === 'string' ? raw.project : null };
    const all = projectsByName(projectsDir());
    const project = want.project !== undefined ? want.project : item.project && all.has(item.project) ? item.project : null;
    if (project !== null && !all.has(project)) throw fail(400, `"${String(project).slice(0, 100)}" is not a project of the workspace`);
    const folders = project ? folderChoices(all.get(project)).map(({ value, label }) => ({ value, label })) : [];
    const folder = want.folder !== undefined ? want.folder : '.';
    if (project && !folders.some((f) => f.value === folder)) throw fail(400, 'choose the project\'s own folder or one of its code repositories');
    const tool = chatTool(want.tool, cfg());
    const providers = providersFor(tool);
    let provider = null;
    if (project) provider = await o.defaultProvider(folderOf(all.get(project), folder), null, tool);
    const ch = choicesOf(tool, provider, models);
    const d = cfg().sessionDefaults || {};
    // Where Start runs: on a branch of its own when the folder is a git repository (the default), else in the folder.
    let branch = null;
    let branchWhy = null;
    if (project) {
      const bp = await branchPlace(item.id, folderOf(all.get(project), folder));
      if (bp.why) branchWhy = bp.why;
      else branch = { name: (listRuns(place(), { item: item.id }).find((r) => r.branch) || {}).branch || bp.asked, again: !!bp.kept };
    }
    // Only this dashboard's own running run is one session already at work here; a running run of another computer
    // (brought in by a save, or one whose writer is gone) is said, and does not stop a start here.
    const all0 = listRuns(place(), { item: item.id }).filter((r) => r.state === 'running');
    const running = all0.find((r) => r.writer === me()) || null;
    const elsewhere = all0.find((r) => r.writer !== me()) || null;
    const brief = briefOf(raw);
    let briefProblem = null; // what is wrong with the task's own brief (a character that cannot be seen, too long)
    let briefClean = null; // the brief without the characters that cannot be seen, when those are what is wrong
    try {
      checkBrief(brief);
    } catch (e) {
      briefProblem = e.message;
      if (e.details && e.details.code === 'brief-hidden') briefClean = e.details.clean;
    }
    return {
      item, brief, briefProblem, briefClean, briefKept: isObj(raw.work) && typeof raw.work.brief === 'string', report: REPORT_ASK,
      projects: [...all.keys()], project, folders, folder, tools: chatToolList(cfg()).map(({ id, name }) => ({ id, name })), tool,
      providers, provider, models: ch.models, efforts: ch.efforts,
      model: tool === 'claude' && d.model && ch.models.includes(d.model) ? d.model : null, effort: d.effort && ch.efforts.includes(d.effort) ? d.effort : null,
      running: running ? shown(running, labels()) : null, elsewhere: elsewhere ? shown(elsewhere, labels()) : null,
      branch, branchWhy,
    };
  }

  /**
   * Start a run of item `ref`. c: { brief?, seen?, project?, folder?, tool?, provider?, model?, effort?, inFolder? }
   * (inFolder: in the project's folder itself, not on a branch of its own; left out:
   * the task's own and the defaults; seen: the task's brief as it was shown, refused when it differs now). → { run,
   * existing? } (existing: the item has a running run: its session is offered), or { dryRun, would } with `dryRun`.
   */
  function start(ref, c = {}, { dryRun = false, hers = false } = {}) {
    const key = `${place().file}#${typeof ref === 'string' ? ref : ref && ref.id}`;
    if (starting.has(key)) return starting.get(key);
    const p = begin(ref, c, { dryRun, hers }).finally(() => starting.delete(key));
    starting.set(key, p);
    return p;
  }

  async function begin(ref, c, { dryRun, hers = false }) {
    const { p, raw } = itemOf(ref);
    const id = raw.id;
    const status = statusOf(raw);
    const running = listRuns(p, { item: id }).find((r) => r.state === 'running' && r.writer === me() && !endsByItself(r));
    if (running) return { run: viewRun(running, me()), existing: true };
    // A run that ends by itself (a mission's, a schedule's) works on the task's branch now: never a second session there.
    if (listRuns(p, { item: id }).some((r) => r.state === 'running' && endsByItself(r))) throw fail(409, `a run that ends by itself works on "${id}" now: wait until it has ended`, 'running-alone');
    if (CLOSED.has(status)) throw fail(409, `"${id}" is ${status}: open it again first`, 'closed');
    // A task in review waits for Accept or Send back: a new run would leave that answer unanswered.
    if (status === 'review') throw fail(409, `"${id}" waits for your review: Accept it or Send it back first`, 'review');
    // A task of a plan that waits for another not done yet (nor dropped) is not started: the plan says that one comes first.
    const { doc } = readDoc(p.file);
    const waits = (Array.isArray(raw.after) ? raw.after : []).filter((a) => !(doc.items || []).some((x) => isObj(x) && x.id === a && WAIT_OVER.includes(statusOf(x))));
    if (waits.length) throw fail(409, `"${id}" waits for ${waits.slice(0, 3).map((a) => `"${String(a).slice(0, 60)}"`).join(', ')} to be done first`, 'waits');
    const name = c.project !== undefined && c.project !== null ? c.project : raw.project;
    if (typeof name !== 'string' || !name) throw fail(400, 'this task has no project: choose the project a session works in', 'no-project');
    const pdir = projectFolder(name);
    const folder = c.folder === undefined || c.folder === null ? '.' : cleanFolder(c.folder);
    if (!folder) throw fail(400, 'choose the project\'s own folder or one of its code repositories');
    const dir = folderOf(pdir, folder);
    const tool = chatTool(c.tool, cfg());
    const provider = c.provider === undefined || c.provider === null || c.provider === '' ? await o.defaultProvider(dir, null, tool) : c.provider;
    if (!provider) throw fail(400, 'there is no provider for this coding tool yet: add one under Providers first', 'no-provider');
    if (typeof provider !== 'string' || !serves(provider, tool)) throw fail(400, 'that provider does not serve this coding tool');
    // The brief the session gets is the one the owner saw (`seen`: the sheet's, or the command's) or the one he wrote,
    // checked either way: a task that changed since it was shown (a merge, a save) is not started on text he never saw.
    const same = (a, b) => a.replace(/\r\n?/g, '\n').trim() === b.replace(/\r\n?/g, '\n').trim();
    if ((c.brief === undefined || c.brief === null) && c.seen !== undefined && !same(c.seen, briefOf(raw))) throw fail(409, 'the task changed since its brief was shown: look at it again', 'brief-changed');
    const brief = checkBrief(c.brief === undefined || c.brief === null ? briefOf(raw) : c.brief);
    const ch = choicesOf(tool, provider, models);
    if (c.model !== undefined && c.model !== null && !modelOk(tool, c.model, ch)) throw fail(400, modelRefusal(c.model, ch));
    if (c.effort !== undefined && c.effort !== null && !ch.efforts.includes(c.effort)) throw fail(400, `the effort must be one of: ${ch.efforts.join(', ')}`);
    // A git repository's run works on a branch of its own, never in the owner's checkout (unless he chose that).
    const bp = c.inFolder === true ? null : await branchPlace(id, dir);
    const onBranch = bp && !bp.why ? bp : null;
    const would = { item: id, project: name, folder, tool, provider, model: c.model ?? null, effort: c.effort ?? null, brief, branch: onBranch ? onBranch.asked : null };
    if (dryRun) return { dryRun: true, would };

    let repos = reposOf(pdir, folder);
    let sdir = dir; // where the session works
    let tree = null;
    if (onBranch) {
      // Kept from an earlier run of this task (after Send back), else made now from the checkout's HEAD.
      tree = await treeFor(onBranch.top, onBranch.asked, { run });
      sdir = path.join(tree.dir, path.relative(onBranch.top, fs.realpathSync(dir)));
      repos = [{ repo: folder, dir: sdir }];
    }
    const r = {
      v: 1, id: newRunId(now()), item: id, title: words(raw.title || id, 200).replace(/\s+/g, ' '), writer: me(), by: 'owner',
      startedAt: now().toISOString(), endedAt: null, project: name, folder, tool, provider, model: c.model ?? null, effort: c.effort ?? null,
      session: null, conversation: null, message: null, brief: words(brief, 4000), state: 'running', reason: null, answer: '',
      commits: [], changed: [], more: 0, was: status === 'waiting' ? 'waiting' : 'open', statusError: null,
      ...(tree ? { branch: tree.branch } : {}),
    };
    // What the session starts from stays on this computer (runs.mjs keepStart): only this dashboard settles the run.
    keepStart(r.id, { start: await headsOf(repos, run), ...(await dirtyOf(repos, { run, skip: [p.folder] })) });
    // The record first, then the task: a status that cannot be written never loses the run.
    await withLock(p.file, async () => {
      writeRun(p, r);
      r.statusError = await taskStatus(p, ref, 'doing', { brief: c.brief === undefined || c.brief === null ? null : brief, from: null });
      if (r.statusError) writeRun(p, r);
    });
    let opened;
    try {
      // The chat is named after the task (its first message, the brief with the report sentence, would name it).
      opened = await o.chat.open({ dir: sdir, tool, profile: provider, title: r.title, ...(c.model ? { model: c.model } : {}), ...(c.effort ? { effort: c.effort } : {}), text: `${fromOf(raw) && !brief.includes(FROM_FENCE) ? `${brief}\n\n${fencedFrom(raw)}` : brief}\n\n${REPORT_ASK}`, defaults: true, ...(hers ? { hers: true } : {}) });
    } catch (e) {
      return { run: await settle(r, { state: 'failed', reason: `${REASONS.never}: ${words(e.message, 300)}`, answer: '' }) };
    }
    if (!opened.sent) return { run: await settle(r, { state: 'failed', reason: `${REASONS.never}: ${words(opened.why || 'the message did not go', 300)}`, answer: '' }) };
    const snap = o.chat.peek(opened.id);
    const facts = chatFacts({ id: opened.id, messageId: opened.messageId, ...(snap ? { conversationId: snap.conversationId, model: snap.model, effort: snap.effort } : {}) });
    Object.assign(r, { session: facts.session, conversation: facts.conversation, message: facts.message, ...(snap ? { model: facts.model ?? r.model, effort: facts.effort ?? r.effort } : {}) });
    await withLock(p.file, async () => {
      const now0 = readRun(p, r.id);
      if (now0 && now0.state === 'running') writeRun(p, r);
    });
    follow(r);
    return { run: viewRun(readRun(p, r.id) || r, me()) };
  }

  /**
   * Set the task's status for a run, under the file's lock (the caller holds it). Only from `from` (null: any open
   * status); brief: kept on the task. → null, or why it could not be written (the run keeps that sentence).
   */
  async function taskStatus(p, ref, to, { brief = null, from = null } = {}) {
    try {
      await changeHeld(p.file, (doc) => {
        const item = findItem(doc, ref);
        if (brief !== null) setBrief(item, brief);
        const st = statusOf(item);
        if ((from === null ? !CLOSED.has(st) : st === from) && st !== to) setStatus(doc, typeof ref === 'string' ? ref : { id: ref.id, at: doc.items.indexOf(item) }, to, ctx(p));
      });
      return null;
    } catch (e) {
      if (!e.status) log(`a run could not set its task's status: ${e.message}`);
      return words(`The task's status could not be changed: ${e.message}`, 400);
    }
  }
  const ctx = (p) => ({ today: todayIn(p.settings.timeZone, now()), ownerId: p.settings.ownerId, projects: [...projectsByName(projectsDir()).keys()] });

  /** Follow run `r`'s chat until its turn ends (its status events, and a look now). */
  function follow(r) {
    if (followed.has(r.id) || !r.session) return;
    const look = (snap) => {
      if (snap === null) return settleFrom(r, null);
      if (snap.busy || snap.pending) return null;
      return settleFrom(r, snap);
    };
    followed.set(r.id, o.chat.follow(r.session, look));
    look(o.chat.peek(r.session));
  }

  /** A run whose chat is idle (or gone: null): settled by how its turn ended. */
  function settleFrom(r, snap) {
    if (snap && snap.lastEnd) {
      const end = endOf(snap.lastEnd, snap.lastError);
      return settle(r, { ...end, answer: snap.lastText || '' });
    }
    // No end in the chat itself (a chat restored after a restart): the kept end of its turn, else gone for good.
    const kept = r.conversation && r.message ? o.chat.turnEnd(r.conversation, r.message) : null;
    if (kept) return settle(r, { ...endOfRecord(kept), answer: snap ? snap.lastText || '' : '' });
    return settle(r, { state: 'stopped', reason: !r.session ? REASONS.never : snap === null && followed.has(r.id) ? REASONS.closed : REASONS.gone, answer: snap ? snap.lastText || '' : '' });
  }

  /** End run `r`: what the session left, the final record, then the task's status (review, or open again). */
  async function settle(r, { state, reason, answer }) {
    if (settling.has(r.id)) return null;
    settling.add(r.id);
    const stop = followed.get(r.id);
    followed.delete(r.id);
    stop?.();
    try {
      const p = place();
      let left = { commits: [], changed: [], more: 0 };
      const from = readStart(r.id);
      let treeDir = null;
      try {
        // Without what it started from (a lost state folder) nothing can be told apart: nothing is listed.
        if (from) {
          const { repos, tree } = await runRepos(r);
          treeDir = tree;
          left = await leftIn(repos, from.start, { run, skip: [p.folder], before: from.before, beforeCut: from.beforeCut, since: Date.parse(r.startedAt) });
        }
      } catch (e) {
        log(`a run could not read its folder's git state: ${e.message}`);
      }
      let out = null;
      let over = false; // settled already (here, a moment ago)
      await withLock(p.file, async () => {
        const cur = readRun(p, r.id);
        over = !!cur && cur.state !== 'running';
        if (!cur || cur.state !== 'running' || cur.writer !== me()) return;
        const fin = { ...cur, ...pick(r), state, reason: reason ? words(reason, 400, treeDir) : null, answer: words(answer, 4000, treeDir), endedAt: now().toISOString(), commits: left.commits.map((c) => ({ ...c, subject: words(c.subject, 200, treeDir) })), changed: left.changed, more: left.more };
        // The task's status first, then the final record. A stop in between leaves the run running, and the next look
        // (settleRunning) settles it again, with the status set already; the other way round, a finished run would
        // leave its task doing, and nothing looks at a finished run again.
        fin.statusError = await taskStatus(p, fin.item, state === 'done' ? 'review' : fin.was, { from: 'doing' });
        out = writeFinal(p, fin, cur);
      });
      if (out || over) dropStart(r.id);
      return out ? viewRun(out, me()) : null;
    } catch (e) {
      log(`a run could not be settled: ${e.message}`);
      return null;
    } finally {
      settling.delete(r.id);
    }
  }
  /**
   * Write a run's final record. When its check still refuses what the folder or the session gave (a last resort: a
   * file of a name a run does not hold is counted, never listed, folders.mjs), the record is written without its lists,
   * saying why, and if even that is refused, as it
   * was at the start with only its end: a run never stays running because of what it found. A file that cannot be
   * written (a stop, a full disk) still throws: the run stays running and is settled on the next look.
   */
  function writeFinal(p, fin, cur) {
    try {
      return writeRun(p, fin);
    } catch (e) {
      if (!e.refused) throw e;
      log(`a run's final record was refused (${e.message}): it is written without its lists`);
      const why = `What it left could not be kept on the run (${e.message.replace(/^a run record /, '')})`;
      const lean = { commits: [], changed: [], more: fin.more + fin.changed.length, reason: words(fin.reason ? `${fin.reason}. ${why}` : why, 400) };
      try {
        return writeRun(p, { ...fin, ...lean });
      } catch (e2) {
        if (!e2.refused) throw e2;
        return writeRun(p, { ...cur, ...lean, state: fin.state, endedAt: fin.endedAt, statusError: fin.statusError });
      }
    }
  }
  // What the runner knows of a run beyond its file (the session, set right after the chat opened).
  const pick = (r) => ({ session: r.session, conversation: r.conversation, message: r.message, model: r.model, effort: r.effort });

  /** Every running run of this dashboard: followed, or settled when its session's turn has ended (a restart). */
  function settleRunning() {
    let p;
    try {
      p = place();
    } catch {
      return;
    }
    for (const r of listRuns(p)) {
      // A run that ends by itself (alone.mjs: a branch and no chat) is settled by its own runner.
      if (r.state !== 'running' || r.writer !== me() || endsByItself(r) || followed.has(r.id) || settling.has(r.id) || starting.size) continue;
      if (!r.session) {
        settleFrom(r, null);
        continue;
      }
      const snap = o.chat.peek(r.session);
      if (snap && (snap.busy || snap.pending)) follow(r);
      else settleFrom(r, snap);
    }
  }

  /** "Accept": the task the session did is done. */
  async function accept(ref) {
    const p = place();
    return withLock(p.file, async () => {
      let next = null;
      const r = await changeHeld(p.file, (doc) => {
        const item = findItem(doc, ref);
        if (statusOf(item) !== 'review') throw fail(409, `"${item.id}" is not ready for review`, 'not-review');
        const c = ctx(p);
        const done = setStatus(doc, ref, 'done', c).item;
        // A repeating task accepted is done like any other close: its next occurrence is made (store.mjs afterClose).
        next = afterClose(doc, done, c.today);
        return done;
      });
      return { item: r.result.id, ...(next ? { next: next.id } : {}) };
    });
  }

  /** "Send back": the task is open again, and what the owner wrote is added to the brief of its next run. */
  async function sendBack(ref, text) {
    if (typeof text !== 'string' || !text.trim()) throw fail(400, 'say what is to be done differently');
    const p = place();
    return withLock(p.file, async () => {
      const r = await changeHeld(p.file, (doc) => {
        const item = findItem(doc, ref);
        if (statusOf(item) !== 'review') throw fail(409, `"${item.id}" is not ready for review`, 'not-review');
        setBrief(item, briefAfter(briefOf(item), checkBrief(text)));
        return setStatus(doc, ref, 'open', ctx(p)).item;
      });
      return { item: r.result.id, brief: briefOf(r.result) };
    });
  }

  /**
   * The brief with what the owner wrote after a run added: the brief he started from, then each text he sent back,
   * the oldest left out first when they no longer fit in a brief together (the newest always stays, or it is refused).
   */
  function briefAfter(brief, text) {
    const at = brief.indexOf(AFTER);
    const own = at >= 0 ? brief.slice(0, at) : brief;
    const sent = [...(at >= 0 ? brief.slice(at + AFTER.length).split(AFTER) : []), text];
    const join = () => own + sent.map((x) => AFTER + x).join('');
    while (sent.length > 1 && join().length > BRIEF_MAX) sent.shift();
    if (join().length > BRIEF_MAX) throw fail(400, `the brief and what you wrote are more than ${BRIEF_MAX} characters together: write at most ${Math.max(0, BRIEF_MAX - own.length - AFTER.length)} characters`);
    return join();
  }

  /**
   * "Remove the branch" of a task's Do it runs (a press of his, or the task dropped): its worktree and its branch go
   * by alonegit.mjs dropRunBranch's own rules, so a branch with a commit no other branch holds, or a worktree with
   * files changed, is kept and the answer says why. → { removed, why?, branch } | null (no such branch of this computer).
   */
  /**
   * Publish what a run by itself of a repeating task prepared (publish.mjs): an App chat the owner watches, in the
   * project's own folder (never one of its code repositories), on `c.provider` (left out: the folder's default
   * provider), with his own session defaults (defaults: true; this press never chooses a mode), whose first message is
   * publishBrief. Only the run's own computer publishes it, once (two presses: one chat), and only the newest run of its
   * series. → { chat, project, branch, provider, commits, changed, brief }, or with `dryRun` the same without `chat`
   * (what a card shows).
   */
  function publish(runId, c = {}, { dryRun = false } = {}) {
    if (!dryRun && publishing.has(runId)) return publishing.get(runId);
    const go = publishBegin(runId, c, { dryRun });
    if (dryRun) return go;
    const pr = go.finally(() => publishing.delete(runId));
    publishing.set(runId, pr);
    return pr;
  }
  /**
   * A run of this computer that is the kind its owner publishes, read with its task. `review`: also the newest run of
   * a task that waits in review on it, when it left commits or changed files (his Published already). → { p, r, raw,
   * view, counts, items }
   */
  function publishableRun(runId, { review = false } = {}) {
    const p = place();
    const r = readRun(p, runId);
    if (!r) throw fail(404, 'there is no such run');
    if (r.writer !== me()) throw fail(409, 'that run was made on another computer: publish it there, where its copy of the project is', 'elsewhere');
    const { doc } = readDoc(p.file);
    const items = (doc.items || []).filter(isObj);
    const raw = items.find((x) => x.id === r.item) || null;
    const view = raw ? { id: raw.id, status: statusOf(raw), repeat: raw.repeat, work: raw.work } : null;
    const counts = { by: r.by, item: r.item, state: r.state, commits: r.commits.length, changed: r.changed.length + (r.more || 0) };
    const inReview = review && view && view.status === 'review' && r.state === 'done' && (counts.commits > 0 || counts.changed > 0)
      && !listRuns(p, { item: r.item }).some((x) => x.id !== r.id && String(x.startedAt) > String(r.startedAt));
    if (!inReview && !publishable(counts, view)) throw fail(409, 'that run has nothing to publish: only a run by itself of a repeating task that left commits or changed files is published this way', 'not-ready');
    return { p, r, raw, view, counts, items };
  }
  /**
   * The owner's "Published already" (the Report sheet): the run's work went out another way, so it leaves Waits for
   * you for good (publish.mjs markPublishedAlready). Nothing is opened, pushed or changed in git. A task that waited in
   * review on it is accepted, as his Publish accepts it. → { run, published }
   */
  async function publishedAlready(runId) {
    const { r, view } = publishableRun(runId, { review: true });
    if (readPublished().has(runId)) throw fail(409, 'it is marked published already, or a publish session was started for it', 'published');
    markPublishedAlready(runId, now());
    if (view.status === 'review') await accept(r.item).catch((e) => log(`the task of a run published already could not be accepted: ${e.message}`));
    return { run: runId, published: true };
  }
  async function publishBegin(runId, c, { dryRun }) {
    const { p, r, raw, view, counts, items } = publishableRun(runId);
    const published = readPublished().get(runId);
    if (published && published.outside) throw fail(409, 'it was published already, another way: there is nothing left to publish here', 'published');
    if (published) return { chat: published.chat, existing: true, project: r.project, branch: r.branch || null };
    // A later run of the same series replaces it, when it still runs or left work of its own (publish.mjs replaces).
    const series = seriesOf(raw);
    const inSeries = new Set(items.filter((x) => seriesOf(x) === series).map((x) => x.id));
    if (listRuns(p).some((x) => x.id !== r.id && x.by === 'schedule' && inSeries.has(x.item) && String(x.startedAt) > String(r.startedAt) && replaces({ state: x.state, commits: (x.commits || []).length, changed: (x.changed || []).length + (Number(x.more) || 0) }))) throw fail(409, 'a newer run of this task replaced it: publish that one', 'replaced');
    const pdir = projectFolder(r.project);
    const top = await repoTop(folderOf(pdir, r.folder), run);
    const asked = branchOf(r.item);
    // A run in the project's own folder has a copy of each code repository inside its copy: each one that holds work
    // is named with its own branch (publish.mjs repoParts).
    const nested = top ? await nestedOf(pdir, r.folder, run) : [];
    const inCopy = nestedIn(top ? keptTree(top, asked) : null, nested, asked);
    const parts = repoParts(r, (repo) => {
      const n = nested.find((x) => x.repo === repo);
      return n ? treeBranch(n.top, asked) : null;
    });
    // Where each part stands against its remote main (pubstate.mjs): changes already there are not published again,
    // and a branch that starts from commits not on the remote main is never offered (they would go with it).
    const st = await runState(parts.map((x) => ({
      repo: x.repo, top: x.repo === r.folder ? top : (nested.find((n) => n.repo === x.repo) || {}).top || null, branch: x.branch,
      shorts: r.commits.filter((c) => c && c.repo === x.repo).map((c) => c.short), commits: x.commits, changed: x.changed, since: r.startedAt || null,
    })), { run, label: repoLabel });
    if (st.published) throw fail(409, 'its changes are on the remote main already: there is nothing left to publish', 'published');
    if (!st.offer && st.why) throw fail(409, `it is not published from here: ${st.why}`, 'held');
    const stateOf = new Map(st.parts.filter((x) => x.state !== 'ready').map((x) => [x.repo, x]));
    // A copy is named only while it holds files not committed: else the commits are on the branch, and the copy goes
    // once the chat has started (the branch stays for that chat).
    const repos = splitParts(r, parts) ? parts.map((x) => ({ ...x, ...(stateOf.has(x.repo) ? { state: stateOf.get(x.repo).state, ...(stateOf.get(x.repo).why ? { why: stateOf.get(x.repo).why } : {}) } : {}), tree: x.changed ? (x.repo === r.folder ? (top ? keptTree(top, asked) : null) : (inCopy.find((n) => n.repo === x.repo) || {}).dir || null) : null })) : null;
    const tree = top && counts.changed ? keptTree(top, asked) : null;
    const brief = publishBrief({ title: r.title, project: r.project, branch: r.branch || asked, tree, commits: counts.commits, changed: counts.changed, state: r.state, answer: r.answer, ...(repos ? { repos } : {}) });
    const provider = c.provider || (await o.defaultProvider(pdir, null, 'claude'));
    if (!provider) throw fail(400, 'there is no provider for Claude Code yet: add one under Providers first', 'no-provider');
    if (typeof provider !== 'string' || !serves(provider, 'claude')) throw fail(400, 'that provider does not serve Claude Code');
    const would = { project: r.project, branch: r.branch || asked, provider, commits: counts.commits, changed: counts.changed, ...(repos ? { repos: repos.map(({ tree: _t, ...x }) => x) } : {}), brief };
    if (dryRun) return { dryRun: true, ...would };
    // The owner's own chat, also from his yes to Tia's card (publishing needs his access): never marked hers. The run
    // is marked handed on before the chat opens, so a crash in between can never lead to a second publish chat.
    markPublished(runId, null, now());
    let opened;
    try {
      opened = await o.chat.open({ dir: pdir, tool: 'claude', profile: provider, title: `Publish: ${words(r.title, 120).replace(/\s+/g, ' ')}`, text: brief, defaults: true });
    } catch (e) {
      unmarkPublished(runId);
      throw e;
    }
    if (!opened.sent) {
      unmarkPublished(runId);
      throw fail(409, `the publish chat did not start: ${words(opened.why || 'its first message did not go', 300)}`, 'not-sent');
    }
    markPublished(runId, opened.id, now());
    // A task that waited in review (a step of its run needed an OK and was refused): his Publish is his look, so the
    // task is accepted too and its next occurrence is made, as Accept does.
    if (view.status === 'review') await accept(r.item).catch((e) => log(`the task of a published run could not be accepted: ${e.message}`));
    // Each copy that holds nothing uncommitted goes (the code repositories' first); one with files changed stays.
    if (top) await releaseCopy(top, asked, nested, { run }).catch((e) => log(`the copy of a published run could not be removed: ${e.message}`));
    return { chat: opened.id, ...would };
  }

  async function removeBranch(itemId) {
    const p = place();
    const mine = listRuns(p, { item: itemId }).filter((r) => r.branch && !endsByItself(r) && r.writer === me());
    if (!mine.length) return null;
    if (mine.some((r) => r.state === 'running')) throw fail(409, 'a session works on that branch now: it stays until the session has ended', 'running');
    const r = mine[0];
    const top = await repoTop(folderOf(projectFolder(r.project), r.folder), run);
    if (!top) return { removed: false, why: `${r.project} is not a git repository any more`, branch: r.branch };
    // The copy may hold the code repositories' worktrees of a run by itself of the same task (alone.mjs): those first.
    return { ...(await dropCopy(top, branchOf(r.item), await nestedOf(projectFolder(r.project), r.folder, run), { run })), branch: r.branch };
  }

  /**
   * The runs, newest first, as the page and the command get them. f: { item, project, day (YYYY-MM-DD in Work's time
   * zone), id (that one run, read by its file alone: also one older than the newest a list reads) }.
   */
  function list(f = {}) {
    const p = place();
    const tz = p.settings.timeZone;
    const label = labels();
    const billing = billings();
    const one = f.id ? readRun(p, f.id) : null;
    // A task another program added (a Work token): its runs carry the token's name, so Activity never shows its words
    // as the owner's. Only a run that started after the task came in (a task of his that once had this id is another).
    const fromById = new Map();
    try {
      const { doc } = readDoc(p.file);
      for (const x of Array.isArray(doc.items) ? doc.items : []) {
        const fr = x && typeof x === 'object' ? fromOf(x) : null;
        if (fr && typeof x.id === 'string') fromById.set(x.id, fr);
      }
    } catch {
      /* no list to read now: the runs are shown without it */
    }
    const fromOfRun = (r) => {
      const fr = fromById.get(r.item);
      return fr && (!fr.at || String(r.startedAt || '') >= fr.at) ? { from: fr.name } : {};
    };
    const marks = readPublished();
    // A look of Tia's (src/operator/look.mjs) is no run of Work's: its record stays in the folder, not in the list.
    return (f.id ? (one ? [one] : []) : listRuns(p, f.item ? { item: f.item } : {}))
      .filter((r) => r.by !== 'look' && (!f.item || r.item === f.item))
      .filter((r) => (!f.project || r.project === f.project) && (!f.day || todayIn(tz, new Date(r.startedAt)) === f.day))
      .map((r) => ({ ...shown(r, label), billing: billing(r.provider), day: todayIn(tz, new Date(r.startedAt)), where: where(r), ...fromOfRun(r), ...publishedOf(marks.get(r.id)) }));
  }

  /**
   * How a run was kept as published another way (publish.mjs markPublished `outside`), for its Report: { published:
   * { how, parts? } } with each part's release, share and the lines of the run the release does not hold, or {}.
   */
  function publishedOf(m) {
    const o = m && isObj(m.outside) ? m.outside : null;
    if (!o || (o.how !== 'git' && o.how !== 'owner')) return {};
    const str = (v) => (typeof v === 'string' ? v : undefined);
    const parts = Array.isArray(o.parts) ? o.parts.filter(isObj).map((x) => JSON.parse(JSON.stringify({
      repo: str(x.repo), how: str(x.how), version: str(x.version), share: Number.isFinite(x.share) ? x.share : undefined,
      missing: Array.isArray(x.missing) ? x.missing.filter((l) => typeof l === 'string') : undefined,
    }))) : null;
    return { published: { how: o.how, ...(parts ? { parts } : {}) } };
  }

  /** The newest run of each item: { [item id]: { id, state, session, startedAt, endedAt, reason, here, answer } }. */
  function latest() {
    let p;
    try {
      p = place();
    } catch {
      return {};
    }
    const out = {};
    for (const r of listRuns(p)) {
      if (out[r.item] || r.by === 'look') continue;
      // project and folder with the session: its chat works in Hoprig's own copy on a branch, and the Workspace page
      // lists that session under its project by them (not under other folders).
      out[r.item] = { id: r.id, by: r.by, state: r.state, session: r.session, project: r.project, folder: r.folder, startedAt: r.startedAt, endedAt: r.endedAt, reason: r.reason, here: r.writer === me(), answer: r.answer.length > 300 ? `${r.answer.slice(0, 299)}…` : r.answer, statusError: r.statusError };
    }
    return out;
  }

  return {
    plan, start, accept, sendBack, removeBranch, publish, publishedAlready, list, latest, settleRunning,
    /** Settle what a restart left, and look at running runs now and then. */
    begin() {
      setTimeout(() => settleRunning(), 0).unref?.();
      timer = setInterval(() => settleRunning(), TICK_MS);
      timer.unref?.();
    },
    close() {
      clearInterval(timer);
      for (const stop of followed.values()) stop();
      followed.clear();
    },
  };
}
