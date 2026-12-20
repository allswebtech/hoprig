// The catalog of connectors, as data, from two sources: the one that ships with Hoprig (catalog.json beside this
// file: public, general, each entry confirmed on its vendor's own pages on its `reviewed` day) and the person's own
// ("Yours": the same format in <AI brain>/connectors/catalog.json, or <config>/connectors/catalog.json where there is
// no brain), written by the person, never by Hoprig. validateCatalog holds both to one shape:
//   { id, name, for, kind: 'address' | 'program', url | command + args + package { registry, name, version },
//     source, docs, domains?, needs: 'none' | 'key' | 'signin', secrets: [{ name, label, where?, header + prefix? | env }],
//     scope: 'all' | 'project', signals, requires?, caution?, reviewed?, tools?, tokens? }
// Kept true: https only; a program from a registry pinned to an exact version; for the shipped catalog the address,
// the source and the docs on the vendor's own site (one of its `domains`). tools/connectors-catalog-check.mjs looks
// at every address and package again by hand before a release.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validSignal } from '../skillhub/detect.mjs';
import { configDir } from '../paths.mjs';
import { brainDir } from '../workspace/layout.mjs';
import { NAME_RE } from './model.mjs';

const FILE = fileURLToPath(new URL('./catalog.json', import.meta.url));
const MAX_YOURS = 1024 * 1024;

/** A signal a connector entry may name: the skills' (npm:, pub:, pypi:, go:, cargo:, stack:, always) and this lane's. */
export function validConnectorSignal(s) {
  if (typeof s !== 'string') return false;
  if (/^remote:[a-z0-9.-]+\.[a-z]{2,}$/.test(s)) return true;
  if (/^has:[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(s) && !s.split(/[:/]/).includes('..')) return true;
  if (/^project:[A-Za-z0-9._ -]{1,80}$/.test(s)) return true;
  return validSignal(s) && s !== 'kit' && !s.startsWith('artifact:') && !s.startsWith('file:');
}

/** Is `u` an https address (or, for one's own list, an http address of this computer)? */
const httpsUrl = (u, local = false) => {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' || (local && x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname));
  } catch {
    return false;
  }
};

/** Is address `u` on one of `domains` ("vendor.com" or "github.com/vendor")? */
export function onDomains(u, domains) {
  let x;
  try {
    x = new URL(u);
  } catch {
    return false;
  }
  return (domains || []).some((d) => {
    const [host, ...rest] = String(d).split('/');
    const hostOk = x.hostname === host || x.hostname.endsWith(`.${host}`);
    if (!rest.length) return hostOk;
    const p = `/${rest.join('/')}`;
    return hostOk && (x.pathname === p || x.pathname.startsWith(`${p}/`));
  });
}

