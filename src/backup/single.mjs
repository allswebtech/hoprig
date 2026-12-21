// Export and import of one kind of thing (docs/BACKUP.md): Work's tasks, the connectors, the providers, the skills, the
// settings. A plain JSON file { hoprig: 'export', kind, v: 1, made, home, items }, with no secret in it: a connector
// without its key, a provider without its key or sign-in, a skill by where it comes from. For sharing, or for moving one
// part; a whole computer goes in a backup.
//
// An import shows what it would do first (lookImport: new, already here, or changed) and changes only on a yes
// (applyImport). It never turns anything on unseen: a connector is listed with the program it starts or the address it
// calls, a provider asks for its key on its page, a skill is installed only through `hoprig skills add`, which shows its
// own review, and a task is added, never run.
import os from 'node:os';
import { loadConfig, saveConfig } from '../config.mjs';
import { SETTINGS_MOVE, settingsOf } from '../move/bundle.mjs';
import { rewriteHome } from '../move/place.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, code, details: { code } });

export const KINDS = Object.freeze(['tasks', 'connectors', 'providers', 'skills', 'settings']);
const ADDRESS_VARS = ['ANTHROPIC_BASE_URL', 'OPENAI_BASE_URL'];
const MAX_ITEMS = 5000;

/** An address without a sign-in, a query or a fragment in it, or null. */
function plainAddress(a) {
  try {
    const u = new URL(a);
    if (!/^https?:$/.test(u.protocol)) return null;
    return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return null;
  }
}

async function workFile(cfg) {
  const { resolvePlace } = await import('../work/place.mjs');
  return resolvePlace(cfg).file;
}

/** One kind of thing as an export document. `project`: only that project's tasks. */
export async function exportOne(kind, { cfg = loadConfig(), project = null, now = Date.now(), home = os.homedir() } = {}) {
  if (!KINDS.includes(kind)) throw fail(400, `what can be exported: ${KINDS.join(', ')}`, 'kind');
  let items = [];
  if (kind === 'settings') items = [settingsOf()];
  else if (kind === 'providers') {
    const { ownProfiles } = await import('../profiles.mjs');
    items = ownProfiles().map((p) => {
      const v = ADDRESS_VARS.find((k) => p.env && p.env[k]);
      const address = v ? plainAddress(p.env[v]) : null;
      return { name: p.name, label: p.label, kind: p.kind, ...(p.models ? { models: p.models } : {}), api: p.api, tools: p.tools, ...(p.billing ? { billing: p.billing } : {}), ...(address ? { address, via: v } : {}) };
    });
  } else if (kind === 'connectors') {
    const { listDefs } = await import('../connectors/store.mjs');
    const { maskArgs } = await import('../connectors/outside.mjs');
    items = listDefs().map((d) => {
      const { added: _a, off: _o, ...rest } = d;
      return { ...rest, ...(d.kind === 'program' ? { args: maskArgs(d.args) } : { url: plainAddress(d.url) || d.url.split('?')[0] }) };
    });
  } else if (kind === 'tasks') {
    const { readDoc } = await import('../work/store.mjs');
    const { doc } = readDoc(await workFile(cfg));
    items = (Array.isArray(doc && doc.items) ? doc.items : []).filter((x) => x && typeof x === 'object' && (!project || x.project === project)).map((x) => {
      const { runs: _r, ...rest } = x;
      return rest;
    });
  } else if (kind === 'skills') {
    const hub = await import('../skillhub/hub.mjs');
    items = hub.installed({}).skills.filter((s) => s.managed && s.source && s.source.type !== 'bundled' && !s.builtIn).map((s) => ({ name: s.name, source: { ...(s.source.catalogId ? { catalogId: s.source.catalogId } : {}), ...(s.source.repo ? { repo: s.source.repo } : {}), ...(s.source.url ? { url: s.source.url } : {}), ...(s.source.path ? { path: s.source.path } : {}), ...(s.source.commit ? { commit: s.source.commit } : {}) } }));
  }
  return { hoprig: 'export', kind, v: 1, made: now, home, items };
}

