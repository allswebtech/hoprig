// The id of this Hoprig install: 32 random hex characters, made once and kept in <stateDir>/install-id. The phone app
// keeps it to know a computer again when its address changes. It says nothing about the computer (no host name).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';

const ID_RE = /^[0-9a-f]{32}$/;

/** This install's id: read from <stateDir>/install-id, else made (and kept) now. A damaged file is made again. */
export function installId() {
  const file = path.join(stateDir(), 'install-id');
  const read = () => {
    try {
      const s = fs.readFileSync(file, 'utf8').trim();
      return ID_RE.test(s) ? s : null;
    } catch {
      return null;
    }
  };
  const have = read();
  if (have) return have;
  const id = crypto.randomBytes(16).toString('hex');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    // The first one to write wins (two calls at the start cannot make two ids).
    fs.writeFileSync(file, `${id}\n`, { mode: 0o600, flag: 'wx' });
    return id;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  const other = read();
  if (other) return other;
  // The file is there but damaged: replaced by a whole new one.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${id}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
  return id;
}
