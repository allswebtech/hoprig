// The review card (D6): what the owner sees before anything is added, whatever the source (the catalog, his own
// list, the public registry, an address or a command he typed, a pasted config, one the tools hold, a copy from
// another computer). Building a card runs nothing and reads nothing from the network.
//
// Two forms of one card. The KEPT card (reviews.mjs, builder A's add takes it by the review's id and its number,
// exactly as shown): { def: { kind, command, args } | { kind, url, transport }, secrets, signin, title, for, source:
// { how, package, version, repo, reviewed }, name, found? }. The PAGE's card, as web/connectoradd.js reads it: { name,
// title, for, kind, runs: { command } | { address } (a key masked), host, plain (an http address that is not this
// computer), local, package: { registry, name, version, repo } | null, pinned, source: { how, repo, docs, reviewed },
// needs, secrets: [{ name, label, where, optional, found }], scope, requires, caution, reviewed (true only for the
// shipped catalog), taken (set by the route: the name, when Claude Code holds it already) }. A key found in a pasted
// config stays with the kept card (`found`, for Add) and is never sent back to the page: its field says it was found.
// A panel's one-time code (needs "code", pair.mjs) stays with the kept card too (`pair`: { origin, door, code }), for
// Add to trade; the page's card says only `pair: true`. `authors` and `panel` come from the catalog entry; `several`
// (the entry's id, kept: Add titles each account by its name) and `terms` (the line at a second account) from
// accounts.mjs, the page's card saying `several: true`.
import { HOW, NAME_RE } from './model.mjs';
import { maskAddress, maskArgs, packageOf } from './outside.mjs';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const PLACEHOLDER = /^\$\{[^}]*\}$|^\{env:[^}]*\}$|^\{\{[^}]*\}\}$|^\{file:[^}]*\}$|^<[^>]*>$/;

/** A name of the form every tool's name takes (a-z, 0-9, hyphen, 32 at most) made from any text; '' when none can be. */
export function nameFrom(text) {
  let s = String(text || '').toLowerCase().replace(/^@[^/]+\//, '').replace(/\.(m?js|py|exe|cmd)$/, '');
  s = s.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  s = s.replace(/^(mcp-server-|server-|mcp-)/, '').replace(/(-mcp-server|-server-mcp|-mcp)$/, '');
  s = s.slice(0, 32).replace(/-+$/g, '');
  return NAME_RE.test(s) ? s : '';
}

/** The name an address suggests: its last path part when it says something, else its host's own label. */
export function nameOfAddress(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop() || '';
    if (last && !/^(mcp|sse|v\d+|api)$/i.test(last)) {
      const n = nameFrom(last);
      if (n) return n;
    }
    // An address on a number (127.0.0.1, [::1]) says nothing of what it is: he names it on the card.
    if (/^[\d.]+$/.test(u.hostname) || u.hostname.startsWith('[')) return 'connector';
    const labels = u.hostname.split('.').filter((l) => !/^(mcp|api|www|bindings)$/i.test(l));
    return nameFrom(labels.length > 1 ? labels[labels.length - 2] : labels[0] || '') || 'connector';
  } catch {
    return 'connector';
  }
}

/** The name a program suggests: its package's, else its program's. */
export function nameOfProgram(command, args) {
  const pkg = packageOf({ kind: 'program', command, args });
  if (pkg) return nameFrom(pkg.name) || 'connector';
  // Its script is the first word that is a file (node ./tickets-server.mjs --note out.jsonl): not an argument's file.
  const file = args.find((a) => !a.startsWith('-') && /[./\\]/.test(a));
  const base = (file || command).split(/[\\/]/).pop();
  return nameFrom(base) || 'connector';
}

/** Variables that change how a program starts or what it loads: never taken as a key (shown, with their values). */
export const RUN_VARS = /^(PATH|NODE_OPTIONS|NODE_PATH|LD_[A-Z_]+|DYLD_[A-Z_]+|PYTHONPATH|PYTHONSTARTUP|PYTHONHOME|BASH_ENV|ENV|PERL5OPT|PERL5LIB|RUBYOPT|RUBYLIB|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|GIT_[A-Z_]+|HOME|SHELL)$/;
const quoteWord = (w) => (/^[A-Za-z0-9@%+=:,./_•-]+$/.test(w) ? w : JSON.stringify(w));
const slug = (k) => String(k).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 32) || 'key';
const real = (v) => typeof v === 'string' && v.trim() !== '' && !PLACEHOLDER.test(v.trim());

/**
 * One card from a raw definition `raw` ({ kind, command, args, env, url, transport, headers }, as the tools write
 * them) and what is known about it (`meta`: how, title, for, source, docs, reviewed, needs, secrets, scope, requires,
 * caution, name, project, keys). → { card: the page's, kept: builder A's }.
 */
