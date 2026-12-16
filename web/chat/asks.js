// What waits for the owner: a permission card (Allow, Allow in this chat, Do not allow with a reason), Claude's questions
// (one or several, each with its choices, several at once where it allows, and a free answer), and a plan with
// Claude Code's three answers (approve and use auto mode, approve and review each edit, keep planning with a note).
// The number keys answer the newest card (keys.js of the page routes them here). Answers go to POST /answer.
import { icon } from '../icons.js';
import { api, fill, h, toast } from '../lib.js';
import { store } from '../store.js';
import { mdView } from '../mdtext.js';
import { inputView } from './tools.js';
import { heldActCard } from '../handsoff.js';
import { openMenu } from './menu.js';
import { askTitle, failText, grantItems, planAnswers, ruleWords } from './words.js';

const FILE_TOOLS = ['Bash', 'Edit', 'MultiEdit', 'Write', 'Read', 'NotebookEdit'];

/** A rule that covers only a part of a longer command (`ls x; exit 2` gives Bash(exit 2)): the menu says so. */
const onlyPart = (ev) => {
  const cmd = ev.tool === 'Bash' && ev.input && typeof ev.input.command === 'string' ? ev.input.command.trim() : '';
  return !!cmd && /[;&|\n]/.test(cmd) && !grantItems(ev.alwaysText).includes(`Bash(${cmd})`);
};

/** The number a button answers to, shown on it. */
const keyed = (n, ...kids) => [h('kbd.chat-key', { 'aria-hidden': 'true' }, String(n)), ...kids];

/**
 * A card for one `ask` event. o: { A (the chat's API path), cwd, after() (the state changed), who (the coding tool
 * as a sentence names it), modes (the chat's permission modes, for a plan's answers; null when not known) }. The card has .keys(n) (a number key pressed; true when it took it) and .closed(text, ok).
 */
