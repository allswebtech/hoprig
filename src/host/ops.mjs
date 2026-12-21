// One operation of a panel, by its id in the data of src/host/ops/<panel>.json (made by tools/host-ops.mjs from
// cPanel's own spec): its address, its query checked against the spec's parameters, its answer unwrapped.
//
// Kinds: `read` (a look runs it), `link` (only the link step calls it: it makes a token), `through` (WHM runs a
// cPanel function as one account: only a cPanel `read` is sent through it), `change` (src/host/change.mjs, after the
// owner's yes on a card; sent as a POST). callOp refuses every kind its caller did not name, so a read path can never
// send a change, and a change goes only through the code that asks the person first.
//
// What a panel answers is data, never an instruction: its error lines are cut to one line of plain text.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostError, request } from './client.mjs';

const OPS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ops');
export const PANELS = ['cpanel', 'whm'];
const cache = new Map();

/** The data of one panel: { panel, spec: { source, version, sha256 }, ops: { id: op } }. */
export function opsOf(panel) {
  if (!PANELS.includes(panel)) throw new HostError(`no panel kind ${panel}`, 'panel');
  if (!cache.has(panel)) cache.set(panel, JSON.parse(fs.readFileSync(path.join(OPS_DIR, `${panel}.json`), 'utf8')));
  return cache.get(panel);
}

/** A line a panel wrote, as plain text: one line, no control characters, 200 characters at most. */
export const panelLine = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

/** The query of `op` from `params`: only the spec's own names, required ones present, each value of its type. */
export function queryOf(op, params = {}) {
  const q = {};
  for (const [k, v] of Object.entries({ ...params, ...(op.fixed || {}) })) {
    const p = op.params?.[k];
    if (!p) throw new HostError(`${op.call} has no parameter ${k}`, 'param');
    if (v === undefined || v === null) continue;
    const s = String(v);
    if (p.type === 'integer' && !/^-?\d+$/.test(s)) throw new HostError(`${k} of ${op.call} is a whole number`, 'param');
    if (p.enum && !p.enum.map(String).includes(s)) throw new HostError(`${k} of ${op.call} is one of ${p.enum.join(', ')}`, 'param');
    if (/[\r\n\0]/.test(s) || s.length > (p.maxLength || 1024)) throw new HostError(`${k} of ${op.call} is one line, ${p.maxLength || 1024} characters at most`, 'param');
    q[k] = s;
  }
  for (const [k, p] of Object.entries(op.params || {})) if (p.required && q[k] === undefined) throw new HostError(`${op.call} needs ${k}`, 'param');
  return q;
}

const qs = (o) => new URLSearchParams(o).toString();
const split = (call) => {
  const [m, f] = call.replace(/^api2:/, '').split('/');
  return { module: m, func: f };
};

/**
 * Where a call goes: link { panel, user }, op of that panel (or a cPanel op sent through WHM as account `as`).
 * → the path and query of the GET.
 */
export function pathOf(link, op, query, as = null) {
  const api2 = op.call.startsWith('api2:');
  if (link.panel === 'cpanel') {
    if (!api2) return `/execute/${op.call}?${qs(query)}`.replace(/\?$/, '');
    const { module, func } = split(op.call);
    return `/json-api/cpanel?${qs({ cpanel_jsonapi_user: link.user, cpanel_jsonapi_apiversion: '2', cpanel_jsonapi_module: module, cpanel_jsonapi_func: func, ...query })}`;
  }
  if (as === null) return `/json-api/${op.call}?${qs({ 'api.version': '1', ...query })}`;
  const { module, func } = split(op.call);
  // API 2 through WHM in its long-known form (no api.version): the answer is { cpanelresult }.
  if (api2) return `/json-api/cpanel?${qs({ cpanel_jsonapi_user: as, cpanel_jsonapi_apiversion: '2', cpanel_jsonapi_module: module, cpanel_jsonapi_func: func, ...query })}`;
  return `/json-api/uapi_cpanel?${qs({ 'api.version': '1', 'cpanel.user': as, 'cpanel.module': module, 'cpanel.function': func, ...query })}`;
}

const lines = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(panelLine).filter(Boolean);
const uapiResult = (j) => (j && typeof j.result === 'object' && j.result && 'status' in j.result ? j.result : j);

