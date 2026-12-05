// What several parts of Hoprig add to a chat's start, as one (src/models/lead.mjs startArgs `more`): the words, the
// --mcp-config files and the allowed rules of each, joined in the order given. Every part null: null, so a chat with
// nothing added starts with today's arguments.

/** `list`: [{ words, mcp, allowed, settings? } | null, …] → one { words, mcp, allowed, settings? }, or null when every one is null. */
export function joinMore(list) {
  const parts = (Array.isArray(list) ? list : []).filter((m) => m && typeof m === 'object');
  if (!parts.length) return null;
  const of = (k) => parts.flatMap((m) => (Array.isArray(m[k]) ? m[k] : []));
  // Settings for the start (connectors: the names that wait for a yes, as disabledMcpjsonServers): only when one has them.
  const off = [...new Set(parts.flatMap((m) => (m.settings && Array.isArray(m.settings.disabledMcpjsonServers) ? m.settings.disabledMcpjsonServers : [])))].sort();
  return { words: of('words'), mcp: of('mcp'), allowed: of('allowed'), ...(off.length ? { settings: { disabledMcpjsonServers: off } } : {}) };
}
