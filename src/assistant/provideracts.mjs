// hoprig_act's acts on providers and the gateway's combos (hoprigact.mjs ACTS): what a chat or Tia sets when the owner
// says it. Each is money (it decides which model is paid), so each stages one card with one yes. No key is ever read or
// sent here: the server writes the provider's file itself (src/providers/feature.mjs), the key stays where it is.
import { defaultHubLabel } from '../machines/hub.mjs';
import { LOCAL } from './shown.mjs';
import { comp, toolError } from './toolkit.mjs';

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const FIELDS = { label: 'label', model: 'model', small_model: 'smallModel', models: 'models', map_on: 'mapOn', check: 'check' };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const word = (v) => (v === '' || v === null ? 'none' : v === true ? 'on' : v === false ? 'off' : String(v));

const name = (a, what) => {
  if (typeof a.item !== 'string' || !NAME.test(a.item)) throw toolError(`item is the ${what}'s name: letters, digits, - and _`, 'copy the name from a read tool');
  if (comp(a) !== LOCAL) throw toolError('this act works on this computer only for now', 'leave computer out');
};
const healthOf = (ops, a) => ops.route({ computer: LOCAL, method: 'GET', path: `/api/providers/${encodeURIComponent(a.item)}/health` });

/** The body of POST /api/providers/<name>/set for the said value (the door binds the card to exactly this). */
export function setBody(value) {
  const out = {};
  for (const [k, v] of Object.entries(value)) out[FIELDS[k]] = v;
  if (out.check === undefined) out.check = true;
  return out;
}

export const CHECK_ONLY = Object.freeze({ check: true });

/** What a check found, in one clause. */
const checkWords = (c) => (c ? ` Check this provider: ${c.served.length} of ${c.count - 1} names served${c.refused.length ? `, refused: ${c.refused.map((x) => x.name).join(', ')}` : ''}${c.untold.length ? `, no answer for: ${c.untold.join(', ')}` : ''}.` : '');

