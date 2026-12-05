// "Paste a config": the part of another tool's config that names a connector, read into raw definitions (nothing
// runs, nothing is kept). Taken: `mcpServers` of Claude Code, Claude Desktop and Cursor; `servers` of VS Code; `mcp`
// of OpenCode; one server's object; and a bare `"name": { … }` piece cut out of one of those. JSON with comments and
// trailing commas is read too. Several servers: one each. → { list: [{ name, raw }], error }.
import { stripJsonc } from './outside.mjs';

export const MAX_PASTE = 100 * 1024;
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const strs = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const strMap = (v) => Object.fromEntries(Object.entries(obj(v) || {}).filter(([, x]) => typeof x === 'string'));

/** One server's object, in any of the tools' forms → a raw definition, or null. */
export function rawOf(v) {
  const s = obj(v);
  if (!s) return null;
  const url = typeof s.url === 'string' ? s.url : typeof s.serverUrl === 'string' ? s.serverUrl : null;
  if (url) return { kind: 'address', url, transport: s.type === 'sse' ? 'sse' : 'http', headers: strMap(s.headers) };
  if (Array.isArray(s.command)) {
    const cmd = strs(s.command);
    return cmd.length ? { kind: 'program', command: cmd[0], args: cmd.slice(1), env: strMap(s.environment || s.env) } : null;
  }
  if (typeof s.command === 'string' && s.command.trim()) return { kind: 'program', command: s.command.trim(), args: strs(s.args), env: strMap(s.env) };
  return null;
}

const parse = (text) => {
  try {
    return JSON.parse(stripJsonc(text));
  } catch {
    return undefined;
  }
};

/** The pasted text → the servers it names. */
export function readPaste(text) {
  if (typeof text !== 'string' || !text.trim()) return { list: [], error: 'Paste the part of the config that names the connector.' };
  if (text.length > MAX_PASTE) return { list: [], error: 'That is more than 100 KB: paste only the part that names the connector.' };
  const t = text.trim();
  let v = parse(t);
  if (v === undefined && !t.startsWith('{')) v = parse(`{${t.replace(/,\s*$/, '')}}`); // a bare "name": { … } piece
  if (v === undefined || !obj(v)) return { list: [], error: 'That is not a config Hoprig can read: paste the JSON that names the connector.' };
  const one = rawOf(v);
  if (one) return { list: [{ name: typeof v.name === 'string' ? v.name : null, raw: one }], error: null };
  const group = obj(v.mcpServers) || obj(v.servers) || obj(v.mcp) || obj(v.mcp && v.mcp.servers) || v;
  const list = [];
  for (const [name, s] of Object.entries(group).slice(0, 20)) {
    const raw = rawOf(s);
    if (raw) list.push({ name, raw });
  }
  return list.length ? { list, error: null } : { list: [], error: 'No connector was found in it: a connector has a "command" or a "url".' };
}
