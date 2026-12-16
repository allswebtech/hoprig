// "Lead model": one switch with one line of help, wherever a Claude Code session is set up (Settings → New sessions
// defaults, the new-session sheet, Plan with AI, Settings → Tia). On, it shows more lines from the server
// (GET /api/models/lead): which models it uses on the chosen provider, or why it cannot lead there. Under it, while Lead
// is on, "Use other providers": on, the lead may hand a part to a provider ticked in the list right under it
// (GET /api/models/others: its coding tools, billed by use or not, its limit as last known).
import { api, fill, h, limitModels, link, modelLimitWords } from './lib.js';
import { MODE } from './chat/words.js';
import { helpParts } from './helpline.js';
import { modelPicker } from './modelpicker.js';

// " · at its limit", or " · Fable at its limit" for a limit of one model (the provider still works on the others).
const limitWord = (p) => (!p.limited ? '' : limitModels(p.limited) ? ` · ${modelLimitWords(limitModels(p.limited))}` : ' · at its limit');

export const LEAD_LABEL = 'Lead model';
export const OTHERS_LABEL = 'Use other providers';
export const OTHERS_HELP = 'The lead may also hand a part to a provider you tick below.';
export const OTHERS_NONE = 'Tick at least one provider: with none ticked, this stays off.';
// "Helpers run on" (src/models/helpers.mjs): Lead's helpers on an API key or gateway provider other than the lead's.
export const HELPERS_LABEL = 'Helpers run on';
export const HELPERS_OWN = 'This session\'s provider';
export const HELPERS_OWN_SETTINGS = 'The session\'s own provider';
// Shown under the line of helpers on another provider: where they may go at its limit, and where never (the lead's rule).
export const HELPERS_FALL = 'Helpers never fall to a Claude plan, this session\'s own sign-in neither: a Claude plan\'s limit is spent only by your choice, so with no API key or gateway left to fall to, the helper gets its provider\'s own answer and the lead goes on.';
const KIND_OF_LINE = { 'Running and recording': 'runner', 'Writing and reviewing code': 'coder', 'Hard thinking': 'thinker' };
// What Lead costs, as measured on a small task of three parts: 3.3 times the tokens of the same task without it, and
// 5.7 times with one part handed to another provider. The cost stands in the one line under the switch (never folded
// away); how it works is under "More".
export const LEAD_COST = 'on a small task it costs 3 to 6 times more, so leave it off unless the work is big.';
export const LEAD_HELP = `Hands smaller parts to other models; ${LEAD_COST}`;
export const LEAD_MORE = 'The model you chose plans the work and hands easy parts to a faster model, code to a strong one. It pays on work with parts that can be done apart.';
// Settings → New sessions says it plainly first, for a person who does not know the words; the cost goes in its More
// (REDESIGN G3). The chat's sheet keeps LEAD_HELP, with the cost in sight where a session's own switch is turned on.
export const LEAD_PLAIN = 'One model plans the work and hands parts of it to other models.';
export const LEAD_PLAIN_MORE = `${LEAD_COST.charAt(0).toUpperCase()}${LEAD_COST.slice(1)} ${LEAD_MORE}`;
// A terminal session of Claude Code: Hoprig sees a part's model and tokens in Claude Code's records, but not what it
// cost (only the App reads Claude Code's cost), and a part on another provider is an App session of the lead's App
// session. So it shows Lead off there, with this line, rather than half of it.
export const LEAD_TERMINAL = 'Only an App session can do this: in a terminal, Hoprig cannot see what each part costs or count it in your daily limit.';
/**
 * The mode a part runs in, in words: the session's own mode, never bypass unless it is allowed on that computer
 * (`modes`: the modes it offers now; null: not known here). → one line.
 */
