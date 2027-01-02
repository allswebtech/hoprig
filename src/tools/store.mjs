// What the Tools page knows: the catalog (catalog.json, data), whether this computer can run each tool, and what was
// added to it. An added tool lives in <toolsDir>/tools/<id>/ with installed.json; nothing else is kept of it. Reading
// all of this is a few small files: nothing is downloaded, started or imported here. The downloading is fetch.mjs,
// loaded only when Add is pressed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toolsDir } from '../paths.mjs';

export const CATALOG_FILE = new URL('./catalog.json', import.meta.url);

const ID_RE = /^[a-z][a-z0-9-]{0,30}$/;
const FILE_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,119}$/;
const PAGE_RE = /^[a-z][a-z0-9]{0,30}$/;
const MODULE_RE = /^[a-z][a-z0-9-]{0,30}\/[a-z][a-z0-9-]{0,30}\.mjs$/;

/** What is wrong with a catalog's tools: [] when clean. The catalog is Hoprig's own data; a test holds it to this. */
export function catalogProblems(tools) {
  const out = [];
  const ids = new Set();
  for (const t of tools) {
    const w = t.id || '(no id)';
    if (!ID_RE.test(t.id || '') || ids.has(t.id)) out.push(`${w}: the id is missing, not a plain name, or used twice`);
    ids.add(t.id);
    if (!t.title || !t.does) out.push(`${w}: title and does are needed`);
    if (!PAGE_RE.test(t.page || '')) out.push(`${w}: page is the name of a file in web/tools/ (letters and digits)`);
    if (t.module !== undefined && !MODULE_RE.test(t.module)) out.push(`${w}: module is "<folder>/<name>.mjs" under src/tools/`);
    if ((t.files?.length || t.setup) && !t.version) out.push(`${w}: a tool that is added needs a version`);
    if (t.setup && !t.module) out.push(`${w}: setup needs a module`);
    for (const f of t.files || []) {
      if (!FILE_RE.test(f.name || '') || f.name === 'installed.json') out.push(`${w}: a file needs a plain name`);
      if (!String(f.url || '').startsWith('https://')) out.push(`${w}: ${f.name}: the address is https`);
      if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) out.push(`${w}: ${f.name}: sha256 of 64 hex digits`);
      if (!Number.isInteger(f.size) || f.size <= 0) out.push(`${w}: ${f.name}: size in bytes`);
      if (f.unpack && (!['tar', 'zip'].includes(f.unpack.kind) || !FILE_RE.test(f.unpack.top || '') || !(f.unpack.most > 0))) out.push(`${w}: ${f.name}: unpack is { kind: "tar" or "zip", top, most }`);
    }
  }
  return out;
}

export function readCatalog(file = CATALOG_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).tools;
}

/** The files of `tool` for this computer: one with no `platform` or `arch` is for every computer. */
export const filesFor = (tool, sys = process) => (tool.files || []).filter((f) => (!f.platform || f.platform === sys.platform) && (!f.arch || f.arch === sys.arch));

/** Whether Add has anything to do for this tool. One without is ready as it is. */
export const needsAdd = (tool) => Boolean(tool.files?.length || tool.setup);

export const toolDir = (id) => path.join(toolsDir(), 'tools', id);

/** True when `name` is a program on PATH (looked for as a file, never started). */
export function onPath(name, { env = process.env, platform = process.platform } = {}) {
  const ends = platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  return String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean).some((dir) => ends.some((end) => {
    try {
      const file = path.join(dir, name + end);
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  }));
}

/**
 * Whether this computer can run `tool`: { ok: true } or { ok: false, why }. `needs`: platforms, arch (lists), commands
 * (programs on PATH), memoryMB (of the whole computer).
 */
export function canRun(tool, { platform = process.platform, arch = process.arch, memory = os.totalmem(), has = onPath } = {}) {
  const n = tool.needs || {};
  const no = (why) => ({ ok: false, why });
  if (n.platforms && !n.platforms.includes(platform)) return no('It does not run on this computer\'s system.');
  if (n.arch && !n.arch.includes(arch)) return no('It does not run on this computer\'s processor.');
  if (n.memoryMB && memory < n.memoryMB * 1048576) return no(`It needs ${Math.ceil(n.memoryMB / 1024)} GB of memory.`);
  if (tool.files?.length && !filesFor(tool, { platform, arch }).length) return no('There is no download of it for this computer.');
  const missing = (n.commands || []).filter((c) => !has(c));
  if (missing.length) return no(`Install ${missing.join(' and ')} on this computer first.`);
  return { ok: true };
}

/** What was added: { version, bytes } from the tool's installed.json, or null. */
export function installed(id) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(toolDir(id), 'installed.json'), 'utf8'));
    return { version: String(j.version), bytes: Number(j.bytes) || 0 };
  } catch {
    return null;
  }
}

/** Bytes of the files under `dir` (links not followed). */
export function sizeOf(dir) {
  let bytes = 0;
  let list = [];
  try {
    list = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) bytes += sizeOf(p);
    else if (e.isFile()) bytes += fs.statSync(p).size;
  }
  return bytes;
}

/** Delete what Add put here, and a staging folder an Add that was cut off left. → the bytes freed */
export function remove(id) {
  let bytes = 0;
  for (const dir of [toolDir(id), `${toolDir(id)}.new`]) {
    bytes += sizeOf(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return bytes;
}
