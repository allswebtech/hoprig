// A chat on a branch of its own gets the project's local files that git leaves out but the project needs to run (an
// .env, a key file), as Claude Code does with the same file: the .worktreeinclude at the repository's top names them in
// .gitignore syntax, and each file it names that git also ignores is copied from the project into the new worktree. Git
// itself reads both sets of patterns. Without that file nothing is copied. Never: a path outside the project, a read
// through a link (a link is made again as a link to the same place), or a file the worktree has already (kept).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const INCLUDE = '.worktreeinclude';
const OTHERS = '.claude/worktrees/';

/** git's answer as text; '' when check-ignore says none is ignored (its exit code 1); null when git failed. */
const git = (cwd, args, input) => new Promise((resolve) => {
  const child = execFile('git', ['-C', cwd, ...args], { timeout: 30000, windowsHide: true, maxBuffer: 16 << 20 }, (err, out) => {
    if (!err) resolve(String(out));
    else resolve(input !== undefined && err.code === 1 ? '' : null);
  });
  child.stdin?.on('error', () => {});
  child.stdin?.end(input ?? '');
});

const inside = (root, p) => {
  const r = path.relative(root, p);
  return r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
};

/** The NUL-separated paths git gave that may be copied: relative, inside the project, a file (git ends a folder it does
 * not enter, such as another worktree, with a slash), and not under another chat's worktree. Pure. */
export function safePaths(text) {
  return String(text || '').split('\0').filter((p) => p && !p.endsWith('/') && !path.isAbsolute(p) && !/^[a-zA-Z]:/.test(p) && !p.split(/[\\/]/).includes('..') && !p.startsWith(OTHERS));
}

/** The sentence for the chat's first line: '' when nothing was copied. Pure. */
export function copiedWords(copied) {
  if (!copied?.length) return '';
  const shown = copied.length > 4 ? copied.slice(0, 3) : copied;
  const rest = copied.length - shown.length;
  const names = rest ? `${shown.join(', ')} and ${rest} more files` : shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
  return `Copied ${names} from the project, as its ${INCLUDE} says.`;
}

async function exists(p) {
  try {
    await fs.promises.lstat(p);
    return true;
  } catch {
    return false;
  }
}

/** The nearest folder on the way to `p` that exists, by its real path. */
async function realUp(p) {
  for (let d = p; ; d = path.dirname(d)) {
    try {
      return await fs.promises.realpath(d);
    } catch {
      if (path.dirname(d) === d) return null;
    }
  }
}

/** Copies into the worktree `to` the files of the project `top` (its top folder) that its .worktreeinclude names and git
 * ignores. → the relative paths copied, in git's order; [] without a .worktreeinclude or when git cannot say. */
export async function copyIncluded(top, to) {
  const file = path.join(top, INCLUDE);
  try {
    if (!(await fs.promises.stat(file)).isFile()) return [];
  } catch {
    return [];
  }
  // 1. The files the include file names that git does not track; 2. of those, the ones git ignores.
  const named = safePaths(await git(top, ['ls-files', '-z', '--others', '--ignored', `--exclude-from=${file}`]));
  if (!named.length) return [];
  const ignored = safePaths(await git(top, ['check-ignore', '-z', '--stdin'], `${named.join('\0')}\0`));
  let realTop;
  let realTo;
  try {
    realTop = await fs.promises.realpath(top);
    realTo = await fs.promises.realpath(to);
  } catch {
    return [];
  }
  const copied = [];
  for (const rel of ignored) {
    const src = path.join(top, rel);
    const dest = path.join(to, rel);
    try {
      // A folder on the way that is a link out of the project, here or in the worktree: not this one.
      if (!inside(realTop, await fs.promises.realpath(path.dirname(src)))) continue;
      const st = await fs.promises.lstat(src);
      if (!st.isFile() && !st.isSymbolicLink()) continue;
      if (await exists(dest)) continue;
      const up = await realUp(path.dirname(dest));
      if (!up || !inside(realTo, up)) continue;
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      if (st.isSymbolicLink()) {
        // Never read through: the same place again, a relative link inside the project as it is (it then finds the
        // worktree's own file), any other as the absolute place it names.
        const text = await fs.promises.readlink(src);
        const abs = path.resolve(path.dirname(src), text);
        await fs.promises.symlink(!path.isAbsolute(text) && inside(top, abs) ? text : abs, dest);
      } else {
        await fs.promises.copyFile(src, dest, fs.constants.COPYFILE_EXCL);
      }
      copied.push(rel);
    } catch {
      /* this one not; the others go on */
    }
  }
  return copied;
}