/** The document of an export file, checked. Throws 400 when it is not one. */
export function readExport(text) {
  let d;
  try {
    d = typeof text === 'string' ? JSON.parse(text) : text;
  } catch {
    throw fail(400, 'this file is not an export of Hoprig', 'format');
  }
  if (!d || d.hoprig !== 'export' || !KINDS.includes(d.kind) || !Array.isArray(d.items)) throw fail(400, 'this file is not an export of Hoprig', 'format');
  if (d.v !== 1) throw fail(400, 'this export was made by a newer Hoprig: update Hoprig, then import it', 'version');
  if (d.items.length > MAX_ITEMS) throw fail(400, `an export holds at most ${MAX_ITEMS} things`, 'format');
  return d;
}

/** The skill's `hoprig skills add` words: its catalog id, or owner/repo/path. */
const skillSpec = (s) => (s.source && s.source.catalogId) || (s.source && s.source.repo ? `${s.source.repo}${s.source.path ? `/${s.source.path}` : ''}` : (s.source && s.source.url) || s.name);
/** Items of a document rewritten from the home they were made in to this one. */
const homed = (d, home) => (typeof d.home === 'string' && d.home ? JSON.parse(rewriteHome(JSON.stringify(d.items), d.home, home)) : d.items);

/**
 * What an import would do: { kind, rows: [{ name, state: 'new' | 'here' | 'changes', what }] }. Writes nothing.
 */
export async function lookImport(doc, { cfg = loadConfig(), home = os.homedir() } = {}) {
  const d = readExport(doc);
  const items = homed(d, home);
  const rows = [];
  if (d.kind === 'settings') {
    const mine = settingsOf();
    const theirs = items[0] && typeof items[0] === 'object' ? items[0] : {};
    for (const k of Object.keys(theirs).filter((x) => SETTINGS_MOVE.includes(x))) rows.push({ name: k, state: JSON.stringify(mine[k]) === JSON.stringify(theirs[k]) ? 'here' : mine[k] === undefined ? 'new' : 'changes', what: 'a setting' });
  } else if (d.kind === 'providers') {
    const { readOwnProfile, validName } = await import('../profiles.mjs');
    for (const p of items) {
      if (!p || !validName(p.name)) continue;
      rows.push({ name: p.name, state: readOwnProfile(p.name) ? 'here' : 'new', what: `${p.label || p.name}${p.address ? `, ${p.address}` : ''}: its key or sign-in is asked for on its page` });
    }
  } else if (d.kind === 'connectors') {
    const { cleanDef, getDef } = await import('../connectors/store.mjs');
    for (const c of items) {
      const def = cleanDef(c);
      if (!def) continue;
      rows.push({ name: def.name, state: getDef(def.name) ? 'here' : 'new', what: def.kind === 'program' ? `starts ${[def.command, ...def.args].join(' ')}` : `calls ${def.url}` });
    }
  } else if (d.kind === 'tasks') {
    const { readDoc } = await import('../work/store.mjs');
    const { doc: mine } = readDoc(await workFile(cfg));
    const have = new Map((Array.isArray(mine && mine.items) ? mine.items : []).filter((x) => x && x.id).map((x) => [x.id, x]));
    for (const t of items) {
      if (!t || typeof t.title !== 'string') continue;
      const h = have.get(t.id);
      rows.push({ name: t.title, state: !h ? 'new' : JSON.stringify({ ...h, runs: undefined }) === JSON.stringify({ ...t, runs: undefined }) ? 'here' : 'changes', what: t.project ? `a task of ${t.project}` : 'a task' });
    }
  } else if (d.kind === 'skills') {
    const hub = await import('../skillhub/hub.mjs');
    const have = new Set(hub.installed({}).skills.map((s) => s.name));
    for (const s of items) if (s && typeof s.name === 'string') rows.push({ name: s.name, state: have.has(s.name) ? 'here' : 'new', what: `hoprig skills add ${skillSpec(s)}` });
  }
  return { kind: d.kind, rows };
}