export function partModeLine(mode, modes = null) {
  // A part never runs in Allow everything: its mode is Bypass permissions at most.
  const own = mode === 'allowEverything' ? 'bypassPermissions' : mode;
  const m = own === 'bypassPermissions' && Array.isArray(modes) && !modes.includes(own) ? 'manual' : own;
  if (!m || !MODE[m]) return 'Parts run in this session\'s mode, and never in bypass permissions unless you allow it in Settings.';
  return `Parts run in this session's mode: now ${MODE[m].chip.toLowerCase()}.`;
}
// The switch that allows bypass permissions (home.js BYPASS_SWITCH; not imported, home.js loads the whole Home page).
const BYPASS_AT = '#/settings/new-sessions?show=bypass';
/** partModeLine for the page: "allow it in Settings" opens that switch. → a string or nodes. */
export function partModeHint(mode, modes = null) {
  const line = partModeLine(mode, modes);
  const tail = 'unless you allow it in Settings.';
  return line.endsWith(tail) ? [line.slice(0, -tail.length), 'unless you ', h('a', { href: link(BYPASS_AT) }, 'allow it in Settings'), '.'] : line;
}
const TOOL_WORD = { claude: 'Claude Code', opencode: 'OpenCode', codex: 'Codex' };

/**
 * The product's switch (as shell.js toggle draws it: role=switch), saved by the caller's Save, not at once. Enter turns
 * it as Space does: a switch is pressed, not only ticked.
 */
function switchRow(label, hint, o) {
  const input = h('input.switch', { type: 'checkbox', role: 'switch', checked: !!o.checked, disabled: !!o.disabled, 'data-key': o.key, onchange: (e) => o.onchange(e.target.checked),
    onkeydown: (e) => {
      if (e.key !== 'Enter' || input.disabled) return;
      e.preventDefault();
      input.checked = !input.checked;
      o.onchange(input.checked);
    } });
  return { input, el: h('label.switchrow', h('span.switchrow-text', h('span.switchrow-label', label), ...helpParts(hint, { input, label })), input) };
}

/**
 * o: { value (true/false), onchange(on), provider (null: none chosen yet), tool ('claude'), at (path → path), key,
 * others (the ticked names; null: not offered here), onothers(list), only (the names that may be ticked; null: every
 * other provider), billed(p) (whether a provider is billed by use here; default: its `paid`), noProvider (the line
 * without a provider), partMode (the mode the session runs in; null: its own, not known here), modes (the modes offered
 * now), help ({ line, more }: the words under the switch; default LEAD_HELP and LEAD_MORE) } → a node.
 */
export function leadSwitch(o) {
  const tool = o.tool || 'claude';
  const at = o.at || ((p) => p);
  const key = o.key || 'lead';
  const billed = o.billed || ((p) => p.paid === true);
  const line = h('span.hint.lead-line', { role: 'status', style: { whiteSpace: 'pre-line' } }); // one short line per tier
  const othersSlot = h('div.lead-others');
  const helpersSlot = h('div.lead-helpers');
  const lead = switchRow(LEAD_LABEL, o.help || { line: LEAD_HELP, more: LEAD_MORE }, { checked: o.value && !o.off, disabled: tool !== 'claude' || !!o.off, key, onchange: (on) => {
    o.onchange(on);
    say();
    drawOthers(on);
  } });
  function say() {
    line.textContent = '';
    if (tool !== 'claude') return void (line.textContent = 'Only Claude Code can do this.');
    if (o.off) return void (line.textContent = o.off); // shown off here, with the one line why (`off`)
    if (!lead.input.checked) return;
    if (!o.provider) return void (line.textContent = o.noProvider || 'Which models it uses depends on the provider.');
    api(at(`/api/models/lead?provider=${encodeURIComponent(o.provider)}&tool=${encodeURIComponent(tool)}`))
      .then((r) => (line.textContent = r.line), () => (line.textContent = ''));
  }
  // The ticks that can stand: never the session's own provider (it is not another one), only names that may be ticked.
  // A tick that cannot stand is dropped here and the caller is told, so what is sent is what is shown.
  const given = Array.isArray(o.others) ? o.others : [];
  const kept = { ticks: given.filter((n) => n !== o.provider && (!o.only || o.only.includes(n))) };
  if (o.onothers && kept.ticks.length !== given.length) o.onothers(kept.ticks);
  kept.use = kept.ticks.length > 0;
  const keptHelpers = { helpers: o.helpers && o.helpers.provider !== o.provider ? o.helpers : null };
  function drawOthers(on) {
    // "Helpers run on" stands above "Use other providers", while Lead is on, for Claude Code only.
    if (o.onhelpers && on && tool === 'claude' && !o.off) fill(helpersSlot, ...helpersPart({ ...o, at, key }, keptHelpers));
    else fill(helpersSlot);
    if (!o.onothers || !on || tool !== 'claude' || o.off) return void fill(othersSlot);
    fill(othersSlot, ...othersPart({ ...o, at, key, billed }, kept));
  }
  say();
  drawOthers(!!o.value);
  return h('div.fieldrow.lead-switch', lead.el, line, helpersSlot, othersSlot);
}

