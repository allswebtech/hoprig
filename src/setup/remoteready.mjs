// The ready state of the shipped gateway where this computer uses it from elsewhere, for the doctor and Health (the
// design of 10 Dec 2026, section 3 row 2 and the last gateway row of section 4). One GET per gateway, 5 s at most,
// kept 10 minutes in this process; none at all offline, which says "not checked".
//   - A provider with a gateway key (gateway/remoteuse.mjs): GET <its address>/__status?ready=1 with its key, the
//     probe the Providers page makes (gateway/index.mjs states), through this dashboard's link or straight to the
//     dashboard at that address. The computer that runs the gateway reads its ready route and says what it said.
//   - A provider at another address: GET <its origin>/api/health/ready, without its key (the route needs no sign-in).
//     A provider whose key has the gateway's own shape (uses.mjs shippedAt) is the gateway from the files alone: it
//     always has a line, "does not answer" too. For any other key only an answer in the gateway's own shape counts
//     (remoteuse.mjs readyAnswer); anything else is another service and gets no line. An origin that answered so once
//     in this process keeps its line when it stops answering.
//   - A linked computer is reached through this computer's own dashboard: no answer from it before the time limit is
//     this dashboard down, said as that, never as the other computer's fault.
// No key and no address goes into a line: a linked computer is named by its name, an address by its host name.
import { SHIPPED_GATEWAY, hostName, localPort, shippedAt } from './uses.mjs';
import { gatewayKeyOf, readyAnswer, remoteUse, statusAnswer } from '../gateway/remoteuse.mjs';

export const READY_LIMIT_MS = 5000;
export const READY_KEPT_MS = 10 * 60_000;
const BODY_MAX = 64 * 1024;

const kept = new Map(); // target id → { at, answer: Promise }
const seen = new Set(); // the origins that answered as the gateway in this process

/** Tests: forget what was kept. */
export function forgetReady() {
  kept.clear();
  seen.clear();
}

/**
 * The places this computer uses the shipped gateway from, from its providers (a hub's rows offered here are not its
 * own): [{ id, kind: 'hoprig' | 'direct', where, url, key?, linked?, byKey? }], one per place. `linked`: through this
 * dashboard; `byKey`: a direct place a provider's key shows to be the gateway.
 */
export function readyTargets(profiles) {
  const out = [];
  const add = (t) => {
    if (!t.where) return;
    const had = out.find((x) => x.id === t.id);
    if (!had) out.push(t);
    else if (t.byKey) had.byKey = true; // one provider at that origin with the gateway's key is enough
  };
  for (const p of profiles || []) {
    if (!p || p.hub) continue;
    const base = String((p.env && p.env.ANTHROPIC_BASE_URL) || '');
    if (!base) continue;
    const r = remoteUse(p);
    if (r) {
      if (r.gateway === SHIPPED_GATEWAY) add({ id: `${r.kind}|${r.kind === 'linked' ? r.machine : r.url}`, kind: 'hoprig', where: r.kind === 'linked' ? r.machine : hostName(r.url), url: `${base.replace(/\/+$/, '')}/__status?ready=1`, key: gatewayKeyOf(p), ...(r.kind === 'linked' ? { linked: true } : {}) });
      continue;
    }
    let u;
    try {
      u = new URL(base);
    } catch {
      continue;
    }
    // This computer's own addresses are its own gateways: their lines are the checks of the gateway here.
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || localPort(base) !== null) continue;
    add({ id: `direct|${u.origin}`, kind: 'direct', where: hostName(base), url: `${u.origin}/api/health/ready`, origin: u.origin, ...(shippedAt(p) ? { byKey: true } : {}) });
  }
  return out;
}

/** At most BODY_MAX of an answer's body, as JSON, else null. */
async function jsonOf(res) {
  try {
    const reader = res.body && res.body.getReader ? res.body.getReader() : null;
    if (!reader) return JSON.parse(await res.text());
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > BODY_MAX) {
        reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'));
  } catch {
    return null;
  }
}

/** Whether a direct place is known to be the gateway: by a provider's key, or by its answer earlier in this process. */
const known = (t) => t.byKey === true || seen.has(t.origin);

