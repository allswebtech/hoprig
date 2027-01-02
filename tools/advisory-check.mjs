#!/usr/bin/env node
// A release gate: no pinned npm package has a published security advisory (.github/workflows/release.yml runs it).
//
//   node tools/advisory-check.mjs          (GH_TOKEN or GITHUB_TOKEN: without one GitHub answers 60 requests an hour)
//
// Pinned: every package of every package-lock.json in the repository, and every exact version a package.json names
// (dependencies, overrides, and the gateway's pin under hoprig.pins). GitHub is asked twice, because `npm audit` reads
// only the first: its advisory database, and the security advisories each package's own repository has published,
// which can stay out of the database. For an advisory the database holds too, its reviewed range is the answer (a
// repository's own may read ">= 16.0.0, < 16.3.?"). An answer that cannot be had fails the run: unknown is not clean.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const API = 'https://api.github.com';
const REGISTRY = 'https://registry.npmjs.org';
const BATCH = 100;
const AT_ONCE = 8;
const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** -1, 0 or 1: two versions in semver's order (build metadata left out). */
export function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(String(v).trim());
    if (!m) throw new Error(`not a version: ${v}`);
    return { n: [1, 2, 3].map((i) => Number(m[i] || 0)), pre: m[4] ? m[4].split('.') : [] };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i += 1) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length ? -1 : y.pre.length ? 1 : 0;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    if (x.pre[i] === undefined) return -1;
    if (y.pre[i] === undefined) return 1;
    const order = x.pre[i].localeCompare(y.pre[i], 'en', { numeric: true });
    if (order) return Math.sign(order);
  }
  return 0;
}

/**
 * Does an advisory's range hold `version`? → 'bounded' (a range with an upper bound holds it), 'open' (only a lower
 * bound, or a range that cannot be read) or null. The database writes ">= 7.1.1, < 7.2.2"; a repository writes what its
 * author typed, where a comma can also part two release lines ("<7.0.0-rc12,<6.7.22"): a second upper bound starts a
 * new range.
 */
export function inRange(version, range) {
  const text = String(range ?? '').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/==|=>/g, (op) => (op === '==' ? '=' : '>='))
    .replace(/\band\b/g, ',').replace(/(\d[\w.-]*)\s+-\s+(\d[\w.-]*)/g, '>=$1, <=$2');
  const ranges = [];
  for (const alternative of text.split('||')) {
    let open = [];
    let closed = false;
    for (const part of alternative.split(/,|\s+(?=[<>=])/).map((p) => p.trim()).filter(Boolean)) {
      const m = /^(<=|>=|<|>|=)?\s*(v?\d+(\.\d+){0,2}(-[0-9A-Za-z.-]+)?)$/.exec(part);
      if (!m) return 'open';
      const op = m[1] || '=';
      if (closed) {
        ranges.push(open);
        open = [];
        closed = false;
      }
      open.push([op, m[2]]);
      if (op === '<' || op === '<=' || op === '=') closed = true;
    }
    if (open.length) ranges.push(open);
  }
  if (!ranges.length) return 'open';
  const holds = ([op, v]) => {
    const c = compareVersions(version, v);
    return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : op === '>=' ? c >= 0 : c === 0;
  };
  const held = ranges.filter((r) => r.every(holds));
  if (!held.length) return null;
  return held.some((r) => r.some(([op]) => op[0] !== '>')) ? 'bounded' : 'open';
}

/**
 * Is `version` at or past the fix? `patched` as the advisory writes it ("15.5.10, 16.1.5"). It is held against the fix
 * of its own minor line, else of its own major, else the newest one.
 */
export function patchedIn(version, patched) {
  const fixes = String(patched ?? '').split(/,|\|\|/).map((s) => s.trim().replace(/^(>=|=>|≥|=)?\s*v?/, ''))
    .filter((s) => /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(s));
  const line = (v, parts) => v.split('.').slice(0, parts).join('.');
  const near = [2, 1, 0].map((parts) => fixes.filter((f) => line(f, parts) === line(version, parts))).find((l) => l.length);
  return Boolean(near) && near.every((f) => compareVersions(version, f) >= 0);
}

/** The findings of `pins` (name → set of versions) in a list of advisories, from the database or a repository. */
export function findings(advisories, pins) {
  const out = [];
  for (const a of advisories) {
    if (a.withdrawn_at) continue;
    for (const v of a.vulnerabilities || []) {
      if (v.package?.ecosystem && v.package.ecosystem.toLowerCase() !== 'npm') continue;
      const name = v.package?.name;
      for (const version of pins.get(name) || []) {
        const held = inRange(version, v.vulnerable_version_range);
        // a range with no upper bound goes on past the fix: the patched versions say where it ends
        if (!held || (held === 'open' && patchedIn(version, v.patched_versions ?? v.first_patched_version))) continue;
        out.push({ name, version, id: a.ghsa_id, severity: a.severity || 'unknown', range: v.vulnerable_version_range, summary: a.summary });
      }
    }
  }
  return out;
}

