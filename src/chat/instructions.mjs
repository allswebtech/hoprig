// The instruction file the chat's own coding tool reads in its folder (CLAUDE.md for Claude Code, AGENTS.md for
// OpenCode, never the other one's), by its name only: the page's Instructions row opens it in the editor, and shows
// no row where there is none. A plain file in the folder itself (a link is not followed out of it). Looked at again at
// most every few seconds per folder: every state the page asks for carries it.
import fs from 'node:fs';
import path from 'node:path';

const ORDER = { claude: ['CLAUDE.md'], opencode: ['AGENTS.md'] };
const FRESH_MS = 5000;
const MAX = 200;
const seen = new Map(); // `${tool}\n${cwd}` → { at, name }

/** 'CLAUDE.md' (Claude Code), 'AGENTS.md' (OpenCode) or null for the coding tool `tool` in folder `cwd`. `now` for the tests. */
export function instructionFile(cwd, tool = 'claude', now = Date.now()) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return null;
  const key = `${tool}\n${cwd}`;
  const was = seen.get(key);
  if (was && now - was.at < FRESH_MS) return was.name;
  let name = null;
  for (const f of ORDER[tool] || ORDER.claude) {
    try {
      if (fs.lstatSync(path.join(cwd, f)).isFile()) {
        name = f;
        break;
      }
    } catch {
      /* not there */
    }
  }
  seen.delete(key);
  seen.set(key, { at: now, name });
  if (seen.size > MAX) seen.delete(seen.keys().next().value);
  return name;
}
