// Is a chat's OK one Hoprig itself can call harmless? The phone's Home offers one tap "Allow" on a card only then
// (ask.risky === false in the chat's summary, src/chat/feature.mjs card); anything else opens the session first.
// No rule of its own: the same checks, in the same order, as Tia's own "allow" to a chat's OK (policy.mjs): the chat
// does not keep it for the owner, it is Claude Code's, a call of a shape her rules know, carried whole, on her short
// allow-list (allowlist.mjs: looking inside the chat's folder and running the project's own checks), and her deny-list
// (tia.mjs riskyPermission) finds nothing in what it is about. Every other OK is risky: a question, a plan, an MCP
// server's question or tool, a tool the list does not know, a change to a file, a page fetch, any command off the list.
import fs from 'node:fs';
import os from 'node:os';
import { allowsHerself } from './allowlist.mjs';
import { riskyPermission } from './tia.mjs';

/** This computer's home folder as written and by its real path: a chat's folder is a real path, so a home reached
 * through a link (HOME=/home/me where /home links elsewhere) is seen only by the second. The allow-list touches no disk. */
export function homes() {
  const home = os.homedir();
  try {
    return [home, fs.realpathSync(home)];
  } catch {
    return [home];
  }
}

/**
 * ask: the OK as a chat's card carries it ({ type, tool, subject, cut, owner, known, judged }); cwd: the chat's folder;
 * codingTool: its coding tool's id; note: the card's line about it. → true unless every check above passes.
 */
export function askRisky(ask, { cwd = null, codingTool = 'claude', note = '', home = homes() } = {}) {
  if (!ask || ask.type !== 'permission') return true;
  if (ask.owner === true || ask.cut === true || ask.known !== true) return true;
  if (!ask.judged || typeof ask.judged !== 'object') return true;
  if (codingTool && codingTool !== 'claude') return true;
  if (!allowsHerself(ask.tool, ask.judged, cwd, home).ok) return true;
  return riskyPermission(`${note || ''}\n${ask.subject || ''}`, cwd || null);
}
