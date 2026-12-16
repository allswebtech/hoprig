// The findings of /code-review as a list the owner can act on, drawn from the input of Claude Code's ReportFindings
// tool (its input_schema as Claude Code 2.1.347 sends it): { level, findings: [{ file, line, summary, short_summary,
// failure_scenario, category, severity, verdict, outcome }] }, most severe first. Each finding is one row (its number,
// the severity in words, file:line as the chat's path button, the short summary), its summary and failure scenario
// folded under it, and Fix this one; Fix all when two or more are left to fix. Everything from Claude is set as text.
import { h, toast } from '../lib.js';
import { pathButton } from './pathmenu.js';
import { inFolder } from './words.js';

const SEVERITY = {
  important: ['Important', 'A bug this change adds or makes worse'],
  pre_existing: ['Pre-existing', 'A bug that was there before this change'],
  nit: ['Nit', 'A minor issue'],
};
const OUTCOME = { fixed: 'fixed', skipped: 'skipped', no_change_needed: 'no change needed' };

const str = (x) => (typeof x === 'string' ? x.trim() : '');
/** The row's words: the short summary, else the summary's first sentence (at most 120 characters). */
const titleOf = (f) => str(f.short_summary) || (/^.*?[.!?](?=\s|$)/.exec(str(f.summary))?.[0] || str(f.summary)).slice(0, 120);
const where = (f, cwd) => `${inFolder(f.file, cwd)}${f.line ? `:${f.line}` : ''}`;

/** The text goes into the chat's message box, after what is written there already, for the owner to send. */
function intoBox(text) {
  const box = document.querySelector?.('textarea.chat-input');
  if (!box || box.disabled || box.readOnly) return toast('The message box is not open here');
  box.value = box.value.trim() ? `${box.value.replace(/\s+$/, '')}\n${text}` : text;
  box.dispatchEvent(new Event('input', { bubbles: true })); // the box saves its draft and grows, as when typed
  box.focus();
  return undefined;
}

/** The input of a ReportFindings call as a list. o: { cwd, fill(text) } (fill: default, the chat's message box). */
export function findingsView(input, { cwd = '', fill = intoBox } = {}) {
  const list = (Array.isArray(input?.findings) ? input.findings : [])
    .filter((f) => f && typeof f === 'object' && str(f.file))
    .map((f, i) => ({ ...f, n: i + 1, line: Number.isInteger(f.line) && f.line > 0 ? f.line : 0 }));
  if (!list.length) return h('div.chat-findings', h('p.chat-hint', 'No findings.'));
  const ask = (f) => `Fix finding ${f.n}: ${titleOf(f)} (${where(f, cwd)})`;
  const open = list.filter((f) => !f.outcome || f.outcome === 'skipped');
  const row = (f) => {
    const sev = SEVERITY[f.severity];
    const spot = where(f, cwd);
    const more = [
      str(f.summary) && str(f.summary) !== titleOf(f) ? h('p', str(f.summary)) : null,
      str(f.failure_scenario) ? [h('p.chat-find-label', 'How it fails'), h('p', str(f.failure_scenario))] : null,
      [str(f.category), f.verdict === 'CONFIRMED' ? 'confirmed' : f.verdict === 'PLAUSIBLE' ? 'plausible' : ''].filter(Boolean).join(' · ') || null,
    ].filter(Boolean);
    return h('li.chat-find',
      h('div.chat-find-head',
        h('span.chat-find-n', String(f.n)),
        sev ? h(`span.chat-find-sev.chat-find-${f.severity}`, { title: sev[1] }, sev[0]) : null,
        pathButton(f.line ? `${f.file}:${f.line}` : f.file, { cwd, shown: spot }) || h('span.chat-p', spot),
        OUTCOME[f.outcome] ? h('span.chat-find-out', OUTCOME[f.outcome]) : null),
      h('p.chat-find-text', titleOf(f)),
      // More and Fix this one on one line; an opened More takes the whole width (findings.css).
      h('div.chat-find-acts',
        more.length ? h('details.chat-find-more', h('summary', 'More'), more.map((m) => (typeof m === 'string' ? h('p.chat-hint', m) : m))) : null,
        open.includes(f) ? h('button.btn.small.ghost.chat-find-fix', { type: 'button', onclick: () => fill(ask(f)) }, 'Fix this one') : null));
  };
  return h('div.chat-findings',
    h('ol.chat-find-list', list.map(row)),
    open.length > 1 ? h('div.chat-find-foot', h('button.btn.small.chat-find-fixall', { type: 'button', onclick: () => fill(open.map(ask).join('\n')) }, `Fix all ${open.length}`)) : null);
}