/** One GET → { state, reason?, text? }, or null: a direct address that is no such gateway. */
async function ask(t, fetchImpl) {
  let res;
  try {
    // redirect manual: a key goes to the provider's own address only, never on to where an answer points.
    res = await fetchImpl(t.url, { headers: { accept: 'application/json', ...(t.key ? { authorization: `Bearer ${t.key}` } : {}) }, redirect: 'manual', signal: AbortSignal.timeout(READY_LIMIT_MS) });
  } catch (e) {
    // The address of a linked place is this computer's own dashboard, which passes the GET on: refused or cut before
    // any answer is this dashboard down. Its time limit running out is the other computer's link not answering.
    if (t.linked && !(e && e.name === 'TimeoutError')) return { state: 'here-down' };
    if (t.kind === 'direct' && !known(t)) return null;
    return { state: 'unreached' };
  }
  const body = await jsonOf(res);
  if (t.kind === 'direct') {
    const r = readyAnswer(res.status, body);
    if (r) {
      seen.add(t.origin);
      return r.ready ? { state: 'ready' } : { state: 'not-ready', reason: r.reason };
    }
    if (!known(t)) return null; // another service
    // An error page (a proxy in front of it whose gateway is down): it does not answer. Any other answer: its ready
    // route says nothing Hoprig can read (an older version, or something in front of it).
    return res.status >= 500 ? { state: 'unreached', text: `it answers HTTP ${res.status}` } : { state: 'unread' };
  }
  const a = statusAnswer(res.status, body, t.where, SHIPPED_GATEWAY);
  if (a.state === 'refused') return { state: 'refused', text: a.text.replace(/[\x00-\x1f\x7f]+/g, ' ') };
  if (a.ready === undefined) return { state: 'untold' };
  if (a.ready === null) return { state: a.running ? 'unread' : 'stopped' };
  return a.ready.ready ? { state: 'ready' } : { state: 'not-ready', reason: a.ready.reason };
}

/**
 * The places and their states: [{ where, kind, state, reason?, text? }]. state: ready | not-ready | unreached |
 * refused | stopped (not running there: it starts with the first request) | untold (that Hoprig does not say it) |
 * unread (its ready route answers in no known shape: an older version) | here-down (a linked place: this computer's
 * dashboard does not answer) | unchecked (offline). `known`: the names uses() already counted (remoteGateways), so a
 * place no provider here names any more still says "not checked" rather than ✓. `fresh`: ask again, past what was
 * kept (the doctor's look after its fixes: a fix may have changed the answer).
 */
export async function remoteReady({ profiles = [], offline = false, known: counted = [], fresh = false, now = Date.now(), fetchImpl = globalThis.fetch } = {}) {
  const targets = readyTargets(profiles);
  const out = await Promise.all(targets.map(async (t) => {
    if (offline) return t.kind === 'direct' && !known(t) ? null : { where: t.where, kind: t.kind, state: 'unchecked' };
    let k = kept.get(t.id);
    if (fresh || !k || now - k.at >= READY_KEPT_MS) {
      k = { at: now, answer: ask(t, fetchImpl).catch(() => ({ state: 'unreached' })) };
      kept.set(t.id, k);
    }
    const a = await k.answer;
    return a ? { where: t.where, kind: t.kind, ...a } : null;
  }));
  const list = out.filter(Boolean);
  for (const where of counted) if (where && !list.some((x) => x.where === where)) list.push({ where, kind: 'hoprig', state: 'unchecked' });
  return list;
}

const REASONS = {
  starting: 'it is still starting',
  stopping: 'it is stopping',
  database: 'its database does not answer',
  'no-accounts': 'it has no account of a provider yet, so it cannot answer a model request',
  'all-accounts-unavailable': 'none of its accounts can be used now (signed out, out of credits, or waiting out a limit)',
  'no-answer': 'it runs, but its ready route does not answer',
};

/** The states as check lines of the shipped gateway's product, one per place. */
export function readyRows(list, title) {
  return (list || []).map((x) => {
    const on = `on ${x.where}`;
    const there = x.kind === 'hoprig' ? `on ${x.where}: hop doctor, or its Health on your hub` : 'on the computer that runs it: hop doctor';
    const row = (status, detail, extra = {}) => ({ id: `gateway-${SHIPPED_GATEWAY}-remote:${x.where}`, product: SHIPPED_GATEWAY, group: 'Claude Code and providers', label: `${title} ${on}`, status, detail, fix: status === 'warn' ? there : '', repair: status === 'warn' ? { id: `gateway-remote:${x.where}`, class: 'owner', when: null } : null, ...extra });
    switch (x.state) {
      case 'ready': return row('ok', 'ready');
      case 'not-ready': return row('warn', `not ready ${on}: ${REASONS[x.reason] || `its ready route says "${x.reason}"`}`);
      case 'unreached': return row('warn', `${x.where} does not answer${x.text ? ` (${x.text})` : ''}: the providers that use it fail until it does`);
      case 'refused': return row('warn', `${x.where} refused the check: ${x.text}`);
      case 'stopped': return row('info', `not checked: it is not running ${on}, and starts with the first request`, { unchecked: true });
      case 'untold': return row('info', `not checked: the Hoprig ${on} does not tell it (hop update there)`, { unchecked: true });
      case 'unread': return row('info', `not checked: its ready route ${on} says nothing Hoprig can read (an older version)`, { unchecked: true });
      // The Dashboard line (checks.mjs, port) says it is not running here, with its repair: nothing aimed at that computer.
      case 'here-down': return row('info', "not checked: this computer's dashboard does not answer", { unchecked: true });
      default: return row('info', 'not checked (offline)', { unchecked: true });
    }
  });
}