export function cardOf(raw, meta = {}) {
  const kind = raw.kind === 'address' ? 'address' : 'program';
  const how = HOW.includes(meta.how) ? meta.how : 'typed';
  const found = {};
  const secrets = [];
  if (Array.isArray(meta.secrets) && meta.secrets.length) {
    for (const s of meta.secrets) secrets.push({ name: s.name, label: s.label, where: s.where || null, ...(s.header ? { header: s.header, prefix: s.prefix || '' } : { env: s.env }) });
  } else if (kind === 'address') {
    for (const [h, v] of Object.entries(raw.headers || {})) {
      const prefix = /^Bearer\s/i.test(String(v)) ? 'Bearer ' : '';
      const s = { name: slug(h), label: h, where: null, header: h, prefix };
      secrets.push(s);
      const value = String(v).slice(prefix.length);
      if (real(value)) found[s.name] = value;
    }
  } else {
    for (const [e, v] of Object.entries(raw.env || {})) {
      if (RUN_VARS.test(e)) continue; // it changes how the program runs: shown with its value below, never a hidden key
      const s = { name: slug(e), label: e, where: null, env: e };
      secrets.push(s);
      if (real(v)) found[s.name] = String(v);
    }
  }
  for (const s of Array.isArray(meta.keys) ? meta.keys : []) {
    if (!secrets.some((x) => x.name === s.name)) secrets.push(s);
    if (real(s.value)) found[s.name] = s.value;
  }
  if (meta.optionalKey && kind === 'address' && !secrets.length) secrets.push({ name: 'key', label: 'Its key, if it needs one', where: null, header: 'Authorization', prefix: 'Bearer ', optional: true });
  const name = meta.name && NAME_RE.test(meta.name) ? meta.name : kind === 'address' ? nameOfAddress(raw.url) : nameOfProgram(raw.command, raw.args || []);
  // Variables that change how a program runs (NODE_OPTIONS, LD_PRELOAD, PATH…): kept with the definition as given, and
  // shown on the card with their values, so they take the same yes as the command.
  const vars = kind === 'program' ? Object.fromEntries(Object.entries(raw.env || {}).filter(([e, v]) => RUN_VARS.test(e) && typeof v === 'string').sort(([a], [b]) => (a < b ? -1 : 1))) : {};
  const def = kind === 'address' ? { kind, url: raw.url, transport: raw.transport === 'sse' ? 'sse' : 'http' } : { kind, command: raw.command, args: [...(raw.args || [])], ...(Object.keys(vars).length ? { vars } : {}) };
  let host = null;
  let plainHttp = false;
  let local = false;
  if (kind === 'address') {
    try {
      const u = new URL(raw.url);
      host = u.host;
      local = LOOPBACK.has(u.hostname);
      plainHttp = u.protocol === 'http:' && !local;
    } catch {
      /* checked before a card is made */
    }
  }
  const pkg = kind === 'program' ? meta.package || packageOf(def) : null;
  const needs = ['none', 'key', 'signin', 'code'].includes(meta.needs) ? meta.needs : secrets.some((s) => !s.optional) ? 'key' : 'none';
  const source = { how, package: pkg ? pkg.name : null, version: pkg ? pkg.version || null : null, repo: meta.source || null, reviewed: meta.reviewed || null };
  const kept = { def, secrets: secrets.map((s) => ({ name: s.name, label: s.label, where: s.where || null, ...(s.header ? { header: s.header, prefix: s.prefix || '' } : { env: s.env }), ...(s.optional ? { optional: true } : {}) })), signin: needs === 'signin', title: String(meta.title || name).slice(0, 80), for: meta.for ? String(meta.for).slice(0, 300) : '', source, name, ...(Object.keys(found).length ? { found } : {}),
    ...(meta.pair ? { pair: meta.pair } : {}), ...(meta.panel ? { panel: meta.panel } : {}), ...(meta.several ? { several: meta.several } : {}) };
  const card = {
    name, title: String(meta.title || name).slice(0, 80), for: meta.for ? String(meta.for).slice(0, 300) : null, kind,
    runs: kind === 'address' ? { address: maskAddress(raw.url) } : { command: [raw.command, ...maskArgs(raw.args || [])].map(quoteWord).join(' ') },
    host, plain: plainHttp, local, transport: def.transport || null,
    package: pkg ? { registry: pkg.registry, name: pkg.name, version: pkg.version || null, repo: meta.source || null } : null,
    pinned: !!(pkg && pkg.version),
    source: { how, repo: meta.source || null, docs: meta.docs || null, reviewed: meta.reviewed || null },
    needs,
    secrets: secrets.map((s) => ({ name: s.name, label: s.label, where: s.where || null, optional: s.optional === true, found: s.name in found })),
    scope: meta.scope === 'project' && meta.project ? 'project' : 'all',
    requires: meta.requires || null, caution: meta.caution || null, reviewed: how === 'catalog', taken: null,
    // An argument that looks like a key is kept as typed (Hoprig's list), masked wherever it is shown: the card says so.
    vars: Object.entries(vars).map(([name, value]) => ({ name, value })),
    argKept: kind === 'program' && maskArgs(raw.args || []).some((a, i) => a !== String((raw.args || [])[i])),
    ...(meta.pair ? { pair: true } : {}), ...(meta.authors === true ? { authors: true } : {}), ...(meta.ownHost ? { ownHost: true } : {}),
    ...(meta.several ? { several: true } : {}), ...(typeof meta.terms === 'string' ? { terms: meta.terms.slice(0, 300) } : {}),
  };
  return { card, kept };
}
