// Whether a provider uses another computer's gateway, read from its address and key alone. Apart from index.mjs (the
// gateway's server feature) and keys.mjs (the keys this computer keeps), so a session's start can ask it without
// loading either.

export const KEY_PREFIX = 'hop_gw_';
const KEY_RE = /^hop_gw_[A-Za-z0-9_-]{43}$/;
export const looksLikeKey = (k) => typeof k === 'string' && KEY_RE.test(k);

const VIA_RE = /\/gateway\/m\/([a-z0-9][a-z0-9_-]{0,31})\/([a-z][a-z0-9-]{0,30})$/;
export const DIRECT_RE = /^(.*)\/gateway\/([a-z][a-z0-9-]{0,30})$/;

/** The gateway key a provider here holds (written as ANTHROPIC_AUTH_TOKEN; "Change model" may keep it as an API key). */
export const gatewayKeyOf = (profile) => {
  const env = (profile && profile.env) || {};
  return env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || '';
};

/**
 * Whether a provider uses another computer's gateway, from its address and key: { kind: 'linked', machine, gateway }
 * (through this dashboard) or { kind: 'address', url, gateway } (straight to that dashboard), else null.
 */
export function remoteUse(profile) {
  const env = (profile && profile.env) || {};
  if (!env.ANTHROPIC_BASE_URL || !looksLikeKey(gatewayKeyOf(profile))) return null;
  let u;
  try {
    u = new URL(env.ANTHROPIC_BASE_URL);
  } catch {
    return null;
  }
  const p = u.pathname.replace(/\/+$/, '');
  let m = VIA_RE.exec(p);
  if (m) return { kind: 'linked', machine: m[1], gateway: m[2] };
  m = DIRECT_RE.exec(p);
  return m ? { kind: 'address', url: `${u.origin}${m[1]}`, gateway: m[2] } : null;
}

const REASON_RE = /^[a-z][a-z-]{0,40}$/;

/**
 * An answer of the shipped gateway's ready route (GET /api/health/ready: 200 { ready: true, reason: 'ok' }, 503
 * { ready: false, reason }) → { ready, reason }; null for any other answer (another service, an older version).
 */
export function readyAnswer(status, body) {
  if (!body || typeof body !== 'object' || typeof body.ready !== 'boolean' || typeof body.reason !== 'string' || !REASON_RE.test(body.reason)) return null;
  if (body.ready ? status !== 200 : status !== 503) return null;
  return { ready: body.ready, reason: body.reason };
}

/**
 * A shared gateway's answer to GET …/__status (index.mjs share), as the Providers page and the doctor read it:
 * { state: 'online', title, running, ready } or { state: 'refused', text }. `ready` (asked with ?ready=1): { ready,
 * reason }, null while the gateway does not run there or its ready route says nothing a person can read, undefined
 * from a Hoprig that does not tell it (before 0.4.30).
 */
export function statusAnswer(status, json, who, gateway = '') {
  if (status === 200 && json && json.hoprig === 'gateway') {
    const r = json.ready;
    const ready = r === undefined ? undefined : r && typeof r.ready === 'boolean' && typeof r.reason === 'string' && REASON_RE.test(r.reason) ? { ready: r.ready, reason: r.reason } : null;
    return { state: 'online', title: String(json.title || gateway).slice(0, 60), running: json.running === true, ready };
  }
  const said = json && json.error && json.error.message;
  return { state: 'refused', text: typeof said === 'string' ? said.slice(0, 200) : `${who} refused it (HTTP ${status})` };
}
