// The built-in catalog (catalog.json): skills that were opened and read before they were listed, each pinned to
// the commit that was read. It drives `suggest` (no AI: signals from the project's manifests) and lets
// `add <id> --yes` skip the prompt, because that exact commit was reviewed already.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeRel } from './scan.mjs';
import { signalEvidence, validSignal } from './detect.mjs';

const FILE = fileURLToPath(new URL('./catalog.json', import.meta.url));
/** The package's own folder: a bundled entry's `bundled` path is relative to it. */
export const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const packageVersion = () => JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;
/** The folder of a bundled entry inside this package. */
export const bundledDir = (e) => path.join(PACKAGE_ROOT, e.bundled);

/** Problems with a catalog object, as plain sentences; [] when it is complete and well-formed. */
export function validateCatalog(cat) {
  const errs = [];
  if (!cat || cat.version !== 1 || !Array.isArray(cat.entries)) return ['catalog: version 1 with an entries array'];
  const ids = new Set();
  for (const [i, e] of cat.entries.entries()) {
    const at = `entry ${i} (${e && e.id})`;
    if (!e || typeof e !== 'object') {
      errs.push(`${at}: not an object`);
      continue;
    }
    if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(e.id || '')) errs.push(`${at}: id must be lower-case letters, digits and hyphens`);
    if (ids.has(e.id)) errs.push(`${at}: duplicate id`);
    ids.add(e.id);
    if (!/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/.test(e.skill || '') || /--/.test(e.skill)) errs.push(`${at}: skill must be the SKILL.md name (a-z, 0-9, single hyphens)`);
    if (typeof e.for !== 'string' || e.for.length < 10 || e.for.length > 240) errs.push(`${at}: "for" is one sentence (10–240 characters)`);
    if (e.bundled !== undefined) {
      // Shipped inside this package: no repository, no commit; the installed package is its integrity.
      if (e.repo !== undefined || e.commit !== undefined || e.path !== undefined) errs.push(`${at}: a bundled entry has no repo, path or commit`);
      if (!safeRel(e.bundled || '') || !fs.existsSync(path.join(PACKAGE_ROOT, e.bundled, 'SKILL.md'))) errs.push(`${at}: bundled must be a folder of this package with a SKILL.md`);
      // A copy of another repository's skill at a reviewed tag (builtin.mjs pinProblems checks the copy against it).
      const f = e.from;
      if (f !== undefined && (!f || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(f.repo || '') || !safeRel(f.path || '') || !/^v?\d+\.\d+\.\d+$/.test(f.tag || '') || ![f.commit, f.tree, f.license].every((x) => /^[0-9a-f]{40}$/.test(x || '')))) {
        errs.push(`${at}: from: repo, path, tag, and the full commit, tree and license ids`);
      }
    } else {
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(e.repo || '')) errs.push(`${at}: repo is owner/repo on GitHub`);
      if (e.path !== '' && !safeRel(e.path)) errs.push(`${at}: path must be relative inside the repository`);
      if (!/^[0-9a-f]{40}$/.test(e.commit || '')) errs.push(`${at}: commit must be a full 40-hex commit id`);
    }
    // A Hoprig skill's companions: catalog skills it reads and uses when they are installed, by use case
    // ({ "<use case>": [ids] }; checked below, once every id is known). Hoprig's skill holds the method; each companion
    // keeps its own updates (`hoprig skills update`; tools/catalog-upstream.mjs before a release).
    const cm = e.companions;
    if (cm !== undefined) {
      const ok = e.bundled && cm && typeof cm === 'object' && !Array.isArray(cm) && Object.keys(cm).length
        && Object.entries(cm).every(([k, v]) => /^[a-z][a-z0-9-]{1,31}$/.test(k) && Array.isArray(v) && v.length && new Set(v).size === v.length);
      if (!ok) errs.push(`${at}: companions is { "<use case>": [catalog ids, each once] } on a bundled entry`);
    }
    // `scripts: true`: the skill folder at its pin holds files that can be run (read from the folder at review time).
    if (e.scripts !== undefined && (e.scripts !== true || e.bundled !== undefined)) errs.push(`${at}: scripts is true or left out, on a GitHub entry`);
    if (e.scope !== undefined && e.scope !== 'user' && e.scope !== 'project') errs.push(`${at}: scope is "user" or "project"`);
    // Built in: bundled; for you (scope "user"), put into your skills folder by default, or for projects (scope
    // "project"), shown only where its signal holds (builtin.mjs giveBuiltIns, fit.mjs).
    if (e.builtIn !== undefined && e.builtIn !== true) errs.push(`${at}: builtIn is true or left out`);
    else if (e.builtIn && (!e.bundled || (e.scope !== 'user' && e.scope !== 'project'))) errs.push(`${at}: a built-in entry is bundled, for you or for projects (scope "user" or "project")`);
    if (typeof e.license !== 'string' || !e.license.trim()) errs.push(`${at}: license is required`);
    if (!Array.isArray(e.signals) || !e.signals.length) errs.push(`${at}: at least one signal`);
    else for (const s of e.signals) if (!validSignal(s)) errs.push(`${at}: bad signal "${s}"`);
    if (e.tool !== undefined) {
      const t = e.tool;
      if (!t || !/^[a-z0-9-]+$/.test(t.id || '') || !/^[A-Za-z0-9._-]+$/.test(t.bin || '') || !/^(@[a-z0-9-]+\/)?[a-z0-9._-]+$/.test(t.npm || '') || !Array.isArray(t.versionArgs)) errs.push(`${at}: tool needs id, bin, npm and versionArgs`);
    }
  }
  const byId = new Map(cat.entries.filter((e) => e && typeof e === 'object').map((e) => [e.id, e]));
  for (const e of cat.entries) {
    if (!e || !e.companions || typeof e.companions !== 'object') continue;
    for (const ids of Object.values(e.companions)) {
      for (const c of Array.isArray(ids) ? ids : []) {
        const o = byId.get(c);
        if (!o || o.bundled !== undefined) errs.push(`entry ${e.id}: companion "${c}" is not a GitHub entry of this catalog`);
      }
    }
  }
  // The signal "kit": offered only through the kit, so it must be a companion there (else nothing ever offers it).
  const used = new Set(cat.entries.flatMap((e) => (e && e.companions && typeof e.companions === 'object' ? Object.values(e.companions).flat() : [])));
  for (const e of cat.entries) {
    if (e && Array.isArray(e.signals) && e.signals.includes('kit') && (e.bundled !== undefined || !used.has(e.id))) errs.push(`entry ${e.id}: the signal "kit" is for a GitHub entry that is a companion of a bundled skill`);
  }
  return errs;
}

