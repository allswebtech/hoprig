// What a connector costs: the tokens of its tools' definitions (name, description, input schema) that a coding tool
// sends when it uses them. Estimated from a Test's tool list (characters ÷ 4, shown as "about"); measured from a
// chat's own context report ("MCP tools" of Claude Code's /context, kept by controls.mjs usageNow).
//
// Claude Code 2.1.333 does not send connector tools whole in every request: the first request only names them, and a
// tool's definition is loaded when a task needs it (measured with the real Claude Code and the stand-in connector:
// two connectors of two tools each added 0 bytes to the tools of the first request). So the line says "when their
// tools are used", the brief's second sentence.

export const DIVISOR = 4;
/** True for the coding tool this Hoprig gives connectors to (Claude Code): its tools are loaded when needed. */
export const LOADED_WHEN_NEEDED = true;

/** The estimated tokens of a list of tool definitions (as tools/list gave them). */
export function estimateTokens(tools) {
  const list = (Array.isArray(tools) ? tools : []).filter((t) => t && typeof t.name === 'string');
  if (!list.length) return 0;
  const chars = list.reduce((n, t) => n + JSON.stringify({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || {} }).length, 0);
  return Math.round(chars / DIVISOR);
}

/** The measured sum of the connectors' tools in a chat's last context report, or null: { tokens, at }. */
export function measuredOf(usage, at = null) {
  const cats = usage && Array.isArray(usage.contextCategories) ? usage.contextCategories : [];
  const c = cats.find((x) => x && /^mcp tools$/i.test(String(x.name)));
  return c && Number.isFinite(c.tokens) ? { tokens: Math.round(c.tokens), at } : null;
}

/**
 * The cost of the connectors that are on in a project (rows: listed connectors; Off here, Hoprig's own and the ones
 * waiting for a yes left out): { count, tools, tokens, how: estimated | null, at, measured } or null with none on.
 */
export function costOf(rows, measured = null) {
  const on = (Array.isArray(rows) ? rows : []).filter((r) => r && r.held !== 'own' && !r.offHere && r.state !== 'off' && r.state !== 'waiting');
  if (!on.length) return null;
  const known = on.filter((r) => r.brings && Number.isFinite(r.brings.tools));
  const at = known.reduce((m, r) => Math.max(m, r.brings.at || 0), 0) || null;
  return {
    count: on.length,
    tools: known.length ? known.reduce((n, r) => n + r.brings.tools, 0) : null,
    tokens: known.length ? known.reduce((n, r) => n + (r.brings.tokens || 0), 0) : null,
    how: known.length ? 'estimated' : null,
    at,
    unknown: on.length - known.length,
    measured: measured && Number.isFinite(measured.tokens) ? measured : null,
  };
}

const n = (v) => Number(v).toLocaleString('en-US');
const plural = (v, one, many) => `${n(v)} ${v === 1 ? one : many}`;

/** The page's cost line: "In <where>: 4 connectors, 31 tools, about 5,200 tokens …" (null: no line). */
export function costLine(where, cost, { loadedWhenNeeded = LOADED_WHEN_NEEDED } = {}) {
  if (!cost) return null;
  const head = `In ${where}: ${plural(cost.count, 'connector', 'connectors')}`;
  if (!Number.isFinite(cost.tools)) return `${head}. Test them to see what they cost.`;
  const tokens = loadedWhenNeeded
    ? `about ${n(cost.tokens)} tokens when their tools are used; Claude Code loads them when a task needs them.`
    : `about ${n(cost.tokens)} tokens in every request.`;
  const untested = cost.unknown ? ` ${n(cost.unknown)} of them ${cost.unknown === 1 ? 'is' : 'are'} not tested yet.` : '';
  const measured = cost.measured ? ` Measured in your last chat here: ${n(cost.measured.tokens)}.` : '';
  return `${head}, ${plural(cost.tools, 'tool', 'tools')}, ${tokens}${untested}${measured}`;
}
