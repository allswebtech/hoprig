// What a project shows of itself for connectors, with nothing run: the skills' reading of its manifests
// (detectProject, signalEvidence as they are), plus three reads of this lane, each as text:
//   remote:<host>   a `url =` line of .git/config at the project and at its code/* repositories
//   has:<path>      a file at those roots (vercel.json, supabase/config.toml, .vercel/project.json, …)
//   project:<name>  the project's folder name
// Each answer is the why in words ("package.json has @sentry/nextjs 9.1.0"), or null.
import fs from 'node:fs';
import path from 'node:path';
import { detectProject, signalEvidence } from '../skillhub/detect.mjs';

const MAX_CONFIG = 256 * 1024;

/** The roots read: the project, and each repository under its code/ folder. */
function rootsOf(dir) {
  const out = [{ abs: dir, rel: '' }];
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(dir, 'code'), { withFileTypes: true });
  } catch {
    /* no code/ folder */
  }
  for (const e of entries.slice(0, 200)) if (e.isDirectory() && !e.name.startsWith('.')) out.push({ abs: path.join(dir, 'code', e.name), rel: `code/${e.name}/` });
  return out;
}

/** The host of one remote address: https://host/…, ssh://git@host/…, git@host:owner/repo. */
export function remoteHost(url) {
  const u = String(url).trim();
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):(?!\/)/.exec(u);
  if (scp) return scp[1].toLowerCase();
  try {
    return new URL(u).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** The remote hosts of the git repositories at the roots: { host: where } (the first seen). */
function remotesOf(roots) {
  const out = {};
  for (const r of roots) {
    let text = null;
    try {
      const f = path.join(r.abs, '.git', 'config');
      if (fs.statSync(f).size <= MAX_CONFIG) text = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    for (const m of String(text).matchAll(/^\s*url\s*=\s*(\S+)\s*$/gm)) {
      const h = remoteHost(m[1]);
      if (h && !out[h]) out[h] = `${r.rel}.git/config`;
    }
  }
  return out;
}

/** Read project `dir` once: { root, name, detected, remotes, roots }. */
export function readProject(dir) {
  const detected = detectProject(dir);
  const roots = rootsOf(detected.root);
  return { root: detected.root, name: path.basename(detected.root), detected, remotes: remotesOf(roots), roots };
}

/** Does `signal` hold for a project read by readProject? The why in words, or null. */
export function connectorEvidence(p, signal) {
  if (typeof signal !== 'string') return null;
  if (signal.startsWith('remote:')) {
    const host = signal.slice(7);
    const where = p.remotes[host] || Object.entries(p.remotes).find(([h]) => h.endsWith(`.${host}`))?.[1];
    return where ? `${where} names a repository on ${host}` : null;
  }
  if (signal.startsWith('has:')) {
    const rel = signal.slice(4);
    for (const r of p.roots) {
      try {
        if (fs.statSync(path.join(r.abs, ...rel.split('/'))).isFile()) return `${r.rel}${rel} found`;
      } catch {
        /* not here */
      }
    }
    return null;
  }
  if (signal.startsWith('project:')) return p.name === signal.slice(8) ? `the project is named ${p.name}` : null;
  if (signal === 'always') return null; // a catalog entry for every project is listed as such, not as a fit
  return signalEvidence(p.detected, signal);
}
