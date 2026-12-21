// The gateway's data folder by the gateway's own rule (DATA_DIR, the old ~/.trouteai, else the platform's place). Only
// node: imports: the key folders' guard (paths.mjs keyFiles, loaded by the hook) names the gateway's key files in it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * The gateway's data folder by the gateway's own rule: DATA_DIR (a "~" at its start is the home folder); else ~/.trouteai when that folder exists; else on
 * Windows %APPDATA%\trouteai; else $XDG_CONFIG_HOME/trouteai; else ~/.trouteai.
 */
export function dataFolder(env = process.env, home = os.homedir(), platform = process.platform) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const given = (v) => (typeof v === 'string' && v.trim() ? p.resolve(v.trim()) : null);
  // The gateway reads a "~" at the start of DATA_DIR as the home folder (bin/trouteai.mjs expandHome): alone, or before
  // a separator. Its other settings it takes as they are.
  const home_ = (v) => (typeof v === 'string' && /^~(?:[/\\]|$)/.test(v.trim()) ? p.join(home, v.trim().slice(2)) : v);
  const set = given(home_(env.DATA_DIR));
  if (set) return set;
  const legacy = p.join(home, '.trouteai');
  try {
    if (fs.statSync(legacy).isDirectory()) return legacy;
  } catch {
    // no such folder: the platform's own place
  }
  if (platform === 'win32') return p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'trouteai');
  const xdg = given(env.XDG_CONFIG_HOME);
  return xdg ? p.join(xdg, 'trouteai') : legacy;
}
