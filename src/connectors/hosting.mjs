// The Hosting block of a project's page (HG6): which panel this project is linked with, its site there, whether the
// site is live or a staging copy, and its last deploy. Read only where a panel connector of Hoprig's list is on for
// the project (a `panel` entry, catalog.mjs): with none, nothing is asked and nothing is shown. The panel is asked
// once a minute at most per project, with its own key, through one MCP tool call (list_projects; and test_copy list
// where a code's key lists no staging copy of its site); what it answers is data, cut to a few plain fields. Nothing of
// it reaches a chat.
//
//   GET /api/connectors/hosting?project=<dir> → { panels: [{ name, title, host, state, site, copies, sites }] }
//     state  'ok' | 'key' (no key kept) | 'renew' (its key ended) | 'unreached' (the panel did not answer)
//     site   { name, slug, domain, live, lastDeploy } | null (none of the panel's sites is this project's)
//     copies its staging copies, the same fields: the sites whose testCopyOf names its slug (SixPanel 1.6.0 and newer),
//            else, when the key lists none of them (a link code's key: the sites it made), what test_copy list names;
//            from a panel that says nothing of copies, the other sites of the same repository that are not live
//     sites  how many sites the key reaches
// A site is this project's when its repository is one of the project's git remotes, else when its domain is one of
// the project's sixpanel.json domains, else when the key reaches only one site.
import fs from 'node:fs';
import path from 'node:path';
import { callTool, plain } from './client.mjs';
import { renewDue } from './pair.mjs';
import { readProject } from './signals.mjs';

export const EVERY_MS = 60_000;
const MAX_PANELS = 3;
const MAX_SITES = 500;
const cache = new Map(); // `${project}\0${name}` → { at, answer }

/** A repository address → "host/owner/repo", lower case, without .git: https, ssh:// and git@host:owner/repo. */
export function repoKey(url) {
  const u = String(url || '').trim();
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):(?!\/)(.+)$/.exec(u);
  let host;
  let p;
  if (scp) [host, p] = [scp[1], scp[2]];
  else {
    try {
      const x = new URL(u);
      [host, p] = [x.hostname, x.pathname];
    } catch {
      return null;
    }
  }
  const parts = p.replace(/\.git\/?$/, '').split('/').filter(Boolean);
  return host && parts.length >= 2 ? `${host}/${parts.slice(-2).join('/')}`.toLowerCase() : null;
}

/** What the project says of itself: its remotes (repoKey) and the domains in its sixpanel.json files. */
export function projectSigns(dir) {
  const p = readProject(dir);
  const repos = new Set();
  const domains = new Set();
  for (const r of p.roots) {
    try {
      const f = path.join(r.abs, '.git', 'config');
      if (fs.statSync(f).size <= 256 * 1024) for (const m of fs.readFileSync(f, 'utf8').matchAll(/^\s*url\s*=\s*(\S+)\s*$/gm)) if (repoKey(m[1])) repos.add(repoKey(m[1]));
    } catch {
      /* no repository here */
    }
    try {
      const f = path.join(r.abs, 'sixpanel.json');
      if (fs.statSync(f).size <= 256 * 1024) {
        const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        for (const d of Array.isArray(j.domains) ? j.domains : []) if (d && typeof d.name === 'string') domains.add(d.name.toLowerCase());
      }
    } catch {
      /* none, or not JSON: no domain from it */
    }
  }
  return { repos, domains };
}

/** A release id of the panel ("20261104-060646", its UTC time) → "2026-11-04 06:46 UTC"; another text as it is; else null. */
export function deployWords(v) {
  if (v && typeof v === 'object') v = v.at || v.id || null;
  if (typeof v === 'number' && Number.isFinite(v)) return `${new Date(v).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  if (typeof v !== 'string' || !v) return null;
  const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)?/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]} UTC`;
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(v)) return `${v.slice(0, 16).replace('T', ' ')} UTC`;
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v)) return v.slice(0, 16).replace('T', ' ');
  return plain(v, 40);
}

/**
 * test_copy list's answer → the staging copies of `slug`, in the block's fields. A key a link code gave reaches the
 * websites it made, and SixPanel 1.6.0's list_projects lists only those, never their staging copies; this list names them.
 */
export function copiesOf(v, slug) {
  const want = String(slug || '').toLowerCase();
  const host = (u) => {
    try {
      return plain(new URL(u).host, 120);
    } catch {
      return null;
    }
  };
  return (Array.isArray(v && v.copies) ? v.copies : []).slice(0, MAX_SITES)
    .filter((c) => c && typeof c.slug === 'string' && typeof c.copyOf === 'string' && c.copyOf.toLowerCase() === want)
    .map((c) => ({ name: plain(c.name || c.slug, 80), slug: plain(c.slug, 80), domain: typeof c.url === 'string' ? host(c.url) : null, live: false, lastDeploy: null }));
}