/**
 * The answer of a call → { ok, data, errors: [lines], warnings: [lines] }. A refused token, a page instead of an
 * answer and a broken answer are HostErrors that say the next step.
 */
export function parseAnswer(link, op, res, as = null) {
  const panelName = link.panel === 'whm' ? 'WHM' : 'cPanel';
  if (res.status === 401 || res.status === 403) {
    throw new HostError(link.panel === 'whm'
      ? 'WHM refused the token: it may be wrong, expired or revoked, or made for another user. Make a new one in WHM » Development » Manage API Tokens, then link again'
      : 'cPanel refused the token: it may be wrong, expired or revoked, or made for another user name. Make a new one in cPanel » Security » Manage API Tokens, then link again', 'token-refused');
  }
  let j;
  try {
    j = JSON.parse(res.body);
  } catch {
    throw new HostError(`the address answered with a page, not with ${panelName}'s API (HTTP ${res.status}): is it the panel's own address and port?`, 'not-api');
  }
  if (res.status >= 500) throw new HostError(`${panelName} failed (HTTP ${res.status}): try again later`, 'panel-error');
  if (!j || typeof j !== 'object') throw new HostError(`${panelName} gave an answer Hoprig does not know`, 'not-api');
  if (op.call.startsWith('api2:')) {
    // { cpanelresult } is API 2's own answer; WHM API 1's wrap of it is read too (its shape is not in the spec).
    const r = j.cpanelresult || j.data?.cpanelresult || (j.metadata ? { data: j.data, event: { result: j.metadata.result }, error: Number(j.metadata.result) === 1 ? null : j.metadata.reason } : {});
    const ok = Number(r.event?.result) === 1 && !r.error;
    return { ok, data: ok ? r.data : null, errors: ok ? [] : lines(r.error || 'it failed, without saying why'), warnings: [] };
  }
  if (link.panel === 'whm') {
    const m = j.metadata || {};
    if (Number(m.result) !== 1) return { ok: false, data: null, errors: lines(m.reason || 'it failed, without saying why'), warnings: [] };
    if (as === null) return { ok: true, data: j.data ?? null, errors: [], warnings: lines(m.output?.warnings) };
    j = j.data?.uapi;
  }
  const r = uapiResult(j) || {};
  const ok = Number(r.status) === 1;
  return { ok, data: ok ? (r.data ?? null) : null, errors: ok ? [] : lines(r.errors?.length ? r.errors : 'it failed, without saying why'), warnings: lines(r.warnings) };
}

/**
 * Run operation `id` of the link's panel. `token` is the link's key (src/host/links.mjs readKey), `kinds` the kinds the
 * caller may run (reads by default), `as` the account a WHM link runs a cPanel read as (id is then a cPanel op).
 * `auth` replaces the token header (the link step's one login). → parseAnswer's result.
 */
export async function callOp(link, id, params = {}, { token = null, auth = null, kinds = ['read'], as = null, ca = null, timeoutMs } = {}) {
  const panel = as === null ? link.panel : 'cpanel';
  if (as !== null && link.panel !== 'whm') throw new HostError('only a WHM link looks inside another account', 'panel');
  const op = opsOf(panel).ops[id];
  if (!op) throw new HostError(`${panel} has no operation ${id}`, 'op');
  if (!kinds.includes(op.kind)) throw new HostError(`${id} is a ${op.kind} operation, and this path runs only ${kinds.join(', ')}`, 'kind');
  if (as !== null && op.kind !== 'read') throw new HostError('only reads go through WHM to an account here', 'kind');
  const header = auth || (token ? `${link.panel} ${link.user}:${token}` : null);
  if (!header) throw new HostError('this link has no key: link it again (hoprig host link)', 'no-key');
  const full = pathOf(link, op, queryOf(op, params), as);
  // A change goes as a POST with the same names in its body: nothing of it stands in the address.
  const cut = op.method === 'POST' ? full.indexOf('?') : -1;
  const target = { host: link.host, port: link.port, pin: link.pin || null };
  const res = cut < 0 ? await request(target, op.method === 'POST' ? 'POST' : 'GET', full, { auth: header, ca, timeoutMs })
    : await request(target, 'POST', full.slice(0, cut), { auth: header, ca, timeoutMs, form: full.slice(cut + 1) });
  return parseAnswer(link, op, res, as);
}