export function askCard(ev, o) {
  const who = o.who || 'Claude';
  const status = h('p.chat-ask-status', { role: 'status' });
  const actions = h('div.chat-ask-actions');
  const body = h('div.chat-ask-body');
  const extra = h('div.chat-ask-extra'); // the deny reason, the plan note
  // A permission is asked as a question ("Allow Claude to run a command?"); the other cards keep their own words.
  const profileLabel = (n) => (((store.data && store.data.profiles) || []).find((p) => p.name === n) || {}).label || n;
  const said = askTitle(ev.tool, ev.input || {}, who, profileLabel);
  const wants = /^(.+?) wants to (.+)$/.exec(said);
  const title = ev.type === 'mcp' ? `The MCP server ${ev.server} asks you` : (!ev.type || ev.type === 'permission') && wants ? `Allow ${wants[1]} to ${wants[2]}?` : said;
  const el = h(`section.chat-item.chat-ask.chat-ask-${ev.type || 'permission'}`, { 'aria-label': title, tabindex: '-1' },
    h('div.chat-ask-head', icon(ev.type === 'question' || ev.type === 'mcp' ? 'info' : ev.type === 'plan' ? 'book' : 'alert', { size: 18 }), h('strong', title)),
    ev.description && !FILE_TOOLS.includes(ev.tool) ? h('p.chat-hint', ev.description) : null,
    body,
    // A held act's wall card says why it is his and what each answer does: no second grey line of it (HANDSOFF-13).
    ev.why && !(ev.card && ev.card.held) ? h('p.chat-hint.chat-ask-why', icon('info', { size: 14 }), h('span', ev.why)) : null,
    actions, extra,
    status);
  let keys = [];
  let busy = false;

  const answer = async (allow, more = {}) => {
    if (busy || el.done) return;
    busy = true;
    for (const b of el.querySelectorAll('button')) b.disabled = true;
    try {
      // An MCP server's question takes only its own answer: { request, mcp } (src/chat/feature.mjs).
      await api(`${o.A}/answer`, ev.type === 'mcp' ? { request: ev.request, mcp: more.mcp } : { request: ev.request, allow, ...(ev.card && ev.card.key ? { key: ev.card.key } : {}), ...more });
      o.after?.();
    } catch (e) {
      busy = false;
      if (e.status === 409) return; // answered meanwhile (another tab, or the turn ended): the next news closes it
      for (const b of el.querySelectorAll('button')) b.disabled = false;
      toast(failText(e), { from: e, kind: 'error' });
    }
  };

  /** A note field with its own send (the deny reason, the plan's "keep planning"). */
  const note = (label, ok, send) => {
    const field = h('textarea.field.chat-ask-note', { rows: 2, placeholder: label, 'aria-label': label });
    fill(extra, h('div.chat-ask-notebox', field, h('div.chat-ask-actions',
      h('button.btn.secondary.danger-text', { type: 'button', onclick: () => send(field.value.trim()) }, ok),
      h('button.btn.ghost', { type: 'button', onclick: () => fill(extra) }, 'Back'))));
    // On a phone the field opens under the message box: the whole note box is brought into sight (CHATS-7).
    field.focus({ preventScroll: true });
    extra.scrollIntoView?.({ block: 'center' });
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send(field.value.trim());
      }
    });
  };

  if (ev.type === 'mcp') {
    mcpBody(ev, { body, actions, extra, answer });
    el.keys = () => false; // typed in its own fields: no number answers it
  } else if (ev.type === 'question' && Array.isArray((ev.input || {}).questions)) {
    // Each question with its choices; the answers go back the way Claude Code expects them (several joined by ", ").
    const chosen = new Map();
    const others = new Map();
    const qs = ev.input.questions.slice(0, 10);
    // The exact card (src/askcard.mjs, ev.card): the one option the tool marked, per question in the tool's order.
    const exact = ev.card && ev.card.kind === 'question' && Array.isArray(ev.card.questions) ? ev.card.questions : [];
    const rows = qs.map((q, qi) => {
      const rec = exact[qi] && exact[qi].question === String(q.question).slice(0, 1000) ? exact[qi].recommended : null;
      const opts = Array.isArray(q.options) ? q.options.slice(0, 12) : [];
      const set = new Set();
      chosen.set(q.question, set);
      const btns = opts.map((op, n) => h(`button.chat-choice${rec === n ? '.ho-rec' : ''}`, { type: 'button', role: q.multiSelect ? 'checkbox' : 'radio', 'aria-checked': 'false', onclick: () => pick(q, op.label) },
        h('span.chat-choice-label', op.label), rec === n ? h('span.badge.soft', 'Marked by the tool') : null, op.description ? h('span.chat-choice-sub', op.description) : null, h('span.chat-choice-n', { 'aria-hidden': 'true' }, String(n + 1))));
      const other = h('input.field.chat-q-other', { type: 'text', placeholder: 'Or write your own answer', 'aria-label': `Your own answer to: ${q.question}` });
      other.addEventListener('input', () => others.set(q.question, other.value.trim()));
      const row = h('div.chat-q', h('p.chat-q-text', q.header ? h('span.badge', q.header) : null, ' ', q.question, q.multiSelect ? h('span.chat-hint', ' (choose any)') : null),
        h('div.chat-q-opts', { role: q.multiSelect ? 'group' : 'radiogroup', 'aria-label': q.question }, btns), other);
      row.q = q;
      row.btns = btns;
      return row;
    });
    const pick = (q, label) => {
      const set = chosen.get(q.question);
      if (!q.multiSelect) {
        const had = set.has(label);
        set.clear();
        if (!had) set.add(label);
      } else if (set.has(label)) set.delete(label);
      else set.add(label);
      const row = rows.find((r) => r.q === q);
      for (const b of row.btns) b.setAttribute('aria-checked', String(set.has(b.querySelector('.chat-choice-label').textContent)));
    };
    // Where the card came from, and what this coding tool does not tell (OpenCode marks no option as recommended).
    fill(body, rows, ev.card && ev.card.less ? h('p.ho-from', ev.card.less) : null, ev.card ? h('p.ho-from', 'As the coding tool asked it') : null);
    const send = () => {
      const answers = {};
      for (const q of qs) {
        const own = others.get(q.question);
        const picked = [...chosen.get(q.question)];
        const all = own ? [...picked, own] : picked;
        if (all.length) answers[q.question] = all.join(', ');
      }
      if (Object.keys(answers).length < qs.length) return toast(qs.length > 1 ? 'Answer every question first' : 'Choose an answer first', { kind: 'error' });
      answer(true, { answers });
    };
    fill(actions,
      h('button.btn.primary', { type: 'button', onclick: send }, icon('send', { size: 16 }), h('span', 'Send answers')),
      h('button.btn.secondary', { type: 'button', onclick: () => answer(false, { message: 'the user preferred to answer in a message' }) }, 'Answer in a message'));
    // The answer as it was sent (question → the labels joined by ", "): those options marked as chosen.
    el.pickedBy = (answers) => {
      for (const row of rows) {
        const a = answers[row.q.question];
        if (typeof a !== 'string') continue;
        for (const [i, b] of row.btns.entries()) {
          const label = String(row.q.options[i].label);
          b.setAttribute('aria-checked', String(a === label || a.startsWith(`${label}, `) || a.endsWith(`, ${label}`) || a.includes(`, ${label}, `)));
        }
      }
    };
    // Number keys pick a choice of the first question not answered yet (the only one, mostly).
    el.keys = (n) => {
      const row = rows.find((r) => !chosen.get(r.q.question).size) || rows[rows.length - 1];
      const op = (row.q.options || [])[n - 1];
      if (!op) return false;
      pick(row.q, op.label);
      return true;
    };
  } else if (ev.type === 'plan') {
    fill(body, ev.plan ? h('div.chat-plan', mdView(ev.plan)) : h('p.chat-hint', `${who} wrote no plan text. Its messages above say what it wants to do.`));
    const keep = () => note('What should change in the plan? (optional)', 'Keep planning', (msg) => answer(false, msg ? { message: msg } : {}));
    const [go, review] = planAnswers(o.modes);
    keys = [
      () => answer(true, { mode: go.mode }),
      () => answer(true, { mode: review.mode }),
      keep,
    ];
    fill(actions,
      h('button.btn.primary', { type: 'button', onclick: keys[0] }, keyed(1, h('span', go.label))),
      h('button.btn.secondary', { type: 'button', onclick: keys[1] }, keyed(2, h('span', review.label))),
      h('button.btn.secondary', { type: 'button', onclick: keys[2] }, keyed(3, h('span', 'No, keep planning'))));
  } else if (ev.card && ev.card.held) {
    // A held act (the wall): the same card a terminal shows — what the session wanted, why it is his, Allow once / No.
    // No "always" on it (the owner approves this one act), as on a terminal.
    fill(body, heldActCard(ev.card.held, { asked: true }));
    const deny = () => note(`Why not? ${who} reads this (optional)`, 'Do not allow', (msg) => answer(false, msg ? { message: msg } : {}));
    keys = [() => answer(true), deny];
    fill(actions,
      h('button.btn.primary', { type: 'button', onclick: () => answer(true) }, keyed(1, icon('check', { size: 16 }), h('span', 'Allow'))),
      h('button.btn.secondary.danger-text', { type: 'button', onclick: deny }, keyed(2, icon('x', { size: 16 }), h('span', 'Do not allow'))));
  } else {
    fill(body, inputView({ ...ev, name: ev.tool, toolKind: kindOf(ev.tool), asking: true }, o.cwd));
    const deny = () => note(`Why not? ${who} reads this (optional)`, 'Do not allow', (msg) => answer(false, msg ? { message: msg } : {}));
    keys = [() => answer(true), ev.canAlways ? () => answer(true, { always: true }) : null, ev.canProject ? () => answer(true, { always: 'project' }) : null, deny].filter(Boolean);
    // Do not allow first, Allow once in one press; the wider allows are in the menu of the arrow beside Allow.
    const wider = [
      ev.canAlways ? { value: 'session', label: ev.always === 'edits' ? 'Allow all edits in this session' : 'Allow in this session',
        sub: ev.always === 'edits' ? `${who} changes files without asking for the rest of this session` : `${who} does not ask again in this session for: ${ruleWords(ev.alwaysText) || 'this'}` + (onlyPart(ev) ? '. That is only part of this command' : '') } : null,
      ev.canProject ? { value: 'project', label: 'Always allow in this project',
        sub: `${who} does not ask again in this project for: ${ruleWords(ev.projectText || ev.alwaysText) || 'this'} (kept in the project's local settings)${grantItems(ev.alwaysText).includes('all edits') ? '; and changes files without asking for the rest of this session' : ''}` } : null,
    ].filter(Boolean);
    const arrow = wider.length ? h('button.btn.primary.chat-allow-more', { type: 'button', 'aria-label': 'More ways to allow', 'aria-haspopup': 'menu', onclick: async (e) => {
      const asked = openMenu({ from: e.currentTarget, label: 'More ways to allow', title: 'Allow', sections: [{ items: wider }] });
      // A phone's sheet cuts the line under a choice at two lines; these say what else is allowed, at their end
      // ("every edit of a file"), so they are read whole (CHATS-5).
      for (const sub of document.body.querySelectorAll('dialog.sheet .choice-sub')) Object.assign(sub.style, { webkitLineClamp: 'unset', display: 'block' });
      const pick = await asked;
      if (pick === 'session') answer(true, { always: true });
      else if (pick === 'project') answer(true, { always: 'project' });
    } }, icon('chevronDown', { size: 16 })) : null;
    fill(actions,
      h('button.btn.secondary.chat-deny', { type: 'button', onclick: deny }, h('span', 'Do not allow')),
      h('div.chat-split', h('button.btn.primary.chat-allow', { type: 'button', onclick: () => answer(true) }, h('span', 'Allow')), arrow));
  }
  if (!el.keys) el.keys = (n) => (keys[n - 1] ? (keys[n - 1](), true) : false);

  el.closed = (text, ok, answers = null) => {
    if (el.done) return;
    // Answered by Hoprig (Allow everything): the options it chose show as chosen, as a click shows them.
    if (answers && typeof answers === 'object' && el.pickedBy) el.pickedBy(answers);
    el.done = true;
    el.classList.add('chat-is-decided');
    fill(actions);
    fill(extra);
    // Answered: one line. A permission's diff or command is on the tool card above; a question keeps its choices
    // (what was picked shows) but no empty "own answer" box.
    if (ev.type !== 'question' && ev.type !== 'plan') fill(body);
    for (const i of el.querySelectorAll('.chat-ask-scope, .chat-ask-why')) i.remove(); // about the answer, given now
    for (const i of el.querySelectorAll('.chat-q-other')) if (!i.value.trim()) i.remove();
    for (const i of el.querySelectorAll('button, input, textarea')) i.disabled = true;
    fill(status, icon(ok ? 'check' : 'x', { size: 14 }), h('span', text));
  };
  return el;
}

