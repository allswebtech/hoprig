// The installed dependencies and build output a run leaves in its copy of the project (alone.mjs): gigabytes in a few
// copies, and an install or a build makes them again. Only a folder that is one of those by name, lies in a copy of
// Hoprig's own, stands beside a package.json, is ignored by git and holds no file git tracks is removed.
import fs from 'node:fs';
import path from 'node:path';
import { gitRead } from '../gitread.mjs';
import { stateDir } from '../paths.mjs';
import { capture } from '../setup/system.mjs';

const BUILT = new Set(['node_modules', '.next']);
const DEPTH = 4; // <copy>/code/<name>/<package>/<part>

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};

async function made(parent, name, run) {
  if (!fs.existsSync(path.join(parent, 'package.json')) || fs.existsSync(path.join(parent, name, '.git'))) return false;
  if (!(await gitRead(parent, ['check-ignore', '--quiet', '--', name], { run })).ok) return false;
  const tracked = await gitRead(parent, ['ls-files', '--', name], { run });
  return tracked.ok && !tracked.stdout.trim();
}

/** Remove them from the copy at `copy` (inside <state>/work-trees, else nothing is touched). → the folders removed. */
export async function slimCopy(copy, { run = capture } = {}) {
  const base = real(path.join(stateDir(), 'work-trees'));
  const root = real(copy);
  if (!base || !root || !root.startsWith(`${base}${path.sep}`)) return [];
  const gone = [];
  const walk = async (dir, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === '.git') continue; // a link is never followed, and never removed
      const at = path.join(dir, e.name);
      if (!BUILT.has(e.name)) {
        if (depth < DEPTH) await walk(at, depth + 1);
      } else if (await made(dir, e.name, run)) {
        await fs.promises.rm(at, { recursive: true, force: true });
        gone.push(at);
      }
    }
  };
  await walk(root, 0);
  return gone;
}
