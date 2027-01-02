// The dashboard's side of the mail libraries: install them from their exact lock (libs.mjs), when Inbox asks at the
// first email account (local route POST /api/desk/mail-libs). As the add-on installs Inbox's other library: no install
// script, no secret in npm's environment, a throwaway HOME. Never loaded by Desk's process (it starts a program).
import fs from 'node:fs';
import path from 'node:path';
import { takeLock } from '../../codetools/lock.mjs';
import { toolsDir } from '../../paths.mjs';
import { forInstalls } from '../../secretenv.mjs';
import { npmArgv, stream } from '../../setup/system.mjs';
import { mailInstalled, mailLibsDir, stageMail } from './libs.mjs';

export const NPM_ARGS = Object.freeze(['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--omit=dev', '--loglevel=error']);

/** → { ok, error? }. `run(argv, opts)` stands in for the program in the tests. */
export async function installMail({ dir = mailLibsDir(), run = stream, env = process.env, platform = process.platform } = {}) {
  if (mailInstalled(dir)) return { ok: true };
  const release = await takeLock(path.join(toolsDir(), '.desk-mail.lock'), { staleMs: 30 * 60_000 });
  if (!release) return { ok: false, error: 'Another install of the mail libraries is running.' };
  let scratch = null;
  try {
    stageMail(dir);
    scratch = fs.mkdtempSync(path.join(dir, '.install-'));
    const own = { ...forInstalls(env), HOME: scratch, USERPROFILE: scratch, XDG_CONFIG_HOME: path.join(scratch, 'config'), XDG_CACHE_HOME: path.join(scratch, 'cache') };
    const r = await run(npmArgv([...NPM_ARGS], platform, own), { env: own, cwd: dir, onLine: () => {} });
    return r.ok && mailInstalled(dir) ? { ok: true } : { ok: false, error: 'The mail libraries were not installed. Is this computer online?' };
  } finally {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
    release();
  }
}
