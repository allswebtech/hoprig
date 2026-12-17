// New session's options (newsession-popup.js), behind the one line under the projects: only what is needed at the start and cannot be changed after it,
// or whose change after it costs a second session. Everything else (provider, what it may do without asking, how hard
// it thinks, the model, Lead) is changed in the chat itself and in Settings → New sessions; a start leaves it out, so
// the server takes the folder's last chat, else Settings.
import { icon } from './icons.js';
import { TOOL_NAMES, h } from './lib.js';

/**
 * The one line under the projects that says what a tap on a project uses (R-10): "Claude Code · Claude Max ·
 * Workstation · App": the coding tool, the provider a start gets, the computer, App or Terminal; then each one-time
 * choice that is on. `uses`: { tool, provider, computer } (names; a part not known yet is left out).
 */
export function startLine(st, { tool = null, provider = null, computer = null } = {}) {
  const extra = Array.isArray(st.also) ? st.also.length : 0;
  return [tool, provider, computer, st.openAs === 'terminal' ? 'Terminal' : 'App',
    st.earlier === true ? 'An earlier conversation' : null,
    st.worktree === true && st.openAs !== 'terminal' && (st.tool || 'claude') === 'claude' ? 'On a branch of its own' : null,
    extra ? `Reads ${extra} other project${extra === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ');
}

const toggle = (key, label, line, checked, onchange) => h('div.ns-opt',
  h('label.toggle-line',
    h('input', { type: 'checkbox', checked, 'data-startctl': '', 'data-key': key, onchange: (e) => onchange(e.target.checked) }),
    h('span', label)),
  line ? h('p.hint', line) : null);

/**
 * o: { st (the popup's choices; changed here), tools ([{ id, name }]: the coding tools ready for the way chosen),
 * toolName(id), onchange(what) ('way' | 'tool' | 'choice': a one-time choice, for the line), also (the "Read other projects too" fold, or null) } → nodes. At most five: Open in a terminal, Coding
 * tool (only with two or more ready), An earlier conversation, On a branch of its own (the App with Claude Code), Read
 * other projects too (only where the workspace map offers something).
 */
export function optionsFor({ st, tools, toolName, onchange, also = null }) {
  // Shared words (share.js) wait in the App's box: a terminal has none, so it is not offered then.
  const out = st.text ? [] : [toggle('terminal', 'Open in a terminal', `${toolName(st.tool || 'claude')}'s own screen instead of the App chat`, st.openAs === 'terminal', (on) => {
    st.openAs = on ? 'terminal' : 'app';
    onchange('way');
  })];
  if (tools.length > 1) {
    out.push(h('div.ns-opt.ns-opt-tool',
      h('span.field-label', 'Coding tool'),
      h('div.ns-seg', { role: 'radiogroup', 'aria-label': 'Coding tool' }, tools.map((t) =>
        h('button.ns-seg-btn', { type: 'button', role: 'radio', 'aria-checked': String(t.id === st.tool), 'data-choice': t.id, 'data-startctl': '', onclick: () => {
          if (t.id === st.tool) return;
          st.tool = t.id;
          st.picked = t.id;
          onchange('tool');
        } }, t.name)))));
  }
  out.push(toggle('earlier', 'An earlier conversation', 'Pick one of the conversations of the project you tap, to go on with it.', st.earlier === true, (on) => {
    st.earlier = on;
    onchange('choice');
  }));
  if (st.openAs === 'app' && (st.tool || 'claude') === 'claude') {
    out.push(toggle('worktree', 'On a branch of its own', 'Changes stay apart until you merge them. Git projects only.', st.worktree === true, (on) => {
      st.worktree = on;
      onchange('choice');
    }));
  }
  if (also) out.push(also);
  return out;
}

/** The line as the button that opens the options under it (the line replaced the More options link). */
export function moreButton({ open, line, onclick }) {
  return h('button.ns-more', { type: 'button', 'aria-expanded': String(open), 'data-key': 'more', title: 'Change how it starts', 'aria-label': `${line}. Change how it starts`, onclick },
    h('span.ns-more-text', line),
    icon('chevronDown', { size: 16 }));
}