/**
 * "Helpers run on" alone: a choice of this chat's provider or one API key or gateway provider, the line of which model
 * each kind runs on there (GET /api/models/lead with helpers=), and Change beside a kind's line (the model picker on the
 * helpers' provider's list). A provider that cannot take them is listed with why. o: { provider (null: Settings), at,
 * key, forNew (Settings → New sessions), onhelpers(x) }; `kept`: { helpers: { provider, models? } | null }, kept by the caller across draws. → nodes.
 */
export function helpersPart(o, kept) {
  const at = o.at || ((p) => p);
  const key = o.key || 'lead';
  // Settings → New sessions (`forNew`, or no provider known) says it of the session to come, a chat of itself.
  const own = o.forNew || !o.provider ? HELPERS_OWN_SETTINGS : HELPERS_OWN;
  const sel = h('select.field', { 'data-key': `${key}-helpers`, 'aria-label': HELPERS_LABEL, disabled: true, onchange: (e) => {
    kept.helpers = e.target.value ? { provider: e.target.value } : null;
    o.onhelpers(kept.helpers);
    say();
  } }, h('option', { value: '' }, own));
  const why = h('div.lead-helpers-why');
  const lines = h('div.lead-helpers-line', { role: 'status' });
  const fall = h('span.hint.lead-helpers-fall');
  const models = () => Object.entries((kept.helpers && kept.helpers.models) || {}).map(([k, m]) => `${k}=${m}`).join(',');
  function say() {
    fill(lines);
    fall.textContent = kept.helpers && kept.helpers.provider !== o.provider ? HELPERS_FALL : '';
    if (!kept.helpers || !o.provider) return;
    const hp = kept.helpers.provider;
    const q = `provider=${encodeURIComponent(o.provider)}&tool=claude&helpers=${encodeURIComponent(hp)}${models() ? `&models=${encodeURIComponent(models())}` : ''}`;
    api(at(`/api/models/lead?${q}`)).then((r) => fill(lines, String(r.line || '').split('\n').map((t) => {
      const kind = KIND_OF_LINE[t.slice(0, t.indexOf(':'))];
      if (!kind || !r.can) return h('span.hint', t);
      const slot = h('div');
      const change = h('button.btn.ghost.small', { type: 'button', 'data-key': `${key}-helpers-${kind}`, onclick: () => fill(slot, modelPicker({ provider: hp, tool: 'claude', at, key: `${key}-helpers-model-${kind}`, label: t.slice(0, t.indexOf(':')), emptyLabel: 'Hoprig\'s choice',
        value: (kept.helpers.models || {})[kind] || '',
        onchange: (v) => {
          const next = { ...(kept.helpers.models || {}) };
          if (v) next[kind] = v;
          else delete next[kind];
          kept.helpers = { provider: hp, ...(Object.keys(next).length ? { models: next } : {}) };
          o.onhelpers(kept.helpers);
          say();
        } })) }, 'Change');
      return h('div', h('span.hint', t, ' '), change, slot);
    })), () => fill(lines));
  }
  const q = o.provider ? `?provider=${encodeURIComponent(o.provider)}` : '';
  api(at(`/api/models/others${q}`)).then((r) => {
    const list = Array.isArray(r.helpers) ? r.helpers : [];
    const can = list.filter((p) => p.can);
    // A choice that can no longer stand (removed, a sign-in now): dropped, and the caller told, so what is sent is what is shown.
    // The chat's own provider with models chosen for it stands (it is not in the list: it is the first option).
    const ownChoice = !!kept.helpers && !!o.provider && kept.helpers.provider === o.provider;
    if (kept.helpers && !ownChoice && !can.some((p) => p.name === kept.helpers.provider)) {
      kept.helpers = null;
      o.onhelpers(null);
    }
    fill(sel, h('option', { value: '' }, own), can.map((p) => h('option', { value: p.name, selected: !!kept.helpers && kept.helpers.provider === p.name }, `${p.label}${p.paid ? ' · billed by use' : ''}${limitWord(p)}`)));
    sel.value = kept.helpers && !ownChoice ? kept.helpers.provider : '';
    sel.disabled = !can.length;
    fill(why, r.helpersNone ? h('span.hint', r.helpersNone) : null, list.filter((p) => !p.can).map((p) => h('span.hint', `${p.label} · ${p.why}`)));
    say();
  }).catch(() => fill(why, h('span.hint', 'Your providers could not be listed.')));
  return [h('div.fieldrow', h('span.field-label', HELPERS_LABEL), sel), lines, fall, why];
}