/**
 * An MCP server's question (src/chat/mcpask.mjs): its words as plain text in a box that says whose they are, its form's
 * fields (or the one address it asks you to open), Send and Decline. Only your press answers it.
 */
function mcpBody(ev, { body, actions, answer }) {
  const values = new Map();
  const fields = (ev.fields || []).map((f) => {
    const id = `mcp-${ev.request}-${f.name}`.replace(/[^\w-]/g, '_');
    const label = h('label.chat-mcp-label', { for: id }, f.label, f.required ? h('span.chat-hint', ' (needed)') : null);
    let input;
    if (f.kind === 'text') {
      input = h('input.field', { id, type: f.format === 'email' ? 'email' : f.format === 'date' ? 'date' : 'text', maxlength: String(f.maxLength || 4000), value: f.default || '' });
      if (f.default) values.set(f.name, f.default);
      input.addEventListener('input', () => values.set(f.name, input.value));
    } else if (f.kind === 'number') {
      input = h('input.field', { id, type: 'number', step: f.integer ? '1' : 'any', ...(f.minimum !== null ? { min: String(f.minimum) } : {}), ...(f.maximum !== null ? { max: String(f.maximum) } : {}), value: f.default ?? '' });
      if (f.default !== null) values.set(f.name, f.default);
      input.addEventListener('input', () => values.set(f.name, input.value === '' ? undefined : Number(input.value)));
    } else if (f.kind === 'yesno' || f.kind === 'choice' || f.kind === 'choices') {
      const opts = f.kind === 'yesno' ? [{ value: true, label: 'Yes' }, { value: false, label: 'No' }] : f.options;
      const many = f.kind === 'choices';
      const set = new Set(many ? f.default || [] : f.default !== null && f.default !== undefined ? [f.default] : []);
      const btns = opts.map((op) => h('button.chat-choice', { type: 'button', role: many ? 'checkbox' : 'radio', 'aria-checked': String(set.has(op.value)), onclick: () => {
        if (many) set.has(op.value) ? set.delete(op.value) : set.add(op.value);
        else {
          const had = set.has(op.value);
          set.clear();
          if (!had) set.add(op.value);
        }
        for (const [i, b] of btns.entries()) b.setAttribute('aria-checked', String(set.has(opts[i].value)));
        values.set(f.name, many ? [...set] : set.size ? [...set][0] : undefined);
      } }, h('span.chat-choice-label', op.label)));
      if (set.size) values.set(f.name, many ? [...set] : [...set][0]);
      input = h('div.chat-q-opts', { id, role: many ? 'group' : 'radiogroup', 'aria-label': f.label }, btns);
    } else {
      input = h('p.chat-hint', 'This field cannot be filled in here. Decline the question, or answer it where the server offers another way.');
    }
    return h('div.chat-mcp-field', label, f.hint ? h('p.chat-hint', f.hint) : null, input);
  });
  fill(body,
    h('p.ho-from', `From the MCP server ${ev.server}, in its own words:`),
    ev.message ? h('div.chat-mcp-said', ev.message) : null,
    ev.mode === 'url' ? (ev.url
      ? h('p.chat-mcp-url', h('a', { href: ev.url, target: '_blank', rel: 'noopener noreferrer' }, ev.url))
      : h('p.chat-hint', 'The server gave no web address that can be opened. Decline the question.')) : null,
    fields);
  const send = () => answer(true, { mcp: ev.mode === 'url' ? { action: 'accept' } : { action: 'accept', content: Object.fromEntries([...values].filter(([, x]) => x !== undefined && x !== '')) } });
  fill(actions,
    h('button.btn.primary', { type: 'button', disabled: ev.mode === 'url' && !ev.url, onclick: send }, icon('send', { size: 16 }), h('span', ev.mode === 'url' ? 'Done, I opened it' : 'Send')),
    h('button.btn.secondary', { type: 'button', onclick: () => answer(false, { mcp: { action: 'decline' } }) }, 'Decline'));
}

const KINDS = { Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit', Bash: 'shell', Read: 'read', Grep: 'search', Glob: 'search', WebFetch: 'web', WebSearch: 'web' };
const kindOf = (tool) => KINDS[tool] || 'other';

/** The words of an ask-closed outcome: [text, ok]. */
export const OUTCOME = {
  allowed: ['You allowed this', true],
  'allowed-always': ['You allowed this for the rest of the session', true],
  'allowed-project': ['You allowed this in this project from now on', true],
  denied: ['You said no', false],
  cancelled: ['No longer waiting', false],
  hoprig: ['Allowed by Hoprig in bypass mode', true], // the hook allowed it after the card showed (src/chat/asks.mjs)
  'allowed-all': ['Allowed without asking (Allow everything)', true], // released when the chat was put in Allow everything
  handsoff: ['Answered by Hoprig (Hands-off)', true], // src/chat/handsoff.mjs: the line under it says what and why
  'answered-all': ['Answered by Hoprig (Allow everything)', true], // src/chat/allanswer.mjs: what it chose follows
  'mcp-accepted': ['You answered the MCP server', true],
  'mcp-declined': ['You declined the MCP server\'s question', false],
};
