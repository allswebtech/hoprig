// Is a catalog skill for you from another repository (sixpanel) used on this computer? Claude Code lists every skill
// for you, by name and description, in every session, so one that is not used costs tokens in each of them. Only where
// it is used does the set-up add it without a question and the checks name it as missing; everywhere else it stays one
// press away (Skills → Suggested → Just for me, or `hoprig skills add <id> --user`).
//
// Cheap on purpose: a file check at the top of the folders Hoprig knows already (the projects folder's repositories and
// the folders Claude Code was used in, the ones the weekly skill look reads) and of their code/<repo> folders, and one
// PATH lookup. No walk of the home folder, nothing read, nothing run.
import fs from 'node:fs';
import path from 'node:path';

/** A catalog signal → what shows it on this computer: a project's file, a command on PATH, and the product's name. */
const SIGNS = {
  'file:sixpanel': { file: 'sixpanel.json', command: 'sixpanel', product: 'SixPanel' },
};

const signsOf = (e) => (e.bundled ? [] : (e.signals || []).map((s) => SIGNS[s]).filter(Boolean));

/** Why it is offered where it is not used. */
export function notUsedWhy(e) {
  const s = signsOf(e)[0];
  return s ? `add it if you use ${s.product}` : 'add it if you need it';
}

/** The projects folder's repositories, then Claude Code's recent folders inside the dashboard's folders. */
async function knownFolders() {
  const out = [];
  try {
    const { listRepos, projectsDir } = await import('../pcsetup/projects.mjs');
    out.push(...listRepos(projectsDir()));
  } catch {
    /* no projects folder: nothing to look in there */
  }
  try {
    const { loadConfig } = await import('../config.mjs');
    const { recentFolders, resolveRoots } = await import('../server/folders.mjs');
    out.push(...recentFolders([], resolveRoots(loadConfig().server?.roots), 30).map((f) => f.path));
  } catch {
    /* unreadable settings or history: the projects folder is enough */
  }
  return [...new Set(out)];
}

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** `name` at the top of `dir` or of one of its code/<repo> folders: its path inside `dir`, or null. */
function fileIn(dir, name) {
  if (isFile(path.join(dir, name))) return name;
  let repos;
  try {
    repos = fs.readdirSync(path.join(dir, 'code'), { withFileTypes: true });
  } catch {
    return null;
  }
  for (const d of repos) if (d.isDirectory() && !d.name.startsWith('.') && isFile(path.join(dir, 'code', d.name, name))) return `code/${d.name}/${name}`;
  return null;
}

/**
 * For each catalog entry from another repository that has a sign here: { id: why it is used, or null }. Bundled
 * entries are not in it (they come with Hoprig everywhere). `o`: { folders, env, platform } (tests give their own).
 */
export async function usedHere(entries, o = {}) {
  const want = entries.filter((e) => signsOf(e).length);
  const out = {};
  if (!want.length) return out;
  const { which } = await import('../setup/system.mjs');
  let folders = o.folders || null;
  for (const e of want) {
    out[e.id] = null;
    for (const s of signsOf(e)) {
      if (s.command && which(s.command, o.env || process.env, o.platform || process.platform)) {
        out[e.id] = `the ${s.command} command is on this computer`;
        break;
      }
      folders ||= await knownFolders();
      for (const f of folders) {
        const rel = fileIn(f, s.file);
        if (rel) {
          out[e.id] = `${path.basename(f)}/${rel} found`;
          break;
        }
      }
      if (out[e.id]) break;
    }
  }
  return out;
}