/** The text of a tool's result → its JSON object (a fence the panel puts around it is taken off), or null. */
export function resultJson(result) {
  const text = (Array.isArray(result && result.content) ? result.content : []).filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const v = JSON.parse(text.slice(a, b + 1));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/**
 * list_projects' answer → the sites, each { name, slug, domain, domains, live, repo, lastDeploy }, as plain data, and
 * copyOf (the slug of the site it is a staging copy of, or null) when the panel says it (its testCopyOf field).
 */
export function sitesOf(v) {
  const out = [];
  const one = (s, lastDeploy) => {
    if (!s || typeof s !== 'object' || typeof s.slug !== 'string') return;
    const domains = [s.primaryDomain, ...(Array.isArray(s.domains) ? s.domains : [])].filter((d) => typeof d === 'string').map((d) => d.split(' ')[0].toLowerCase());
    out.push({ name: plain(s.name || s.slug, 80), slug: plain(s.slug, 80), domain: typeof s.primaryDomain === 'string' ? plain(s.primaryDomain, 120) : null, domains, live: s.live === true, repo: repoKey(s.source && s.source.repo), lastDeploy: deployWords(lastDeploy),
      ...('testCopyOf' in s ? { copyOf: typeof s.testCopyOf === 'string' && s.testCopyOf ? s.testCopyOf.toLowerCase() : null } : {}) });
  };
  for (const s of (Array.isArray(v && v.websites) ? v.websites : []).slice(0, MAX_SITES)) one(s, s && s.liveRelease);
  for (const s of (Array.isArray(v && v.sixammart) ? v.sixammart : []).slice(0, MAX_SITES)) one(s, s && s.lastDeploy);
  return out;
}

/**
 * The project's site among `sites`, and its staging copies: { site, copies }. A panel that names what each copy is of
 * (copyOf) is read as it says, and a copy is never the project's site; one that does not is guessed: the other sites
 * of the same repository that are not live.
 */
export function matchSite(sites, signs) {
  const shown = ({ name, slug, domain, live, lastDeploy }) => ({ name, slug, domain, live, lastDeploy });
  const told = sites.some((s) => s.copyOf !== undefined);
  const copiesOf = (site) => sites.filter((s) => s !== site && s.copyOf && s.copyOf === site.slug.toLowerCase()).map(shown);
  const answer = (site, guess) => ({ site: shown(site), copies: told ? copiesOf(site) : guess });
  const own = (list) => (told ? list.filter((s) => !s.copyOf) : list);
  const byRepo = sites.filter((s) => s.repo && signs.repos.has(s.repo));
  if (byRepo.length) {
    const mine = own(byRepo);
    const copy = !mine.length && told ? sites.find((s) => s.slug.toLowerCase() === byRepo[0].copyOf) : null;
    const site = mine.find((s) => s.live) || mine[0] || copy || byRepo[0];
    return answer(site, byRepo.filter((s) => s !== site && !s.live).map(shown));
  }
  const byDomain = own(sites).find((s) => s.domains.some((d) => signs.domains.has(d)));
  if (byDomain) return answer(byDomain, []);
  const alone = own(sites);
  return alone.length === 1 ? answer(alone[0], []) : { site: null, copies: [] };
}

/**
 * The block's panels for `project`. `o`: { defs (Hoprig's list), liveDef(d) (with its key in, feature.mjs), fetchImpl,
 * now, fresh (skip the minute's cache) }.
 */
export async function hostingOf(project, o) {
  const now = o.now || Date.now();
  const defs = (o.defs || []).filter((d) => d.panel && d.kind === 'address' && o.uses(d)).slice(0, MAX_PANELS);
  if (!defs.length) return { panels: [] };
  let signs = null;
  const panels = [];
  for (const d of defs) {
    const key = `${project}\0${d.name}`;
    const kept = cache.get(key);
    if (kept && !o.fresh && now - kept.at < EVERY_MS) {
      panels.push(kept.answer);
      continue;
    }
    const base = { name: d.name, title: d.title || d.name, host: new URL(d.url).host, state: 'ok', site: null, copies: [], sites: 0 };
    let answer;
    const live = o.liveDef(d);
    if (d.link && renewDue(d.link, now) === 'ended') answer = { ...base, state: 'renew' };
    else if (!live) answer = { ...base, state: 'key' };
    else {
      const r = await callTool(live, 'list_projects', {}, { fetchImpl: o.fetchImpl });
      const v = r.state === 'works' ? resultJson(r.result) : null;
      if (!v) answer = { ...base, state: r.state === 'key' ? 'key' : 'unreached' };
      else {
        signs ||= projectSigns(project);
        const sites = sitesOf(v);
        const found = matchSite(sites, signs);
        // A panel that names copies (testCopyOf) but lists none of this site's: its key may reach only what it made.
        if (found.site && !found.copies.length && sites.some((s) => s.copyOf !== undefined)) {
          const c = await callTool(live, 'test_copy', { action: 'list', project: found.site.slug }, { fetchImpl: o.fetchImpl });
          const list = c.state === 'works' && !(c.result && c.result.isError) ? resultJson(c.result) : null;
          if (list) found.copies = copiesOf(list, found.site.slug);
        }
        answer = { ...base, ...found, sites: sites.length };
      }
    }
    cache.set(key, { at: now, answer });
    panels.push(answer);
  }
  return { panels };
}

/** Forget what was read (a key replaced, a connector removed): the next look asks the panel again. */
export const forgetHosting = () => cache.clear();