/** name → set of versions, from the parsed lock files and package.json files. */
export function pinned({ locks, manifests }) {
  const pins = new Map();
  const add = (name, version) => {
    if (!EXACT.test(String(version))) return;
    if (!pins.has(name)) pins.set(name, new Set());
    pins.get(name).add(version);
  };
  for (const lock of locks) {
    for (const [where, entry] of Object.entries(lock.packages || {})) {
      // the root, a workspace and a local stand-in (a link) are not packages from the registry
      if (!where.includes('node_modules/') || entry.link) continue;
      add(entry.name || where.split('node_modules/').pop(), entry.version);
    }
  }
  const walk = (overrides) => {
    for (const [key, value] of Object.entries(overrides || {})) {
      if (typeof value === 'string') add(key, value);
      else walk(value);
    }
  };
  for (const m of manifests) {
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) for (const [n, v] of Object.entries(m[field] || {})) add(n, v);
    walk(m.overrides);
    if (m.hoprig?.pins?.trouteai) add('trouteai', m.hoprig.pins.trouteai);
  }
  return pins;
}

/** "owner/repo" of a package's `repository` field when it is on GitHub, else null. */
export function githubRepo(repository) {
  const url = typeof repository === 'string' ? repository : repository?.url;
  const m = /(?:github\.com[/:]|^github:|^(?=[\w.-]+\/[\w.-]+$))([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/.exec(String(url || ''));
  return m ? `${m[1]}/${m[2]}` : null;
}

async function each(list, work) {
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < list.length) await work(list[next++]);
  }));
}

/** → { found, noRepo, unread } for `pins`. Throws when GitHub or the registry does not answer. */
export async function check(pins, { fetch = globalThis.fetch, token = '' } = {}) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'hoprig-advisory-check', 'x-github-api-version': '2022-11-28' };
  const ask = async (url, sign) => {
    const res = await fetch(url, { headers: sign && token ? { ...headers, authorization: `Bearer ${token}` } : headers, signal: AbortSignal.timeout(30_000) });
    // a token bound to one repository (a workflow's) may be refused for another's public advisories: ask unsigned
    if (sign && token && res.status === 403 && res.headers.get('x-ratelimit-remaining') !== '0') return ask(url, false);
    return res;
  };
  // `gone`: a repository GitHub does not know (private, removed) has no advisory to read; it is named, not passed over
  const list = async (url, gone) => {
    const all = [];
    for (let next = url; next;) {
      const res = await ask(next, true);
      if (res.status === 404 && gone) return gone();
      if (!res.ok) throw new Error(`${next} answered ${res.status}${res.status === 403 || res.status === 429 ? ' (the hourly limit? set GH_TOKEN)' : ''}`);
      all.push(...(await res.json()));
      next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') || '')?.[1];
      if (next && !next.startsWith(`${API}/`)) throw new Error(`a next page outside GitHub's API: ${next}`);
    }
    return all;
  };
  const versions = [...pins].flatMap(([name, set]) => [...set].map((version) => ({ name, version })));
  const advisories = [];
  for (let i = 0; i < versions.length; i += BATCH) {
    const affects = versions.slice(i, i + BATCH).map((p) => `${p.name}@${p.version}`).join(',');
    advisories.push(...(await list(`${API}/advisories?ecosystem=npm&per_page=100&affects=${encodeURIComponent(affects)}`)));
  }
  const inDatabase = new Set(advisories.map((a) => a.ghsa_id));
  const own = [];
  const repos = new Set();
  const unread = [];
  const noRepo = [];
  await each(versions, async ({ name, version }) => {
    const res = await fetch(`${REGISTRY}/${name.replaceAll('/', '%2f')}/${version}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`the registry answered ${res.status} for ${name}@${version}`);
    const repo = githubRepo((await res.json()).repository);
    if (repo) repos.add(repo);
    else noRepo.push(name);
  });
  await each([...repos], async (repo) => {
    own.push(...(await list(`${API}/repos/${repo}/security-advisories?state=published&per_page=100`, () => {
      unread.push(repo);
      return [];
    })));
  });
  const found = findings(advisories, pins);
  // one only a repository names: the database is asked for it by id, for a version it did not report may be fixed
  const known = new Map();
  for (const f of findings(own, pins)) {
    if (inDatabase.has(f.id)) continue;
    if (!known.has(f.id)) {
      const url = `${API}/advisories/${encodeURIComponent(f.id)}`;
      const res = await ask(url, true);
      if (!res.ok && res.status !== 404) throw new Error(`${url} answered ${res.status}`);
      known.set(f.id, res.ok);
    }
    if (!known.get(f.id)) found.push(f);
  }
  const seen = new Map(found.map((f) => [`${f.id} ${f.name}@${f.version}`, f]));
  return { found: [...seen.values()].sort((a, b) => `${a.name} ${a.id}`.localeCompare(`${b.name} ${b.id}`)), noRepo, unread };
}

async function main() {
  const git = spawnSync('git', ['ls-files', '-z', '--', '*package.json', '*package-lock.json'], { cwd: ROOT, encoding: 'utf8' });
  if (git.status !== 0) throw new Error('git cannot list the package files');
  const files = git.stdout.split('\0').filter(Boolean);
  const read = (name) => files.filter((f) => path.basename(f) === name).map((f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  const pins = pinned({ locks: read('package-lock.json'), manifests: read('package.json') });
  const { found, noRepo, unread } = await check(pins, { token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '' });
  if (noRepo.length) console.log(`No GitHub repository named, so only the database was asked: ${[...new Set(noRepo)].join(', ')}`);
  if (unread.length) console.log(`GitHub does not know these repositories, so only the database was asked: ${unread.join(', ')}`);
  for (const f of found) console.error(`${f.name}@${f.version}: ${f.id} (${f.severity}, ${f.range}) ${f.summary}`);
  if (found.length) throw new Error(`${found.length} advisories on pinned packages: move the pins`);
  console.log(`No advisory on ${pins.size} pinned packages.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`advisories: ${e.message}`);
    process.exitCode = 1;
  });
}
