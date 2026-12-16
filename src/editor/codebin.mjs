// The folder that holds Hoprig's `code` (./codecmd.mjs) for its terminals: <state>/term-bin/code, a two-line shell
// script that runs it with this Node. Only the terminals Hoprig starts get the folder first on their PATH (the
// built-in backend's termEnv, tmux's new-session -e): another program, a shell outside Hoprig and the person's own
// tmux sessions keep the `code` they had. The script is written again when Node or Hoprig moved (an update).
// Not on Windows: its terminals get no such folder (PowerShell and cmd.exe would need their own script), so `code`
// there stays what it was.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';

export const CODE_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'codecmd.mjs');
export const codeBinDir = (state = stateDir()) => path.join(state, 'term-bin');
const DELIM = path.delimiter; // between the folders of PATH

const word = (s) => `'${String(s).replace(/'/g, '\'\\\'\'')}'`;
/** The script's text. HOPRIG_CODE_STATE names the dashboard's state folder for the command only. */
export const scriptText = (node, script, state) =>
  `#!/bin/sh\n# Hoprig's code: opens files in Hoprig's editor from its terminals.\nHOPRIG_CODE_STATE=${word(state)} exec ${word(node)} ${word(script)} "$@"\n`;

/**
 * The folder, with the script in it as it should be now, or null: on Windows, when its path cannot be a PATH entry,
 * or when it cannot be written (the terminal then starts as before, without it).
 */
export function codeBin({ state = stateDir(), platform = process.platform, node = process.execPath } = {}) {
  if (platform === 'win32') return null;
  const dir = codeBinDir(state);
  if (dir.includes(DELIM) || /[\n\r]/.test(dir)) return null;
  const file = path.join(dir, 'code');
  const text = scriptText(node, CODE_SCRIPT, state);
  try {
    let now = null;
    try {
      now = fs.readFileSync(file, 'utf8');
    } catch {
      /* not written yet */
    }
    if (now !== text) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, text, { mode: 0o755 });
      fs.chmodSync(tmp, 0o755);
      replaceFile(tmp, file);
    }
    return dir;
  } catch {
    return null;
  }
}

/** PATH with the folder first (once), or PATH as it was when there is none. */
export function withCodeBin(pathValue, dir) {
  const rest = String(pathValue || '').split(DELIM).filter((p) => p && p !== dir);
  return dir ? [dir, ...rest].join(DELIM) : String(pathValue || '');
}