/**
 * "Use other providers" alone: its switch, the mode parts run in, and the ticks right under it (the part leadSwitch
 * shows while Lead is on; the chat's sheet This session shows it under its own Lead model row). o: as leadSwitch's
 * (provider, at, key, only, billed, partMode, modes, onothers(list, byHand)); `kept`: { ticks, use }, kept by the
 * caller across draws. → nodes.
 */
export function othersPart(o, kept) {
  const at = o.at || ((p) => p);
  const key = o.key || 'lead';
  const billed = o.billed || ((p) => p.paid === true);
  const list = h('div.checks.lead-ticks', h('span.hint', 'Asking for your providers…'));
  const none = h('span.hint.lead-none', { role: 'status' });
  const sayNone = () => (none.textContent = kept.use && !kept.ticks.length ? OTHERS_NONE : '');
  // The mode parts run in changes with the session's mode: a line of its own under the switch, never folded away.
  const mode = h('span.hint.lead-mode', partModeHint(o.partMode || null, o.modes || null));
  const sw = switchRow(OTHERS_LABEL, OTHERS_HELP, { checked: kept.use, key: `${key}-others`, onchange: (v) => {
    kept.use = v;
    o.onothers(kept.use ? kept.ticks : [], true);
    list.classList.toggle('hidden', !kept.use);
    sayNone();
  } });
  // The ticks are all this switch does: shown right under it while it is on, never folded away.
  list.classList.toggle('hidden', !kept.use);
  sayNone();
  const q = o.provider ? `?provider=${encodeURIComponent(o.provider)}` : '';
  api(at(`/api/models/others${q}`)).then((r) => {
    // A tick on a name that is no longer another provider for Claude Code (removed under Providers, or a tick from
    // another computer) has no box to untick: dropped, and the caller told, so what is sent is what is shown.
    const names = r.providers.map((p) => p.name);
    if (kept.ticks.some((n) => !names.includes(n))) {
      kept.ticks = kept.ticks.filter((n) => names.includes(n));
      o.onothers(kept.use ? kept.ticks : []);
      sayNone();
    }
    const shown = r.providers.filter((p) => !o.only || o.only.includes(p.name));
    if (!shown.length) return void fill(list, h('span.hint', o.only ? 'None of the providers she may use is another one for Claude Code.' : 'You have no other provider for Claude Code.'));
    fill(list, shown.map((p) => h('label.check',
      h('input', { type: 'checkbox', checked: kept.ticks.includes(p.name), 'data-key': `tick-${p.name}`, onchange: (e) => {
        kept.ticks = e.target.checked ? [...new Set([...kept.ticks, p.name])] : kept.ticks.filter((n) => n !== p.name);
        o.onothers(kept.ticks, true);
        sayNone();
      } }),
      h('span', p.label, h('span.hint', ` · ${p.tools.map((t) => TOOL_WORD[t] || t).join(', ')}${billed(p) ? ' · billed by use' : ''}${limitWord(p)}`)))));
  }).catch(() => fill(list, h('span.hint', 'Your providers could not be listed.'))); // an answer without a list too
  return [sw.el, mode, list, none];
}
