// An API number's templates: made in Meta's WhatsApp Manager, never in Desk; read from Meta, and only the
// approved ones whose parts Desk can fill are offered: a text header or none, a body, buttons without a variable. The
// owner picks one on a chat whose window is closed and fills its values; Meta charges for it.
// Variables are positional ({{1}}, {{2}}) or, for a template made with named parameters, named ({{name}}); a header's
// come before the body's, in the order they first appear.

const NAME = /^[a-z0-9_]{1,512}$/;
const LANG = /^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,8})?$/;
const CATEGORIES = new Set(['authentication', 'marketing', 'utility']);
const PAGES = 20;

const comps = (t) => (Array.isArray(t?.components) ? t.components.filter((c) => c && typeof c === 'object') : []);
const part = (t, type) => comps(t).find((c) => String(c.type).toUpperCase() === type) || null;

/** The variables of one text, in order of first appearance: positional numbers or names. */
function variables(text, named) {
  if (typeof text !== 'string') return [];
  const re = named ? /\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/g : /\{\{\s*([0-9]+)\s*\}\}/g;
  const out = [];
  for (const m of text.matchAll(re)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** The parts of a template Desk fills: { header: [vars], body: [vars] }, or null when Desk cannot fill it. */
function fillable(t) {
  const named = String(t.parameter_format || '').toUpperCase() === 'NAMED';
  const header = part(t, 'HEADER');
  if (header && String(header.format || '').toUpperCase() !== 'TEXT') return null; // a picture, video, document or place
  const buttons = part(t, 'BUTTONS');
  for (const b of Array.isArray(buttons?.buttons) ? buttons.buttons : []) {
    if (!b || typeof b !== 'object') return null;
    if (/\{\{/.test(String(b.url ?? '')) || /\{\{/.test(String(b.text ?? '')) || ['COPY_CODE', 'OTP', 'FLOW', 'CATALOG', 'MPM'].includes(String(b.type).toUpperCase())) return null;
  }
  const body = part(t, 'BODY');
  return { named, header: header ? variables(header.text, named) : [], body: body ? variables(body.text, named) : [] };
}

/** Meta's template → the contract's Template record, or null when it is not approved or Desk cannot fill it. */
export function recordOf(t) {
  if (!t || typeof t !== 'object' || t.status !== 'APPROVED') return null;
  if (typeof t.name !== 'string' || !NAME.test(t.name) || typeof t.language !== 'string' || !LANG.test(t.language)) return null;
  const category = String(t.category || '').toLowerCase();
  if (!CATEGORIES.has(category)) return null;
  const f = fillable(t);
  if (!f) return null;
  const text = [part(t, 'HEADER')?.text, part(t, 'BODY')?.text, part(t, 'FOOTER')?.text].filter((x) => typeof x === 'string' && x.length).join('\n').slice(0, 4000);
  return { name: t.name, language: t.language, category, params: f.header.length + f.body.length, text: text || null };
}

/**
 * Meta's own entries of the approved templates of business account `businessId` that Desk can fill, through Graph
 * client `graph`, every page (at most 20 of 100). The transport keeps them to build a send; recordOf shows them.
 */
export async function approvedTemplates(graph, businessId) {
  if (typeof businessId !== 'string' || !/^[0-9]{1,40}$/.test(businessId)) return [];
  const out = [];
  let after = null;
  for (let page = 0; page < PAGES; page += 1) {
    const r = await graph.get(`/${businessId}/message_templates`, { status: 'APPROVED', fields: 'name,language,status,category,components,parameter_format', limit: 100, after });
    for (const t of Array.isArray(r?.data) ? r.data : []) if (recordOf(t)) out.push(t);
    after = r?.paging?.next && typeof r.paging.cursors?.after === 'string' ? r.paging.cursors.after : null;
    if (!after) break;
  }
  return out;
}

/**
 * The `template` part of a send of Meta's template `t` with the owner's `params` (one value per variable, header
 * first). Throws when the count is not the template's or a value is empty.
 */
export function sendPart(t, params) {
  const f = fillable(t);
  if (!f) throw new Error('Inbox cannot fill this template');
  const need = f.header.length + f.body.length;
  if (!Array.isArray(params) || params.length !== need) throw new Error(`this template takes ${need} values`);
  if (params.some((p) => typeof p !== 'string' || !p.trim().length)) throw new Error('a value of the template is empty');
  const param = (names, values) => values.map((text, i) => (f.named ? { type: 'text', parameter_name: names[i], text } : { type: 'text', text }));
  const components = [];
  if (f.header.length) components.push({ type: 'header', parameters: param(f.header, params.slice(0, f.header.length)) });
  if (f.body.length) components.push({ type: 'body', parameters: param(f.body, params.slice(f.header.length)) });
  return { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) };
}