/** Where a catalog entry is a companion: "<bundled id>:<use case>" for each use case that names it. */
export const companionOf = (id) => loadCatalog().entries.flatMap((e) => Object.entries(e.companions || {}).filter(([, ids]) => ids.includes(id)).map(([use]) => `${e.id}:${use}`));

let cached = null;
/** The catalog, validated once (a broken catalog is a bug in this repository: it throws). */
export function loadCatalog() {
  if (cached) return cached;
  const cat = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const errs = validateCatalog(cat);
  if (errs.length) throw new Error(`skill catalog: ${errs.join('; ')}`);
  cached = cat;
  return cat;
}

export const catalogEntry = (id) => loadCatalog().entries.find((e) => e.id === id) || null;

/** Entries matching some words (id, skill name, purpose, repository, signals), best first. */
export function searchCatalog(words) {
  const terms = String(words || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const scored = loadCatalog().entries.map((e) => {
    // A word in the name or purpose counts more than one in a signal.
    const text = [e.id, e.skill, e.for, e.repo || 'hoprig'].join(' ').toLowerCase();
    const main = `${text} ${text.replace(/\./g, '')}`; // "Next.js" also matches "nextjs"
    const sig = e.signals.join(' ').toLowerCase();
    return { e, score: terms.reduce((n, t) => n + (main.includes(t) ? 2 : sig.includes(t) ? 1 : 0), 0) };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).map((s) => s.e);
}

/** The catalog entries a detected project calls for, each with its reasons, strongest first. */
export function suggestFor(project) {
  const out = [];
  for (const e of loadCatalog().entries) {
    const why = [];
    for (const s of e.signals) {
      const ev = signalEvidence(project, s);
      // Two stacks seen from one file ("a web app", "a server", both from next in package.json): the first says it.
      const file = ev && /\(([^()]+)\)$/.exec(ev);
      if (ev && !why.includes(ev) && !(file && why.some((w) => w.endsWith(`(${file[1]})`)))) why.push(ev);
    }
    if (why.length) {
      const strong = e.signals.some((s) => !s.startsWith('stack:') && s !== 'always' && signalEvidence(project, s));
      // A bundled entry comes first: it is the one skill every project gets offered; Hoprig's own skill before the rest.
      out.push({ entry: e, why, score: e.bundled ? (e.id === 'hoprig' ? 1001 : 1000) : why.length + (strong ? 3 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
}
