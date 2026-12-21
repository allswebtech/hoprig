// Making one backup file (docs/BACKUP.md): what content.mjs gathers, in Move's plain container (src/move/parts.mjs),
// sealed as it is written (seal.mjs), so no plain copy of the state is ever on the disk. The manifest comes first, so
// a dry run knows what the backup holds and what it left out before it reads the rest.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { containerWriter } from '../move/parts.mjs';
import { BACKUP_GROUPS, gatherBackup } from './content.mjs';
import { sealWriter } from './seal.mjs';

/** The name of a backup file made at `now`: the time and a random tail (node:crypto), never a computer's name. */
export function backupName(now = Date.now(), tail = crypto.randomBytes(2).toString('hex')) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return `hoprig-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}-${tail}.hoprigbackup`;
}
export const NAME_RE = /^hoprig-\d{8}-\d{6}-[0-9a-f]{1,8}\.hoprigbackup$/;

/** The time a backup's name says, or null. */
export function timeOfName(name) {
  const m = /^hoprig-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/.exec(String(name));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

/**
 * Make the sealed file `outFile` with `key` (seal.mjs makeKey or the kept one). `gatherOpts` go to gatherBackup.
 * → { file, bytes, manifest }
 */
export async function makeBackup({ outFile, key, now = Date.now(), ...gatherOpts }) {
  const { files, manifest } = await gatherBackup({ now, ...gatherOpts });
  const seal = sealWriter(outFile, key, { now });
  const w = containerWriter(seal, { groups: BACKUP_GROUPS });
  try {
    // a step at a time: the backup runs inside the dashboard, whose terminals and chats go on while it is made
    await w.addAsync('backup', 'manifest.json', Buffer.from(`${JSON.stringify(manifest)}\n`));
    for (const f of files) await w.addAsync(f.g, f.p, f.data ? f.data : { file: f.file }, f.mode);
    w.end();
  } catch (e) {
    w.abort();
    throw e;
  }
  return { file: outFile, bytes: fs.statSync(outFile).size, manifest, id: seal.header.id };
}
