#!/usr/bin/env node
// By hand, before a release (never in npm test: it uses the network): every entry of src/connectors/catalog.json
// looked at again. An address must answer at all (any HTTP status: a sign-in or a key is asked for later); a package
// must exist at its pinned version, and the newest version is printed so a reviewer can decide to move the pin; the
// source and docs pages must answer. It changes nothing; it prints one line per entry and exits 1 when one fails.
//
//   node tools/connectors-catalog-check.mjs
import { loadCatalog, validateCatalog } from '../src/connectors/catalog.mjs';

const LIMIT_MS = 15_000;
async function answers(url, method = 'GET') {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), LIMIT_MS);
  try {
    const r = await fetch(url, { method, signal: ac.signal, redirect: 'manual', headers: { accept: 'application/json, text/event-stream, text/html' } });
    return { ok: true, status: r.status };
  } catch (e) {
    return { ok: false, status: null, why: ac.signal.aborted ? 'no answer in 15 seconds' : String(e.cause?.code || e.message).slice(0, 80) };
  } finally {
    clearTimeout(t);
  }
}

async function packageLook(p) {
  const base = p.registry === 'npm' ? `https://registry.npmjs.org/${p.name.replace('/', '%2f')}` : `https://pypi.org/pypi/${encodeURIComponent(p.name)}/json`;
  const r = await fetch(base, { signal: AbortSignal.timeout(LIMIT_MS) }).catch(() => null);
  if (!r || !r.ok) return { ok: false, why: `the package ${p.name} was not found` };
  const d = await r.json();
  const versions = p.registry === 'npm' ? Object.keys(d.versions || {}) : Object.keys(d.releases || {});
  const latest = p.registry === 'npm' ? d['dist-tags'] && d['dist-tags'].latest : d.info && d.info.version;
  return versions.includes(p.version) ? { ok: true, latest } : { ok: false, why: `version ${p.version} of ${p.name} is not published` };
}

const cat = loadCatalog();
const errs = validateCatalog(cat, { shipped: true });
let bad = errs.length > 0;
for (const e of errs) console.log(`FAIL  ${e}`);
for (const e of cat.entries) {
  const notes = [];
  let ok = true;
  if (e.kind === 'address' && e.host === 'yours') notes.push('its address is the person\'s own panel');
  else if (e.kind === 'address') {
    const a = await answers(e.url, 'POST');
    if (!a.ok) {
      ok = false;
      notes.push(`the address did not answer (${a.why})`);
    } else notes.push(`address ${a.status}`);
  }
  if (e.package) {
    const p = await packageLook(e.package);
    if (!p.ok) {
      ok = false;
      notes.push(p.why);
    } else notes.push(`${e.package.name} ${e.package.version}${p.latest && p.latest !== e.package.version ? ` (newest ${p.latest})` : ' (the newest)'}`);
  }
  for (const k of ['source', 'docs']) {
    const a = await answers(e[k]);
    if (!a.ok || a.status >= 400) {
      ok = false;
      notes.push(`${k} ${a.status || a.why}`);
    }
  }
  if (!ok) bad = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${e.id.padEnd(11)} reviewed ${e.reviewed}: ${notes.join('; ')}`);
}
process.exit(bad ? 1 : 0);
