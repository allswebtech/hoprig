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
