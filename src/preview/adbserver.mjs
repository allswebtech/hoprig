// adb's own server. The first adb command starts it in the background, and it lives on after that command in the
// process group, and under systemd the cgroup, of whoever ran it: started by the dashboard's service, it stayed behind
// in the dashboard's unit at every restart ("Found left-over process ... (adb)" in the journal; the unit keeps
// KillMode=process on purpose, src/server/service/systemd.mjs). So before a preview's adb commands the server is
// started in a scope of its own (`systemd-run --user --scope`) when the dashboard runs as its service on Linux; there it
// is no part of the dashboard's unit, and it ends as adb's own server does. Everywhere else adb starts it as before.
// Nothing is widened: the same adb, as the same user, with the same environment.
import { execFile } from 'node:child_process';
import { CHILD_SCORE_VAR } from '../server/service/oomscore.mjs';

/**
 * The command that starts adb's server in a scope of its own, or null where adb's own start is kept (not Linux, or
 * not the dashboard's service: its unit sets CHILD_SCORE_VAR, and systemd sets INVOCATION_ID for a unit's process).
 */
export function adbServerArgv(adb, { platform = process.platform, env = process.env } = {}) {
  if (platform !== 'linux' || !env || !env[CHILD_SCORE_VAR] || !env.INVOCATION_ID || typeof adb !== 'string' || !adb) return null;
  return ['systemd-run', '--user', '--scope', '--quiet', '--collect', '--description=Hoprig preview: adb server', adb, 'start-server'];
}

const started = new Map(); // adb's path → the start (a promise), once per dashboard; `again` starts it once more

/**
 * Start adb's server in its own scope where that applies (adbServerArgv); never throws: when it cannot, adb starts
 * its server itself as before. o: { env (the dashboard's own), childEnv (adb's), platform, exec (tests), again }.
 */
export function ensureAdbServer(adb, { env = process.env, childEnv = env, platform = process.platform, exec = execFile, again = false } = {}) {
  const argv = adbServerArgv(adb, { platform, env });
  if (!argv) return Promise.resolve(false);
  if (!again && started.has(adb)) return started.get(adb);
  const go = new Promise((resolve) => {
    try {
      exec(argv[0], argv.slice(1), { timeout: 20_000, env: childEnv, windowsHide: true }, (e) => resolve(!e));
    } catch {
      resolve(false);
    }
  });
  started.set(adb, go);
  return go;
}
