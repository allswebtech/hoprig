// The posting hold: a call of a tool of a posting service of the shipped catalog (src/connectors/catalog.json, an entry
// with `reads`) is the owner's card unless the entry names it among its reads, in every permission mode, whatever
// Hands-off says, and also in "Allow everything": a tool the vendor adds later is held until it is named a read. A
// tool with the name of one of the services' other tools (their `sends`) is held on ANY MCP server, whatever its name
// (a project's .mcp.json, Claude Code's own config, an account under a name of his own): a false hold costs a card. The PreToolUse hook answers it "ask" (hook.mjs
// preToolHold), with the call's input whole in the reason: the text, the accounts and the time. The hook's
// PermissionRequest (hook.mjs hookAnswer) and a chat (chat/asks.mjs allAllows) never allow it.
// Seen on Claude Code 2.1.353 in bypassPermissions with an MCP tool (tools/posthold-real-run.mjs): the hook's "ask"
// arrives on a chat's channel as can_use_tool with decision_reason_type "hook" (the chat's card); in a -p run with no
// channel the call is refused; without the hook the same chat posts unasked.
// A server is the vendor's when it has the entry's id or a numbered one of it (zernio-2, accounts.mjs nextName), or
// when Hoprig's own list (<config>/connectors.json) holds a definition of that name calling one of the entry's domains:
// then the card names the vendor.
// Only node: imports and Hoprig's own small modules: the hook loads this and the coding tool waits for it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDir } from './paths.mjs';

const CATALOG = fileURLToPath(new URL('./connectors/catalog.json', import.meta.url));

let posting = null;
/** The catalog's posting services: [{ id, name, domains, sends, reads }]. */
export function postingServices() {
  if (posting) return posting;
  try {
    const cat = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
    posting = (Array.isArray(cat.entries) ? cat.entries : []).filter((e) => e && Array.isArray(e.reads) && /^[a-z][a-z0-9-]*$/.test(String(e.id)))
      .map((e) => ({ id: e.id, name: e.name, domains: Array.isArray(e.domains) ? e.domains : [], sends: Array.isArray(e.sends) ? e.sends : [], reads: e.reads }));
  } catch {
    posting = [];
  }
  return posting;
}

/**
 * The PreToolUse matcher that starts the hook for every tool of a server named after a posting service (zernio,
 * zernio-2, …: the hook lets its reads go) and for a tool with a send's name on any server: a JavaScript regular
 * expression, as Claude Code reads a matcher with other characters than words.
 */
export function postMatcher() {
  const ids = postingServices().map((e) => e.id).sort();
  const names = [...new Set(postingServices().flatMap((e) => e.sends))].sort();
  const alts = [...(ids.length ? [`(?:${ids.join('|')})(?:-\\d+)?__.+`] : []), ...(names.length ? [`.+__(?:${names.join('|')})`] : [])];
  return alts.length ? `^mcp__(?:${alts.join('|')})$` : null;
}

// Is address `u` on one of `domains` (connectors/catalog.mjs onDomains, here so the hook loads no more)?
function onDomains(u, domains) {
  let x;
  try {
    x = new URL(u);
  } catch {
    return false;
  }
  return domains.some((d) => {
    const [host, ...rest] = String(d).split('/');
    const hostOk = x.hostname === host || x.hostname.endsWith(`.${host}`);
    if (!rest.length) return hostOk;
    const p = `/${rest.join('/')}`;
    return hostOk && (x.pathname === p || x.pathname.startsWith(`${p}/`));
  });
}

// Hoprig's own list of connectors, read only when a call's server is not named after a vendor.
function ownDefs() {
  try {
    const f = JSON.parse(fs.readFileSync(path.join(configDir(), 'connectors.json'), 'utf8'));
    return Array.isArray(f && f.list) ? f.list : [];
  } catch {
    return [];
  }
}

/**
 * Is `tool` held by the posting hold? → { service (the vendor's name, or "the server <name>" when it is not known),
 * server, tool, known } or null. A server known as a posting service's: every tool but its reads. Any other server: a
 * tool with the name of a send of one of the services. `defs`: Hoprig's list of connectors (default: read from the config
 * folder, only when the server's name alone does not tell).
 */
export function postHeld({ tool, defs = null } = {}) {
  if (typeof tool !== 'string' || !tool.startsWith('mcp__')) return null;
  const cut = tool.lastIndexOf('__');
  if (cut <= 5) return null;
  const server = tool.slice(5, cut);
  const name = tool.slice(cut + 2);
  if (!server || !name) return null;
  const services = postingServices();
  let hit = services.find((e) => server === e.id || (server.startsWith(`${e.id}-`) && /^\d+$/.test(server.slice(e.id.length + 1))));
  const named = services.some((e) => e.sends.includes(name));
  if (!hit && services.length) {
    const d = (defs || ownDefs()).find((x) => x && x.name === server && x.kind === 'address' && typeof x.url === 'string');
    hit = d ? services.find((e) => onDomains(d.url, e.domains)) : null;
  }
  if (hit) return hit.reads.includes(name) ? null : { service: hit.name, server, tool: name, known: true };
  return named ? { service: `the server ${server}`, server, tool: name, known: false } : null;
}

/** The reason the owner's card says for a held call: what goes out and where, then the call's input whole. */
export function postLine(held, input) {
  let whole;
  try {
    whole = JSON.stringify(input && typeof input === 'object' ? input : {});
  } catch {
    whole = '{}';
  }
  const what = held.known ? `${held.tool} sends through ${held.service} (${held.server}) exactly what is below` : `${held.tool} of the server ${held.server} has the name of a tool that posts or sends through a posting service, so it is held as one`;
  return `Hoprig holds this for you: ${what}. Yes sends it once; No does not. The call, whole: ${whole}`;
}

/** The hold for PreToolUse event `ev`, or null: "ask", with the reason above. */
export function postHold(ev, { defs = null } = {}) {
  if (!ev || ev.hook_event_name !== 'PreToolUse') return null;
  const held = postHeld({ tool: ev.tool_name, defs });
  if (!held) return null;
  return { output: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: postLine(held, ev.tool_input) } }, post: held };
}
