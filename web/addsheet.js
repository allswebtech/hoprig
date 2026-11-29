// The ready providers of Add provider: a heading with one chip each (Kimi, GLM, DeepSeek, MiniMax, OpenAI), and the
// small sheet a chip opens: one line, the choice of billing where the company has two, the key, Add. Three presses from
// the page: Add provider, the chip, Add. The rows are data from the server (data.presets, src/providers/presets.json);
// nothing of a company is written here. The key is sent once, checked with one tiny request and kept only in the
// provider file on the computer (src/server/accounts.mjs, the route /probe with `preset`).
//
// The seam for the OpenAI chip: it has no key of its own here. `ctx.openai(preset)` takes over when it is pressed (its
// set-up goes through the gateway of this computer); until a lane fills that in, the page passes the gateway steps.
import { icon } from './icons.js';
import { api, at, fill, h, machine, toast } from './lib.js';
import { errorBox, radioCards } from './shell.js';

const A = (p) => at(machine.current, `/api/accounts${p}`);
const busy = (text) => h('div.empty.compact', h('div.spinner', { 'aria-hidden': 'true' }), h('p', text));
const hostOf = (preset) => new URL(preset.keyPage).hostname.replace(/^www\./, '');

/** The ready rows this computer can add from this page: OpenAI only where a gateway is there to carry it. */
export const readyRows = (data) => (Array.isArray(data.presets) ? data.presets : []).filter((p) => !p.via || (data.gateways || []).length > 0);

/** The words of the one line under the title of a row's sheet, as nodes. */
export function presetLine(preset) {
  if (preset.via) return h('p.sheet-text', preset.line);
  return h('p.sheet-text', `${preset.line} Get the key at `, h('a', { href: preset.keyPage, target: '_blank', rel: 'noopener noreferrer' }, hostOf(preset)), '.');
}

/** The toast after Add, in the words of the design: what it does now, and its one button. */
export function addedToast(preset, r) {
  const name = r.label || preset.label;
  if (r.autoOn) {
    return { text: `${name} works. It takes over when Claude is at its limit.`, action: { label: 'Undo', run: () => api(A(`/${encodeURIComponent(r.name)}/auto`), { on: false }).catch((e) => toast(e, { kind: 'error' })) } };
  }
  return {
    text: `${name} works. Auto mode uses it once you allow pay-per-use providers.`,
    action: { label: 'Allow', run: () => api(A(`/${encodeURIComponent(r.name)}/auto`), { on: true }).then(() => toast(`${name} is used in Auto mode`)).catch((e) => toast(e, { kind: 'error' })) },
  };
}

/** The heading and the chips; `pick(preset)` is called by a press. Nothing when the server knows no rows. */
export function presetChips(data, pick) {
  const rows = readyRows(data);
  if (!rows.length) return null;
  return h('div.add-ready',
    h('h3.add-ready-head', 'Other AI companies'),
    h('div.add-chips', rows.map((p) => h('button.chip.add-chip', { type: 'button', onclick: () => pick(p) }, p.label))));
}

/**
 * The sheet of one chip, drawn into `ctx.panel`: { panel, back, finish(), close, openai(preset) }. `finish()` closes the
 * sheet and refreshes the page; the toast is made here.
 */
export function presetSheet(preset, ctx) {
  if (preset.via) return ctx.openai(preset);
  const key = h('input.field.mono', { type: 'password', placeholder: 'Paste the key', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'done' });
  const out = h('div');
  const add = h('button.btn.primary', { type: 'button', disabled: true }, 'Add');
  let billing = preset.billing === 'plan' || preset.billing === 'metered' ? preset.billing : '';
  const ready = () => {
    add.disabled = !key.value.trim() || !billing;
  };
  key.addEventListener('input', ready);
  const asks = preset.billing === 'choose';

  const save = async (probe, model) => {
    const r = await api(A('/save'), { probe: probe.probe, preset: preset.id, ...(asks ? { billing } : {}), model, smallModel: (probe.pick && probe.pick.smallModel) || '' });
    // Which APIs it answers decides which coding tools may use it: asked once now (Test on its page does it again).
    await api(A(`/${encodeURIComponent(r.name)}/test`), {}).catch(() => {});
    const t = addedToast(preset, r);
    ctx.finish();
    toast(t.text, { action: t.action, ms: 8000 });
  };
  add.addEventListener('click', async () => {
    add.disabled = true;
    fill(out, busy(`Asking ${preset.label}…`));
    try {
      const probe = await api(A('/probe'), { preset: preset.id, key: key.value });
      key.value = ''; // sent once; it stays on the computer from here
      const model = (probe.pick && probe.pick.model) || '';
      if (!model) throw new Error(`${preset.label} lists no model Hoprig knows. Add it with "Key or address" and type the model name.`);
      const t = await api(A('/test'), { probe: probe.probe, model });
      if (t.ok) return void (await save(probe, model));
      fill(out, errorBox(t.error), h('div.savebar', h('button.btn.secondary', { type: 'button', onclick: () => save(probe, model).catch((e) => fill(out, errorBox(e))) }, 'Save anyway')));
    } catch (e) {
      fill(out, errorBox(e));
      ready();
    }
  });

  fill(ctx.panel, ctx.back(),
    h('div.add-ready-title', icon('key', { size: 18 }), h('strong', preset.label)),
    presetLine(preset),
    asks ? radioCards(`billing-${preset.id}`, [{ value: 'plan', title: 'Coding plan' }, { value: 'metered', title: 'Billed per use' }], null, (v) => { billing = v; ready(); }) : null,
    h('label.fieldrow', h('span.field-label', 'Key'), key),
    out,
    h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => ctx.close() }, 'Cancel'), add));
  key.focus();
}