/**
 * The import, on the owner's yes. → { kind, added: [names], kept: [names already here], commands: [lines to run] }.
 * What is already here is never replaced, except settings, which are what the owner chose to import.
 */
export async function applyImport(doc, { cfg = loadConfig(), home = os.homedir(), now = Date.now() } = {}) {
  const d = readExport(doc);
  const items = homed(d, home);
  const added = [];
  const kept = [];
  const commands = [];
  if (d.kind === 'settings') {
    const theirs = items[0] && typeof items[0] === 'object' ? items[0] : {};
    const patch = Object.fromEntries(Object.entries(theirs).filter(([k]) => SETTINGS_MOVE.includes(k)));
    saveConfig(patch);
    added.push(...Object.keys(patch));
  } else if (d.kind === 'providers') {
    const { readOwnProfile, validName, writeProfile } = await import('../profiles.mjs');
    for (const p of items) {
      if (!p || !validName(p.name)) continue;
      if (readOwnProfile(p.name)) {
        kept.push(p.name);
        continue;
      }
      const address = p.address ? plainAddress(p.address) : null;
      const via = ADDRESS_VARS.includes(p.via) ? p.via : 'ANTHROPIC_BASE_URL';
      writeProfile(p.name, { label: String(p.label || '').slice(0, 80), models: typeof p.models === 'string' ? p.models : '', api: Array.isArray(p.api) ? p.api : [], tools: Array.isArray(p.tools) ? p.tools : [], billing: p.billing || '', signin: p.kind === 'subscription' ? 'claude' : p.kind === 'chatgpt' ? 'codex' : '', env: address ? { [via]: address } : {} });
      added.push(p.name);
    }
  } else if (d.kind === 'connectors') {
    const { addDef, cleanDef, getDef } = await import('../connectors/store.mjs');
    for (const c of items) {
      const def = cleanDef(c);
      if (!def) continue;
      if (getDef(def.name)) kept.push(def.name);
      else {
        addDef({ ...def, source: { ...def.source, how: 'import' } }, now);
        added.push(def.name);
      }
    }
  } else if (d.kind === 'tasks') {
    const { changeDoc } = await import('../work/store.mjs');
    const { insertItem, makeId, todayIn } = await import('../work/model.mjs');
    await changeDoc(await workFile(cfg), (doc) => {
      if (!Array.isArray(doc.items)) doc.items = [];
      const today = todayIn('', new Date(now));
      for (const t of items) {
        if (!t || typeof t !== 'object' || typeof t.title !== 'string') continue;
        const h = doc.items.find((x) => x && x.id === t.id);
        if (h && JSON.stringify({ ...h, runs: undefined }) === JSON.stringify({ ...t, runs: undefined })) {
          kept.push(t.title);
          continue;
        }
        const { runs: _r, ...item } = t;
        // added, never run: a time to run by itself stays on the computer it was set on
        if (item.work && typeof item.work === 'object') {
          const { runAt: _t, ...work } = item.work;
          if (Object.keys(work).length) item.work = work;
          else delete item.work;
        }
        if (!item.id || h) item.id = makeId(t.title, doc.items, today);
        insertItem(doc.items, item);
        added.push(t.title);
      }
    });
  } else if (d.kind === 'skills') {
    const hub = await import('../skillhub/hub.mjs');
    const have = new Set(hub.installed({}).skills.map((s) => s.name));
    for (const s of items) {
      if (!s || typeof s.name !== 'string') continue;
      if (have.has(s.name)) kept.push(s.name);
      else commands.push(`hoprig skills add ${skillSpec(s)}`);
    }
  }
  return { kind: d.kind, added, kept, commands };
}
