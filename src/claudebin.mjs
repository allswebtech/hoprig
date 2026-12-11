// Where Claude Code's official native installer puts its launcher, and that folder on the PATH of what Hoprig starts.
//
// Why: a background service gets the PATH of the shell that installed it, which often lacks ~/.local/bin (a
// non-interactive ssh shell, nvm loaded by hand). Claude Code's own updater and the tool itself then warn "Native
// installation exists but ~/.local/bin is not in your PATH" (seen 11 Dec 2026 under the service). Hoprig finds the
// launcher there anyway (claudecode.mjs resolveClaude); with this the programs it starts find it too.
// Linux and macOS: ~/.local/bin; Windows: %USERPROFILE%\.local\bin (claude.exe), the installer's own place there.
// Nothing is written anywhere: only the environment of a program Hoprig starts gets the folder, at the end of its PATH,
// so the person's own order of folders stays first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Where the official native installer puts the launcher. */
export function nativeBinPath(platform = process.platform, home = os.homedir()) {
  return path.join(home, '.local', 'bin', platform === 'win32' ? 'claude.exe' : 'claude');
}

/**
 * `env` with the native installer's folder at the end of its PATH, when that folder is not on it yet. Only when the
 * launcher is there, unless `always` (an install or update: the installer looks at PATH after it put the launcher in).
 * A copy; `env` itself is not changed. On Windows the PATH variable keeps its own name (Path) and folders compare
 * without regard to case or a trailing backslash.
 */
export function withNativeBin(env = process.env, { platform = process.platform, home = os.homedir(), always = false, exists = fs.existsSync } = {}) {
  const file = nativeBinPath(platform, home);
  if (!always && !exists(file)) return env;
  const win = platform === 'win32';
  const dir = path.dirname(file);
  const key = Object.keys(env || {}).find((k) => (win ? k.toUpperCase() === 'PATH' : k === 'PATH')) || 'PATH';
  const sep = win ? ';' : ':';
  const parts = String((env || {})[key] || '').split(sep).filter(Boolean);
  const norm = (d) => {
    const n = path.normalize(d).replace(win ? /[\\/]+$/ : /\/+$/, '');
    return win ? n.toLowerCase() : n;
  };
  if (parts.some((d) => norm(d) === norm(dir))) return env;
  return { ...env, [key]: [...parts, dir].join(sep) };
}