export const PROVIDER_ACTS = {
  'provider-set': {
    what: 'set a provider\'s model, small model, model map (MODELS), its switch and its name, then Check this provider',
    needs: ['item: the provider', 'value: { model?, small_model? ("" removes it), models? ("name=model,..." rules, * for any name, "a=a" keeps a name), map_on?, label?, check? }'],
    check(a) {
      name(a, 'provider');
      const v = a.value;
      if (!isObj(v) || !Object.keys(v).length) throw toolError('value is an object of what to set', 'give model, small_model, models, map_on, label or check');
      const bad = Object.keys(v).find((k) => !Object.hasOwn(FIELDS, k));
      if (bad) throw toolError(`"${bad.slice(0, 40)}" is not a field of provider-set`, `the fields are ${Object.keys(FIELDS).join(', ')}; a key or a sign-in is the owner's own typing`);
      for (const [k, x] of Object.entries(v)) {
        const bool = k === 'map_on' || k === 'check';
        if (bool ? typeof x !== 'boolean' : typeof x !== 'string' || x.length > 2000) throw toolError(`${k} is ${bool ? 'true or false' : 'text'}`, 'call again');
      }
    },
    before: async (ops, a) => {
      const h = await healthOf(ops, a);
      return { now: { model: h.model, small_model: h.smallModel, models: h.models, map_on: h.map.on } };
    },
    cardLines: (a, b) => [
      `Provider ${a.item}`,
      ...Object.entries(a.value).filter(([k]) => k !== 'check').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${k === 'label' ? '' : `${word(b.now[k])} → `}${word(v)}`),
      ...(a.value.check === false ? [] : ['Then Check this provider: one short request per model name.']),
    ],
    async run(ops, a) {
      const r = await ops.route({ computer: LOCAL, method: 'POST', path: `/api/providers/${encodeURIComponent(a.item)}/set`, body: setBody(a.value) });
      return { summary: `Provider ${a.item} was changed.${checkWords(r.check)}`, data: { provider: a.item, ...(r.check ? { check: r.check } : {}) }, audit: { provider: a.item, undo: { say: 'set it back with provider-set or on the Providers page' } } };
    },
  },
  'provider-check': {
    what: 'Check this provider: one short request per model name, which names are served and which are refused',
    needs: ['item: the provider'],
    check: (a) => name(a, 'provider'),
    before: async (ops, a) => ({ count: (await healthOf(ops, a)).check.count }),
    cardLines: (a, b) => [`Check provider ${a.item}?`, `${b.count} short requests go to its own endpoint.`],
    async run(ops, a) {
      const r = await ops.route({ computer: LOCAL, method: 'POST', path: `/api/providers/${encodeURIComponent(a.item)}/set`, body: CHECK_ONLY });
      return { summary: `Provider ${a.item}.${checkWords(r.check)}`, data: { provider: a.item, check: r.check || null } };
    },
  },
  'gateway-combo': {
    what: 'make or remove a model combo of the gateway: the name sessions ask for and the models it goes to',
    needs: ['item: the gateway', 'value: { name, models?: ["account/model", ...] } to make one, { name, remove: true } to remove it'],
    check(a) {
      name(a, 'gateway');
      const v = a.value;
      if (!isObj(v) || typeof v.name !== 'string' || !/^[a-zA-Z0-9_/.\-[\] ]{1,100}$/.test(v.name)) throw toolError('value.name is the combo\'s name', 'letters, digits, spaces and - _ / . [ ]');
      const bad = Object.keys(v).find((k) => !['name', 'models', 'remove'].includes(k));
      if (bad) throw toolError(`"${bad.slice(0, 40)}" is not a field of gateway-combo`, 'give name, models or remove');
      if (v.models !== undefined && !(Array.isArray(v.models) && v.models.length <= 20 && v.models.every((m) => typeof m === 'string' && m.length <= 200))) throw toolError('models is a list of up to 20 names', 'call again');
      if (v.remove !== undefined && v.remove !== true) throw toolError('remove is true or left out', 'call again');
    },
    before: async (ops, a) => {
      if (!a.value.remove) return { id: null };
      const r = await ops.route({ computer: LOCAL, method: 'GET', path: `/api/gatewayhost/${encodeURIComponent(a.item)}/combos` });
      const c = (r.combos || []).find((x) => x.name === a.value.name);
      if (!c) throw toolError('the gateway has no combo of that name', 'read its names on the Providers page');
      return { id: c.id, models: c.models };
    },
    cardLines: (a, b) => (a.value.remove
      ? [`Remove the combo ${a.value.name} from ${a.item}?`, `It goes to: ${(b.models || []).join(', ') || 'nothing'}.`]
      : [`Make the combo ${a.value.name} at ${a.item}?`, a.value.models && a.value.models.length ? `It goes to: ${a.value.models.join(', ')}.` : 'It goes to the accounts that offer a model of that name.']),
    async run(ops, a, ctx) {
      const base = `/api/gatewayhost/${encodeURIComponent(a.item)}/combos`;
      const confirm = defaultHubLabel();
      if (a.value.remove) {
        const id = ctx && ctx.before && ctx.before.id;
        if (!id) throw toolError('the combo was not read', 'call again');
        await ops.route({ computer: LOCAL, method: 'POST', path: `${base}/${encodeURIComponent(id)}/remove`, body: { confirm } });
        return { summary: `The combo ${a.value.name} was removed.`, data: { gateway: a.item } };
      }
      const r = await ops.route({ computer: LOCAL, method: 'POST', path: `${base}/make`, body: { confirm, name: a.value.name, ...(a.value.models ? { models: a.value.models } : {}) } });
      return { summary: `The combo ${a.value.name} was made.`, data: { gateway: a.item, models: r.models } };
    },
  },
};
