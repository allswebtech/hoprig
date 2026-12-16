// A tool call as a card, drawn by its kind: an edit or write as a real diff, a shell command with its output and how
// it ended, a read, a search, a web page, a skill, an agent (its own steps nest inside, see timeline.js) and a
// workflow (its phases and agents, see agents.js). Long output shows its first lines and a "Show all". Whether a
// call worked is said by an icon and a word as well as a colour. Everything from Claude is set as text.
import { icon } from '../icons.js';
import { fill, chatFullTime as fullTime, h, tipWords } from '../lib.js';
import { mdView } from '../mdtext.js';
import { taskLine, taskStop, workflowView } from './agents.js';
import { addedView, diffView, hunkCounts, hunksOf } from './diff.js';
import { findingsView } from './findings.js';
import { pathButton, repathButton } from './pathmenu.js';
import { imageButton } from './imageview.js';
import { exitCode, inFolder, lineCount, notRun, toolLine, took } from './words.js';

const SHOW_LINES = 12;
// The small picture at the start of a call's line: what kind of call it is (the state is the colour and the words).
const KIND_ICON = { shell: 'terminal', read: 'book', edit: 'pencil', search: 'search', web: 'external', agent: 'user', workflow: 'grid', plan: 'clipboard', question: 'comment', todo: 'tasks' };
const OPEN_KINDS = new Set(['edit', 'agent', 'workflow', 'plan', 'question']); // open by default: what they did is the point
// Open in every view: the call is the whole answer (a code review's findings, findings.js).
const ALWAYS_OPEN = new Set(['ReportFindings']);

/** Text shown by its first lines, with a "Show all" that opens the rest in place (no scroll box inside the list). */
export function outputView(text, { err = false, lines = SHOW_LINES, cls = 'chat-out' } = {}) {
  const all = String(text || '').replace(/\n+$/, '');
  const rows = all.split('\n');
  const pre = h(`pre.${cls}${err ? '.chat-is-err' : ''}`, rows.length > lines + 3 ? rows.slice(0, lines).join('\n') : all);
  if (rows.length <= lines + 3) return pre;
  const more = h('button.btn.small.ghost.chat-showall', { type: 'button', onclick: () => {
    fill(pre, all);
    more.remove();
  } }, `Show all ${rows.length} lines`);
  return h('div.chat-outwrap', pre, more);
}

/** The input of an edit as a diff (the edit's own lines, since the file's numbers come with the result). */
function editInput(name, i) {
  if (name === 'Write') return addedView(i.content || '');
  if (name === 'NotebookEdit') return outputView(i.new_source || '', { cls: 'chat-code' });
  const pairs = Array.isArray(i.edits) ? i.edits : [i];
  return diffView(pairs.flatMap((e) => hunksOf(e.old_string || '', e.new_string || '')), { numbers: false });
}

/**
 * A path as the owner reads it: inside the chat's folder, relative to it. It keeps the whole path (data-path), so the
 * page can say it again once it knows the folder (rePaths): a card drawn before the first state has no folder yet.
 */
/** A folder (a search's "in"): the text only, not a button (the editor opens files). */
export const pathPlain = (p, cwd) => h('span.chat-p', { dataset: { path: String(p || '') } }, inFolder(p, cwd));
// A picture file opens in the chat's popup (imageview.js); its words are said again like a path's (rePaths).
export const pathText = (p, cwd, line = 0) => imageButton(p, { cwd, shown: h('span.chat-p', { dataset: { path: String(p || '') } }, inFolder(p, cwd)) })
  || pathButton(p, { cwd, line, shown: inFolder(p, cwd) }) || h('span.chat-p', { dataset: { path: String(p || '') } }, inFolder(p, cwd));
/** Every path drawn under `root`, said again relative to `cwd`. */
export function rePaths(root, cwd) {
  if (cwd) for (const b of root.querySelectorAll('.chat-imgbtn')) b.dataset.cwd = cwd; // a picture (imageview.js): its popup says it in the folder
  for (const el of root.querySelectorAll('[data-path], [data-pathfile]')) {
    if (el.dataset.pathfile !== undefined) {
      repathButton(el, cwd);
      el.textContent = inFolder(el.dataset.pathfile, cwd);
    } else el.textContent = inFolder(el.dataset.path, cwd);
  }
}

