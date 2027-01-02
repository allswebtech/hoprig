// An evaluation's case runs the coding tool in a temporary folder, and the tool keeps the conversation under a folder
// named after it (<claude>/projects/<slug>). Left there, thousands pile up and every reader of the records walks them.
import fs from 'node:fs';
import path from 'node:path';
import { claudeDir } from '../../../src/paths.mjs';
import { projectSlug } from '../../../src/sessions.mjs';

/** Remove what the coding tool kept of the conversations run in `cwd`, a folder of the evaluation's own (tia-eval-…). */
export function forgetTranscripts(cwd, env = process.env) {
  const base = path.join(env.CLAUDE_CONFIG_DIR || claudeDir(), 'projects');
  let real = cwd;
  try {
    real = fs.realpathSync(cwd); // macOS: the temporary folder is a link
  } catch {
    /* never made: nothing was kept under it */
  }
  for (const dir of new Set([cwd, real])) {
    if (path.basename(path.resolve(dir, '../..')).startsWith('tia-eval-')) fs.rmSync(path.join(base, projectSlug(dir)), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
