// The ready providers of Add provider: a heading with one chip each (Kimi, GLM, DeepSeek, MiniMax, OpenAI), and the
// small sheet a chip opens: one line, the choice of billing where the company has two, the key, Add. Three presses from
// the page: Add provider, the chip, Add. The rows are data from the server (data.presets, src/providers/presets.json);
// nothing of a company is written here. The key is sent once, checked with one tiny request and kept only in the
// provider file on the computer (src/server/accounts.mjs, the route /probe with `preset`).
//
// The OpenAI chip: Claude Code speaks Claude's API, an OpenAI key another, so its key goes through the gateway Hoprig sets
// up itself. Add runs the one-press set-up of that gateway first (it keeps what is set up already), then gives
// the key to the gateway as an account, with the combo "hoprig" and a provider billed per use (POST /api/gatewayhost/<id>/
// preset, addGatewayKey of src/gateway/); the toast's Undo takes all of it away again. Without such a gateway on
// this computer, `ctx.openai(preset)` takes over (the gateway steps of Add provider).
import { icon } from './icons.js';
import { api, at, fill, h, machine, press, toast } from './lib.js';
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

/** The gateway this computer's Hoprig sets up itself, as data.gateways names it: { id, title }, or null. */
export const ownGateway = (data) => ((g) => (g ? { id: g.id, title: g.title } : null))((data.gateways || []).find((g) => g.setup === true));

/**
 * The heading and the chips; `pick(preset)` is called by a press. Nothing when the server knows no rows. A row the
 * gateway carries is handed over with `gateway`: the gateway Hoprig sets up itself, when this computer has it.
 */
export function presetChips(data, pick) {
  const rows = readyRows(data);
  if (!rows.length) return null;
  const own = ownGateway(data);
  return h('div.add-ready',
    h('h3.add-ready-head', 'Other AI companies'),
    h('div.add-chips', rows.map((p) => h('button.chip.add-chip', { type: 'button', onclick: () => pick(p.via && own ? { ...p, gateway: own } : p) }, p.label))));
}

/** The toast after a row the gateway carries was added: what Auto mode does now, and Undo. */
export function gatewayToast(preset, r, undo) {
  const name = r.label || preset.label;
  const title = preset.gateway.title;
  return {
    text: r.autoOn ? `${name} works through ${title}. It takes over when Claude is at its limit.` : `${name} works through ${title}. Auto mode uses it once you allow pay-per-use providers.`,
    action: { label: 'Undo', run: undo },
  };
}

/** The one-press set-up of the gateway (src/addons/gatewayhost.mjs …/setup), waited for; throws its sentence. */
async function setUpGateway(G, computer, title) {
  await api(G('/setup'), { confirm: computer });
  for (let from = 0, first = true; ; first = false) {
    if (!first) await new Promise((r) => setTimeout(r, 1000));
    const j = await api(G(`/setup/job?from=${from}`));
    from = j.next;
    if (!j.running) {
      if (j.result && !j.result.ok) throw new Error(j.result.error || `${title} could not be set up`);
      return;
    }
  }
}

/** The sheet of a row the gateway carries (OpenAI): the line, the key, Add. Three presses, as every chip. */
function gatewaySheet(preset, ctx) {
  const g = preset.gateway;
  const G = (p) => at(machine.current, `/api/gatewayhost/${encodeURIComponent(g.id)}${p}`);
  const key = h('input.field.mono', { type: 'password', placeholder: 'Paste the key', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'done' });
  const out = h('div');
  const add = h('button.btn.primary', { type: 'button', disabled: true }, 'Add');
  const ready = () => {
    add.disabled = !key.value.trim();
  };
  key.addEventListener('input', ready);
  add.addEventListener('click', press(add, async () => {
    add.disabled = true;
    try {
      const computer = (await api(at(machine.current, '/api/gatewayhost'))).computer;
      fill(out, busy(`Setting up ${g.title} on this computer (about a minute).`));
      await setUpGateway(G, computer, g.title);
      fill(out, busy(`Giving the key to ${g.title}…`));
      let r;
      try {
        r = await api(G('/preset'), { confirm: computer, preset: preset.id, apiKey: key.value });
      } finally {
        key.value = ''; // sent once; it stays in the gateway from here
      }
      // Which APIs it answers decides which coding tools may use it: asked once now (Test on its page does it again).
      await api(A(`/${encodeURIComponent(r.name)}/test`), {}).catch(() => {});
      const undo = () => api(G(`/preset/${encodeURIComponent(r.name)}/remove`), { confirm: computer })
        .then(() => { toast(`${r.label || preset.label} is taken away again.`); ctx.finish(); })
        .catch((e) => toast(e, { kind: 'error' }));
      const t = gatewayToast(preset, r, undo);
      ctx.finish();
      toast(t.text, { action: t.action, ms: 8000 });
    } catch (e) {
      fill(out, errorBox(e));
      ready();
    }
  }));
  fill(ctx.panel, ctx.back(),
    h('div.add-ready-title', icon('key', { size: 18 }), h('strong', preset.label)),
    presetLine(preset),
    h('label.fieldrow', h('span.field-label', 'Key'), key),
    out,
    h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => ctx.close() }, 'Cancel'), add));
  key.focus();
}

/**
 * The sheet of one chip, drawn into `ctx.panel`: { panel, back, finish(), close, openai(preset) }. `finish()` closes the
 * sheet and refreshes the page; the toast is made here.
 */
export function presetSheet(preset, ctx) {
  if (preset.via) return preset.gateway ? gatewaySheet(preset, ctx) : ctx.openai(preset);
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
  add.addEventListener('click', press(add, async () => {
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
  }));

  fill(ctx.panel, ctx.back(),
    h('div.add-ready-title', icon('key', { size: 18 }), h('strong', preset.label)),
    presetLine(preset),
    asks ? radioCards(`billing-${preset.id}`, [{ value: 'plan', title: 'Coding plan' }, { value: 'metered', title: 'Billed per use' }], null, (v) => { billing = v; ready(); }) : null,
    h('label.fieldrow', h('span.field-label', 'Key'), key),
    out,
    h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => ctx.close() }, 'Cancel'), add));
  key.focus();
}