/** What a tool call was given, as a person reads it. `put(text)`: puts words in the message box (a finding's Fix). */
export function inputView(ev, cwd, put = null) {
  const i = ev.input || {};
  const path = (p) => (p ? h('p.chat-path', pathText(p, cwd)) : null);
  switch (ev.toolKind) {
    case 'edit':
      return [path(i.file_path || i.notebook_path), editInput(ev.name, i)];
    case 'shell':
      return [
        // The head says a short command already: the block only for one it cuts (several lines, or long).
        i.command && (ev.asking || /\n/.test(i.command.trim()) || i.command.length > 80) ? h('pre.chat-cmd', h('span.chat-cmd-prompt', { 'aria-hidden': 'true' }, '$ '), i.command) : null,
        i.description ? h('p.chat-hint', i.description) : null,
        i.run_in_background ? h('p.chat-hint', icon('clock', { size: 13 }), ' Runs in the background') : null,
      ];
    case 'read':
      return i.file_path ? h('p.chat-path', pathText(i.file_path, cwd, Number(i.offset) || 0), i.offset ? ` · from line ${i.offset}` : '', i.limit ? ` · ${i.limit} lines` : '') : null;
    // The head already names the pattern, the address or the query: here only what it adds.
    case 'search':
      return i.path || i.glob ? h('p.chat-path', i.path ? ['in ', pathPlain(i.path, cwd)] : '', i.path && i.glob ? ' · ' : '', i.glob || '') : null;
    case 'web':
      return i.prompt ? h('p.chat-hint', i.prompt) : null;
    case 'agent':
      return [
        h('p.chat-hint', [i.subagent_type, i.model, i.effort ? `effort ${i.effort}` : null].filter(Boolean).join(' · ')),
        i.prompt ? h('details.chat-prompt', h('summary', 'The task it was given'), outputView(i.prompt, { cls: 'chat-plain' })) : null,
      ];
    case 'plan':
      return i.plan ? mdView(i.plan) : null;
    case 'question':
      return (Array.isArray(i.questions) ? i.questions : []).map((q) => h('p.chat-hint', q.question || ''));
    case 'todo':
      return null;
    case 'workflow':
      return i.script ? h('details.chat-prompt', h('summary', 'Its script'), outputView(i.script, { cls: 'chat-code' })) : null;
    default:
      if (ev.name === 'Skill') return i.args ? h('p.chat-path', i.args) : null;
      // The findings of /code-review as a list (findings.js); Fix this one and Fix all write into the message box.
      if (ev.name === 'ReportFindings') return findingsView(i, { cwd, ...(put ? { fill: put } : {}) });
      return Object.keys(i).length ? outputView(JSON.stringify(i, null, 2), { cls: 'chat-code' }) : null;
  }
}

/**
 * A tool call's card. ev: the `tool` event, or a `tool-start` while its input is still written. o: { cwd, stopTask,
 * view() (the transcript view: normal, thinking or verbose), fill(text) (puts words in the message box) }.
 * The card has: .finish(toolEvent), .result(resultEvent), .progress(elapsedS), .task(task), and .steps (where a
 * subagent's own events go); for its group's line (toolgroup.js) .call(), .fate() and .counts().
 */