const EXACT = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
/** Problems with a catalog object, as plain sentences; [] when it is whole. `shipped`: the vendor's own pages are required. */
export function validateCatalog(cat, { shipped = false } = {}) {
  if (!cat || typeof cat !== 'object' || cat.version !== 1 || !Array.isArray(cat.entries)) return ['the list needs "version": 1 and an "entries" array'];
  const errs = [];
  const ids = new Set();
  for (const [i, e] of cat.entries.entries()) {
    const at = `entry ${i + 1}${e && typeof e.id === 'string' ? ` (${e.id})` : ''}`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) {
      errs.push(`${at}: not an object`);
      continue;
    }
    if (typeof e.id !== 'string' || !NAME_RE.test(e.id)) errs.push(`${at}: id is a-z, 0-9 and hyphens, 32 at most`);
    else if (ids.has(e.id)) errs.push(`${at}: the id is used twice`);
    ids.add(e.id);
    if (typeof e.name !== 'string' || !e.name.trim() || e.name.length > 80) errs.push(`${at}: name is 1 to 80 characters`);
    if (typeof e.for !== 'string' || e.for.length < 10 || e.for.length > 300) errs.push(`${at}: "for" is one sentence of 10 to 300 characters`);
    if (e.kind === 'address') {
      if (!httpsUrl(e.url, !shipped)) errs.push(`${at}: url is an https address`);
      if (e.command !== undefined || e.args !== undefined || e.package !== undefined) errs.push(`${at}: an address has no command, args or package`);
    } else if (e.kind === 'program') {
      if (typeof e.command !== 'string' || !/^[A-Za-z0-9._/@+-]+$/.test(e.command)) errs.push(`${at}: command is one program name`);
      if (!Array.isArray(e.args) || !e.args.every((a) => typeof a === 'string' && a.length <= 500)) errs.push(`${at}: args is a list of words`);
      if (['npx', 'bunx', 'uvx', 'pnpm', 'yarn'].includes(e.command)) {
        const p = e.package;
        if (!p || !['npm', 'pypi'].includes(p.registry) || typeof p.name !== 'string' || !EXACT.test(String(p.version || ''))) errs.push(`${at}: a program from a registry names its package with an exact version`);
        else if (Array.isArray(e.args) && !e.args.includes(p.registry === 'pypi' ? `${p.name}==${p.version}` : `${p.name}@${p.version}`)) errs.push(`${at}: the command takes exactly the package's version`);
      }
    } else errs.push(`${at}: kind is "address" or "program"`);
    for (const k of ['source', 'docs']) if (e[k] !== undefined || shipped) if (!httpsUrl(e[k])) errs.push(`${at}: ${k} is an https address`);
    if (shipped) {
      if (!Array.isArray(e.domains) || !e.domains.length) errs.push(`${at}: domains names the vendor's own sites`);
      else for (const [k, u] of [['url', e.url], ['source', e.source], ['docs', e.docs]]) if (u && !onDomains(u, e.domains)) errs.push(`${at}: ${k} is not on the vendor's own site`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.reviewed || ''))) errs.push(`${at}: reviewed is the day it was confirmed (YYYY-MM-DD)`);
    }
    if (!['none', 'key', 'signin'].includes(e.needs)) errs.push(`${at}: needs is "none", "key" or "signin"`);
    if (!Array.isArray(e.secrets)) errs.push(`${at}: secrets is a list (empty when it needs nothing)`);
    else {
      for (const s of e.secrets) {
        const ok = s && typeof s.name === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(s.name) && typeof s.label === 'string' && s.label.length <= 120
          && ((typeof s.header === 'string' && /^[A-Za-z0-9-]{1,60}$/.test(s.header) && e.kind === 'address') || (typeof s.env === 'string' && /^[A-Z_][A-Z0-9_]{0,63}$/.test(s.env) && e.kind === 'program'))
          && (s.where === undefined || httpsUrl(s.where));
        if (!ok) errs.push(`${at}: a secret has a name, a label and a header (an address) or an env name (a program)`);
      }
      if (e.needs === 'key' && !e.secrets.length) errs.push(`${at}: it needs a key, so it names one secret`);
    }
    if (e.scope !== 'all' && e.scope !== 'project') errs.push(`${at}: scope is "all" or "project"`);
    if (!Array.isArray(e.signals)) errs.push(`${at}: signals is a list (empty: found by search)`);
    else for (const s of e.signals) if (!validConnectorSignal(s)) errs.push(`${at}: the signal "${s}" is not one Hoprig reads`);
    for (const k of ['requires', 'caution']) if (e[k] !== undefined && (typeof e[k] !== 'string' || e[k].length > 300)) errs.push(`${at}: ${k} is one sentence`);
  }
  return errs;
}

let shipped = null;
/** The shipped catalog, checked once (a broken one is a fault of this repository: it throws). */
export function loadCatalog() {
  if (shipped) return shipped;
  const cat = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const errs = validateCatalog(cat, { shipped: true });
  if (errs.length) throw new Error(`the connector catalog is broken: ${errs.join('; ')}`);
  shipped = cat;
  return cat;
}

/** Where the person's own list is: the AI brain's, else the config folder's. */
export function yoursFile(o = {}) {
  const brain = o.brain === undefined ? brainDir() : o.brain;
  if (brain && fs.existsSync(brain)) return path.join(brain, 'connectors', 'catalog.json');
  return path.join(o.config || configDir(), 'connectors', 'catalog.json');
}

/** The person's own list: { file, entries, note } — never a throw; a broken file is one sentence in `note`. */
export function loadYours(o = {}) {
  const file = yoursFile(o);
  let text;
  try {
    const st = fs.statSync(file);
    if (st.size > MAX_YOURS) return { file, entries: [], note: 'Your own list could not be read: it is larger than 1 MB' };
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { file, entries: [], note: e.code === 'ENOENT' ? null : 'Your own list could not be read: the file cannot be opened' };
  }
  let cat;
  try {
    cat = JSON.parse(text);
  } catch (e) {
    return { file, entries: [], note: `Your own list could not be read: it is not JSON (${String(e.message).slice(0, 120)})` };
  }
  const errs = validateCatalog(cat);
  if (errs.length) return { file, entries: [], note: `Your own list could not be read: ${errs[0]}${errs.length > 1 ? ` (and ${errs.length - 1} more)` : ''}` };
  return { file, entries: cat.entries.map((e) => ({ ...e, yours: true })), note: null };
}
