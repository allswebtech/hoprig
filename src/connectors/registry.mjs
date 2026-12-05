// The public registry of connectors (registry.modelcontextprotocol.io), asked only on the owner's press: one GET,
// 10 seconds, 20 results at most, each mapped to what a review card needs. Which values are keys comes from the
// registry's own marks (a header, or a variable marked isSecret); nothing it says is trusted further: a name, a
// sentence and an address are plain text, capped, an address only when it is https, a package only when it names
// an exact version. Its results are never "reviewed for Hoprig's list".
import { plain } from './client.mjs';

export const REGISTRY = 'https://registry.modelcontextprotocol.io';
export const LIMIT_MS = 10_000;
export const MAX_RESULTS = 20;
const EXACT = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const https = (u) => {
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
};
const envName = (n) => (typeof n === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(n) ? n : null);
const keyName = (n) => String(n).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 32) || 'key';

/** One server of the registry → { ref, name, title, for, repo, raw, keys, needs, package } or null when it can be neither. */
export function resultOf(s) {
  const v = obj(s) && obj(s.server) ? s.server : obj(s);
  if (!v || typeof v.name !== 'string') return null;
  const base = { ref: plain(v.name, 200), name: plain(v.name, 200), title: plain(v.title || v.name.split('/').pop(), 80), for: plain(v.description || '', 300), repo: obj(v.repository) && https(v.repository.url) ? plain(v.repository.url, 200) : null };
  const remote = (Array.isArray(v.remotes) ? v.remotes : []).find((r) => obj(r) && https(r.url) && (r.type === 'streamable-http' || r.type === 'sse'));
  if (remote) {
    const keys = (Array.isArray(remote.headers) ? remote.headers : []).filter((h) => obj(h) && typeof h.name === 'string' && /^[A-Za-z0-9-]{1,60}$/.test(h.name))
      .slice(0, 8).map((h) => ({ name: keyName(h.name), label: plain(h.description || h.name, 120), where: null, header: h.name, prefix: /^authorization$/i.test(h.name) ? 'Bearer ' : '' }));
    return { ...base, raw: { kind: 'address', url: remote.url, transport: remote.type === 'sse' ? 'sse' : 'http', headers: {} }, keys, needs: keys.length ? 'key' : 'none', package: null };
  }
  const pkg = (Array.isArray(v.packages) ? v.packages : []).find((p) => obj(p) && (p.registryType === 'npm' || p.registryType === 'pypi') && typeof p.identifier === 'string' && EXACT.test(String(p.version || '')) && (!p.transport || p.transport.type === 'stdio'));
  if (!pkg) return null;
  const npm = pkg.registryType === 'npm';
  if (!(npm ? /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i : /^[A-Za-z0-9_.-]+$/).test(pkg.identifier)) return null;
  const keys = (Array.isArray(pkg.environmentVariables) ? pkg.environmentVariables : []).filter((e) => obj(e) && e.isSecret === true && envName(e.name))
    .slice(0, 8).map((e) => ({ name: keyName(e.name), label: plain(e.description || e.name, 120), where: null, env: e.name }));
  const args = npm ? ['-y', `${pkg.identifier}@${pkg.version}`] : [`${pkg.identifier}==${pkg.version}`];
  return { ...base, raw: { kind: 'program', command: npm ? 'npx' : 'uvx', args, env: {} }, keys, needs: keys.length ? 'key' : 'none', package: { registry: pkg.registryType, name: pkg.identifier, version: pkg.version } };
}

/** Ask the registry for `q`: → { results, note }. A failure is a sentence in `note`, never a throw. `o`: { fetchImpl, limitMs }. */
export async function searchRegistry(q, o = {}) {
  const words = String(q || '').trim().slice(0, 100);
  if (!words) return { results: [], note: 'Type what to search for.' };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), o.limitMs || LIMIT_MS);
  try {
    const url = `${REGISTRY}/v0/servers?search=${encodeURIComponent(words)}&version=latest&limit=${MAX_RESULTS}`;
    const res = await (o.fetchImpl || fetch)(url, { headers: { accept: 'application/json' }, signal: ac.signal, redirect: 'error' });
    if (!res.ok) return { results: [], note: `The public registry did not answer (${res.status}). Try again later.` };
    const text = await res.text();
    if (text.length > 2 * 1024 * 1024) return { results: [], note: 'The public registry answered more than Hoprig reads.' };
    const d = JSON.parse(text);
    const seen = new Set();
    const results = [];
    for (const s of Array.isArray(d && d.servers) ? d.servers : []) {
      const r = resultOf(s);
      if (r && !seen.has(r.ref)) {
        seen.add(r.ref);
        results.push(r);
      }
      if (results.length >= MAX_RESULTS) break;
    }
    return { results, note: results.length ? null : `The public registry has nothing Hoprig can add for "${plain(words, 100)}".` };
  } catch {
    return { results: [], note: ac.signal.aborted ? 'The public registry did not answer in 10 seconds.' : 'The public registry could not be reached.' };
  } finally {
    clearTimeout(timer);
  }
}