export function toolCard(ev, o = {}) {
  const path = (p) => (p ? h('p.chat-path', pathText(p, o.cwd)) : null);
  const state = h('span.chat-tool-state', { 'aria-hidden': 'true' });
  const verb = h('span.chat-tool-verb');
  const detail = h('span.chat-tool-detail');
  const end = h('span.chat-tool-end');
  const tookSlot = h('span.chat-tool-tookslot'); // how long the call took, once it ended (its tip: when it began and ended)
  const said = h('span.chat-tool-said'); // "failed", "running": the state in words
  const okd = h('span.chat-tool-said.chat-tool-okd'); // "allowed by you": its OK card, folded into this card
  const input = h('div.chat-tool-input');
  const out = h('div.chat-tool-result');
  const taskBox = h('div.chat-tool-task');
  const steps = h('div.chat-steps');
  const el = h('details.chat-item.chat-tool.chat-is-running',
    h('summary', state, verb, detail, said, okd, end, tookSlot, h('span.chat-tool-chev', { 'aria-hidden': 'true' }, icon('chevronRight', { size: 14 }))),
    h('div.chat-tool-body', input, taskBox, steps, out));
  el.dataset.kind = ev.toolKind || 'other';
  el.steps = steps;
  let last = ev;
  let added = null;
  let quiet = false; // a card that waits for the owner shows the input (a question, a plan): not twice
  let now = 'running'; // running → asking (an OK card is open) → done | refused (the owner said no) | failed (an edit)
  let fate = null; // how it ended, for its group's line: ok | failed | notrun (null while it runs or waits)
  let shown = null; // the +/- counts its line shows

  const counts = (c) => ((shown = c), fill(end, h('span.chat-plus', `+${c.added}`), ' ', h('span.chat-minus', `−${c.removed}`)));
  const head = (e) => {
    fill(state, icon(KIND_ICON[e.toolKind] || 'zap', { size: 16 }));
    const line = e.input ? toolLine(e.name, e.input, now) : { verb: toolLine(e.name, {}, now).verb, detail: e.title || '', mono: e.toolKind !== 'agent' };
    fill(verb, line.verb);
    detail.className = `chat-tool-detail${line.mono ? ' mono' : ''}`;
    const i = e.input || {};
    // An edit: the file, and what it changes at the end of the line (Claude Code's own count once it ran; nothing
    // when the owner said no: nothing changed).
    if (e.toolKind === 'edit' && e.input) {
      fill(detail, pathText(i.file_path || i.notebook_path, o.cwd));
      if (now === 'refused' || now === 'stopped' || now === 'failed') fill(end, (shown = null));
      else if (!added && e.name !== 'NotebookEdit') counts(e.name === 'Write' ? { added: lineCount(i.content), removed: 0 } : hunkCounts((Array.isArray(i.edits) ? i.edits : [i]).flatMap((x) => hunksOf(x.old_string || '', x.new_string || ''))));
    } else fill(detail, line.detail || e.title || '');
  };
  head(ev);

  // Open by default: in the transcript view Verbose every call; in Normal and Thinking none (collapsed into its
  // summary line). Without a view (an older caller): the kinds whose content is the point.
  const view = () => (o.view ? o.view() : null);
  const wantsOpen = (e) => ALWAYS_OPEN.has(e.name) || (view() ? view() === 'verbose' : OPEN_KINDS.has(e.toolKind) && (e.toolKind !== 'agent' || !e.agent));
  el.finish = (e) => {
    last = e;
    el.dataset.kind = e.toolKind || 'other';
    head(e);
    if (!quiet) fill(input, inputView(e, o.cwd, o.fill));
    if (!el.dataset.touched) el.open = wantsOpen(e);
  };
  /** The transcript view changed: every call opens (Verbose) or folds to its line (its group's line says a failure). */
  el.applyView = (v) => {
    el.open = v === 'verbose' || ALWAYS_OPEN.has(last.name);
  };
  el.addEventListener('toggle', () => (el.dataset.touched = '1'));
  if (ev.input) el.finish(ev);

  el.progress = (s) => {
    if (el.classList.contains('chat-is-running') && Number.isFinite(s)) fill(end, `${Math.round(s)} s`);
  };

  const result = (res) => {
    // Claude Code wraps a refused or broken call in <tool_use_error>: the words inside are what the owner reads.
    const r = { ...res, text: String(res.text || '').replace(/^\s*<tool_use_error>([\s\S]*?)<\/tool_use_error>\s*$/, '$1') };
    el.classList.remove('chat-is-running');
    // The owner stopped it, or said no: his act, said in grey, with no words that were written for Claude. A call that
    // never ran is never said in the past: Stop while its OK card was open, or an edit (one step: stopped, nothing
    // was written). One that was running when he stopped it ran until then ("Ran … · stopped by you").
    // A call the dashboard's restart cut (src/chat/restart.mjs restartCut) is said as that, never as his Stop; a question
    // it cut was never answered, and he answers it in a message.
    if (r.stopped || r.denied) {
      const cutQuestion = r.restart && last.toolKind === 'question';
      const never = now === 'asking' || now === 'refused' || last.toolKind === 'edit' || cutQuestion;
      now = r.denied ? 'refused' : never ? 'stopped' : 'done';
      fate = now === 'done' ? 'ok' : 'notrun';
      head(last);
      el.classList.add('chat-is-stopped');
      fill(said, r.denied ? 'you said no' : r.restart ? 'ended by the dashboard\'s restart' : 'stopped by you');
      if (r.denied && r.text) el.open = true; // his reason shows under the head (the head itself stays short)
      if (now !== 'done' && last.toolKind === 'edit') fill(input); // nothing was written: no diff (the head names the file)
      if (cutQuestion) el.open = true;
      return fill(out, r.denied && r.text ? h('p.chat-hint', `Your reason: “${r.text}”`) : cutQuestion ? h('p.chat-hint', 'Answer it in a message.') : null);
    }
    // Refused before it ran (Don't ask mode, a deny rule) or its OK never answered (the dashboard restarted): Not run,
    // and why; never "Ran … failed", never the words Claude Code wrote for the model (words.js notRun).
    const no = r.ok ? null : notRun(r.text);
    if (no) {
      now = 'refused';
      fate = 'notrun';
      head(last);
      el.classList.add('chat-is-stopped');
      fill(said, no.why);
      if (last.toolKind === 'edit') fill(input); // nothing was written: no diff
      if (no.hint) el.open = true;
      return fill(out, no.hint ? h('p.chat-hint', no.hint) : null);
    }
    // A change of a file that failed (a rule refused it, the text to replace was not there) wrote nothing: never
    // "Wrote … failed +1"; its head says so ("Could not write"), without counts or a diff.
    const unwritten = !r.ok && last.toolKind === 'edit';
    now = unwritten ? 'failed' : 'done';
    fate = r.ok ? 'ok' : 'failed';
    head(last);
    el.classList.add(r.ok ? 'chat-is-ok' : 'chat-is-err');
    const code = last.toolKind === 'shell' ? exitCode(r.text) : null;
    fill(said, r.ok || unwritten ? null : code !== null ? `failed · exit ${code}` : 'failed');
    if (unwritten) fill(input);
    // A failure opens by itself in Verbose only (and for an older caller without a view): in Normal and Thinking its
    // group's line says it ("· 1 failed"), and its own head in red.
    if (!r.ok && (!view() || view() === 'verbose')) el.open = true;
    const kind = last.toolKind;
    if (kind === 'edit' && r.ok) {
      if (r.diff && r.diff.length) {
        // Claude Code's own patch: the file's real line numbers.
        fill(input, path((last.input || {}).file_path), diffView(r.diff));
        added = hunkCounts(r.diff);
        counts(added);
      }
      return fill(out);
    }
    // The to-do list is in the dock; a question's answers and a plan's approval are on their own card.
    // A code review's own result ("1 finding reported.") says only what its list shows.
    if ((kind === 'todo' || kind === 'plan' || kind === 'question' || ALWAYS_OPEN.has(last.name)) && r.ok) return fill(out);
    if (kind === 'read' && r.ok) {
      fill(end, (n => `${n} ${n === 1 ? 'line' : 'lines'}`)(lineCount(r.text)));
      return fill(out, h('details.chat-prompt', h('summary', 'What it read'), outputView(r.text, { cls: 'chat-code' })));
    }
    if (kind === 'agent' && r.ok) return fill(out, r.text ? h('details.chat-prompt', h('summary', 'Its report'), h('div.chat-agent-answer', mdView(r.text))) : null);
    if (kind === 'workflow' && r.ok) return fill(out, r.text ? h('details.chat-prompt', h('summary', 'What Claude Code said'), outputView(r.text, { cls: 'chat-code' })) : null);
    if (kind === 'shell') {
      fill(out, r.text ? outputView(r.text, { err: !r.ok }) : h('p.chat-hint', 'No output.'));
      if (r.ok && !(last.input || {}).run_in_background) fill(end, code !== null ? `exit ${code}` : '');
      return out;
    }
    return fill(out, r.text ? outputView(r.text, { err: !r.ok }) : h('p.chat-hint', 'No output.'));
  };

  let task = null;
  let ended = false;
  el.result = (r) => {
    ended = true;
    const x = result(r);
    // A call that ran a second or more says how long, from its call to its result (both have their time in the record).
    const from = Number(last.at || ev.at); // a card drawn live from tool-start has its time from the tool event (finish)
    const to = Number(r.at);
    const ms = to - from;
    if (from > 0 && to > 0 && ms >= 1000 && !r.stopped && !r.denied && !(last.input || {}).run_in_background) {
      fill(tookSlot, tipWords(took(ms), `Began ${fullTime(from)} · ended ${fullTime(to)}`, '.chat-tool-took'));
    }
    if (task) el.task(task); // a result that comes after the task ended does not hide how it ended
    return x;
  };

  // The task this call started (an agent, a background shell, a workflow): its state, model, use and Stop.
  el.task = (t) => {
    task = t || null;
    if (!t) return fill(taskBox);
    const running = t.status === 'running';
    el.classList.toggle('chat-is-taskrun', running);
    fill(taskBox,
      h('div.chat-task-line', h('span', taskLine(t)), running && o.stopTask ? taskStop(t, o.stopTask) : null),
      t.type === 'workflow' ? workflowView(t) : null);
    // The call itself went well (it started the task); how the task ended is told by the icon and in words too.
    if (t.status === 'failed' || t.status === 'stopped') {
      if (t.status === 'failed') fate = 'failed';
      fill(said, t.status);
      el.classList.add(t.status === 'failed' ? 'chat-is-taskfail' : 'chat-is-taskstop');
    }
  };

  el.quiet = () => {
    quiet = true;
    if (now === 'running') {
      now = 'asking'; // "Wants to write": it waits for the OK card below
      head(last);
    }
    fill(input);
    el.open = false; // one line: the card below shows it
  };
  /**
   * The OK card below was answered: an allowed call runs now. `fold`: the card went (timeline.js), so this card says
   * the answer itself and shows its input again; outcome: allowed | allowed-always | denied.
   */
  el.answered = (allowed, fold = null) => {
    if (fold) {
      quiet = false;
      fill(okd, fold === 'allowed-always' ? 'allowed for this session' : fold === 'allowed-all' ? 'allowed by Allow everything' : allowed ? 'allowed by you' : '');
      if (allowed && now === 'asking') {
        fill(input, inputView(last, o.cwd, o.fill));
        if (wantsOpen(last) && !el.dataset.touched) el.open = true;
      }
      if (!allowed && !said.textContent) fill(said, 'you said no');
    }
    if (now !== 'asking') return;
    now = allowed ? 'running' : 'refused';
    head(last);
  };
  /**
   * Hoprig let it through without asking (src/chat/asks.mjs `allowed`): by Allow everything (`by` all), else by
   * Hoprig in bypass mode; `tip`: what it held, as the words' tip.
   */
  el.allowedBy = (by, tip = '') => {
    const words = by === 'all' ? 'allowed by Allow everything' : 'allowed by Hoprig (bypass)';
    fill(okd, tip ? tipWords(words, tip, '.chat-tool-okdtip') : words);
  };
  /** Its result came: the card says how the call ended (ran, failed, "stopped by you"). */
  el.ended = () => ended;
  /** Whether the call runs now: not while its OK waits, not after a no, and a start in the background is no run. */
  el.runs = () => !ended && now !== 'asking' && now !== 'refused' && !((last.input || {}).run_in_background);
  el.kindOf = () => last.toolKind;
  el.call = () => ({ id: ev.id, name: last.name || ev.name, input: last.input || {} });
  el.fate = () => fate;
  el.counts = () => (fate === 'ok' ? added || shown : null);
  el.added = () => added;
  return el;
}
