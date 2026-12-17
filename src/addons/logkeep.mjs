// The logs Hoprig makes for the programs it starts (addons/<id>.log: the gateway's output, the public link's) grew for
// ever: 35 MB on a busy computer, most of it one warning line again and again. The dashboard's upkeep (automation tick)
// keeps each under LOG_MAX, at most once every KEEP_EVERY_MS: past it, the older part is kept once as <id>.log.1.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { LOG_MAX, trimInPlace } from '../router/logroll.mjs';

export const KEEP_EVERY_MS = 10 * 60_000;

/** Each `*.log` in the add-ons' state folder past `max`, trimmed in place (router/logroll.mjs). → the names trimmed */
export function keepAddonLogs({ dir = path.join(stateDir(), 'addons'), max = LOG_MAX } = {}) {
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.log'));
  } catch {
    return [];
  }
  return names.filter((n) => trimInPlace(path.join(dir, n), max));
}
