// Hoprig's own tool servers (D11): what Hoprig gives some chats itself, shown in a folded group with what each does
// and what it costs, never with Remove. The cost is estimated from the very definitions Hoprig sends (cost.mjs), so
// the line is true. Today two: the chat's set-up (setupmcp.mjs) and the parts for other providers (partmcp.mjs).
import { SETUP_CATALOG } from '../chat/setupmcp.mjs';
import { PART_CATALOG } from '../models/partmcp.mjs';
import { estimateTokens } from './cost.mjs';
import { cleanConnector } from './model.mjs';

const OWN = [
  { catalog: SETUP_CATALOG, title: 'Chat set-up', for: 'Lets you say in a chat how it works: provider, model, effort. Given to a chat you opened or wrote in.' },
  { catalog: PART_CATALOG, title: 'Other providers', for: 'Hands a part of the task to another provider you ticked. Given to a Lead chat with Use other providers on.' },
];

const FROM_CHAT = { connected: 'works', failed: 'failed', pending: 'untested' };

/** Hoprig's own as listed connectors. `reported`: name → the state a running chat here gave it at its start. */
export function ownList(reported = new Map()) {
  return OWN.map(({ catalog, title, for: what }) => {
    const tools = JSON.parse(catalog.toolsJson);
    return cleanConnector({
      name: catalog.name, title, for: what, kind: 'program', runs: { command: 'hoprig mcp' }, host: null,
      source: { how: 'hoprig' }, held: 'own', tools: ['claude'], scope: 'all', offHere: false,
      state: FROM_CHAT[reported.get(catalog.name)] || 'untested', error: null,
      brings: { tools: tools.length, tokens: estimateTokens(tools), how: 'estimated', at: null, names: tools.map((t) => ({ name: t.name, what: t.description })) },
      secret: 'none', signedIn: false, added: { at: null, by: 'you' }, fresh: false,
      can: { test: false, signin: false, switch: false, remove: false, move: false },
    });
  });
}
