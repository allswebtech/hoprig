// Desk's page of the rules (the owner's), loaded when it is opened (desk.js route).
import { api, closeSheet, fill, h, icon, S, sheet, toast, val, WORDS } from '../desk.js';

// ---------- Rules (the owner's) ----------
const ruleSummary = (r) => [WORDS.whenKinds[r.when.kind] + (r.when.kind === 'words' && r.when.words.length ? `: ${r.when.words.join(', ')}` : ''), WORDS.toWhom[r.toWhom]].join(' · ');
export async function paintRules() {
  const pane = S.panes.pagePane;
  delete S.panes.listPane.dataset.built;
  const { rules, proposals } = await api('rules');
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', WORDS.rules),
      h('div.top-right', h('button.btn.primary.small', { type: 'button', onclick: () => ruleSheet(null) }, WORDS.addRule))),
    h('div.page-body',
      proposals.map((k) => h('div.card-tia.proposal', h('div.card-head', icon('sparkle', 16), h('span', k.body || '')),
        h('div.card-acts', h('button.btn.small.primary', { type: 'button', onclick: async () => (await api('proposal-accept', { params: { card: k.id }, body: {} }), paintRules()) }, WORDS.accept),
          h('button.btn.small.ghost', { type: 'button', onclick: async () => (await api('proposal-dismiss', { params: { card: k.id }, body: {} }), paintRules()) }, WORDS.dismiss)))),
      rules.length ? h('div.rows.card-rows', rules.map(ruleRow)) : h('p.empty', WORDS.noRules)));
}
function ruleRow(r) {
  const approved = r.state === 'approved';
  return h('div.rule-row',
    h('button.rule-main', { type: 'button', onclick: () => ruleSheet(r) }, h('span.row-name', r.name || WORDS.rules), h('span.row-line', ruleSummary(r)),
      approved ? null : h('span.tag.warn-tag', WORDS.ruleDraft)),
    approved ? h('label.switch', { title: r.on ? WORDS.ruleOn : WORDS.ruleOff },
      h('input', { type: 'checkbox', role: 'switch', checked: r.on, 'aria-label': `${r.name}: ${r.on ? WORDS.ruleOn : WORDS.ruleOff}`, onchange: async (e) => {
        await api('rule-switch', { params: { rule: r.id }, body: { on: !!e.target.checked } });
        await paintRules();
      } }), h('span.knob')) : null);
}
async function ruleSheet(r) {
  if (!S.people) S.people = (await api('people').catch(() => ({ people: [] }))).people;
  const v = r || { name: '', when: { kind: 'words', words: [] }, toWhom: 'new', numbers: S.numbers.map((n) => n.id), text: '', assign: null, stage: null };
  const name = h('input.field', { type: 'text', maxLength: 200, value: v.name, 'aria-label': 'Name' });
  const kind = h('select.field', { 'aria-label': 'When', onchange: () => (words.hidden = val(kind) !== 'words') }, Object.entries(WORDS.whenKinds).map(([k, w]) => h('option', { value: k, selected: v.when.kind === k }, w)));
  const words = h('input.field', { type: 'text', value: v.when.words.join(', '), placeholder: 'price, rate, kitne ka', 'aria-label': 'Words', hidden: v.when.kind !== 'words' });
  const toWhom = h('select.field', { 'aria-label': 'To whom' }, Object.entries(WORDS.toWhom).map(([k, w]) => h('option', { value: k, selected: v.toWhom === k }, w)));
  const nums = S.numbers.map((n) => h('input', { type: 'checkbox', value: n.id, checked: v.numbers.includes(n.id) }));
  const text = h('textarea.field', { rows: 4, maxLength: 4000, value: v.text || '', 'aria-label': 'Then send' });
  const assign = h('select.field', { 'aria-label': WORDS.assign }, h('option', { value: '' }, WORDS.nobody), (S.people || []).filter((p) => p.inDesk).map((p) => h('option', { value: p.id, selected: v.assign === p.id }, p.name)));
  const stage = h('select.field', { 'aria-label': 'Stage' }, h('option', { value: '' }, '—'), Object.entries(WORDS.stages).map(([k, w]) => h('option', { value: k, selected: v.stage === k }, w)));
  const body = () => ({
    name: val(name).trim(), when: { kind: val(kind), words: val(kind) === 'words' ? val(words).split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50) : [] },
    toWhom: val(toWhom), numbers: nums.filter((x) => x.checked).map((x) => x.value), text: val(text) || null, ...(val(assign) ? { assign: val(assign) } : {}), ...(val(stage) ? { stage: val(stage) } : {}),
  });
  const row = (label, ...kids) => h('label.field-row', h('span.field-label', label), ...kids);
  sheet(r ? r.name || WORDS.rules : WORDS.addRule,
    h('form.stack', { onsubmit: async () => {
      if (!val(name).trim()) return toast('Give the rule a name.');
      await api(r ? 'rule-edit' : 'rule-add', { ...(r ? { params: { rule: r.id } } : {}), body: body() });
      closeSheet();
      await paintRules();
    } },
    row('Name', name), row('When', kind, words), row('To whom', toWhom),
    S.numbers.length > 1 ? h('fieldset.field-row', h('legend.field-label', WORDS.numbers), S.numbers.map((n, i) => h('label.check', nums[i], h('span', n.label)))) : null,
    row('Then send this exact text', text), row(WORDS.assign, assign), row('Stage', stage),
    r && r.when.kind === 'pick' ? h('div.field-row', h('span.field-label', 'Tia picks'), h('select.field', { 'aria-label': 'Tia picks', disabled: r.picksUnchanged < 10 && r.mode !== 'auto', onchange: async (e) => {
      await api('rule-mode', { params: { rule: r.id }, body: { mode: e.target.value } });
    } }, Object.entries(WORDS.pickMode).map(([k, w]) => h('option', { value: k, selected: r.mode === k }, w))), r.picksUnchanged < 10 ? h('p.muted', WORDS.pickModeLater) : null) : null,
    h('div.sheet-acts',
      h('button.btn', { type: 'submit' }, WORDS.save),
      r && r.state === 'draft' ? h('button.btn.primary', { type: 'button', onclick: async () => {
        await api('rule-approve', { params: { rule: r.id }, body: { version: r.version, hash: r.textHash || '' } });
        closeSheet();
        await paintRules();
      } }, WORDS.approve) : null,
      r ? h('button.btn.ghost.danger-text', { type: 'button', onclick: async () => (await api('rule-delete', { params: { rule: r.id }, body: {} }), closeSheet(), paintRules()) }, 'Delete') : null)));
}
