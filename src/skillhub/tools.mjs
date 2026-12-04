// Command-line tools a catalog skill needs (for example the reverse-engineering tool behind REA's skill): the
// installed version, the newest on npm, and the exact command that updates it. The command runs only on a yes.
// Where npm's global folder belongs to the system (Node.js from a package or a container image, used by a plain user)
// `npm install --global` is refused: the install then goes to ~/.local, as the installer does with Hoprig itself
// (install.sh), and ~/.local/bin is where the tool is looked for too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { forInstalls } from '../secretenv.mjs';
import { capture, compareVersions, npmArgv, parseVersion, showCommand, stream, which } from '../setup/system.mjs';
import { loadCatalog } from './catalog.mjs';

/** Every tool the catalog names, once: `for` the first catalog skill that uses it, `skills` the names of all of them. */
export const catalogTools = () => {
  const seen = new Map();
  for (const e of loadCatalog().entries) {
    if (!e.tool) continue;
    if (!seen.has(e.tool.id)) seen.set(e.tool.id, { ...e.tool, for: e.id, skills: [] });
    seen.get(e.tool.id).skills.push(e.skill || e.id);
  }
  return [...seen.values()];
};

const writable = (dir) => {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * The folder a global install of a tool goes to: null for npm's own global folder when this user may write it (and
 * its lib folder, when there is one), else ~/.local. Windows: always npm's own (it is in the user's own folder).
 */
export async function toolPrefix({ run = capture, home = os.homedir(), platform = process.platform } = {}) {
  if (platform === 'win32') return null;
  const r = await run(npmArgv(['prefix', '-g']), { env: forInstalls(process.env), timeout: 20_000 });
  const prefix = r.ok ? String(r.stdout).trim() : '';
  if (prefix && path.isAbsolute(prefix) && writable(prefix) && (!fs.existsSync(path.join(prefix, 'lib')) || writable(path.join(prefix, 'lib')))) return null;
  return path.join(home, '.local');
}

/** The tool's command: on PATH, else in ~/.local/bin (where a user install puts it; a dashboard may lack it on PATH). */
function findBin(bin, home, platform = process.platform) {
  const onPath = which(bin);
  if (onPath || platform === 'win32') return onPath;
  return which(path.join(home, '.local', 'bin', bin));
}

/**
 * { id, bin, npm, installed, version, latest, updateAvailable, command (argv), commandText }. Reads the version
 * with the tool's own --version (a program the user installed, not anything from a skill) and asks npm for the
 * newest version (this sends the package name to the npm registry).
 */
export async function checkTool(tool, { run = capture, home = os.homedir() } = {}) {
  const found = findBin(tool.bin, home);
  let version = null;
  if (found) {
    const r = await run([found, ...tool.versionArgs], { timeout: 20_000 });
    const v = parseVersion(`${r.stdout} ${r.stderr}`);
    version = v ? v.join('.') : null;
  }
  const r = await run(npmArgv(['view', tool.npm, 'version']), { env: forInstalls(process.env), timeout: 30_000 });
  const latest = r.ok && parseVersion(r.stdout) ? r.stdout.trim() : null;
  const prefix = await toolPrefix({ run, home });
  const command = npmArgv(['install', '--global', ...(prefix ? ['--prefix', prefix] : []), `${tool.npm}@${latest || 'latest'}`]);
  return {
    id: tool.id, bin: tool.bin, npm: tool.npm, homepage: tool.homepage || null, for: tool.for || null,
    installed: Boolean(found), version, latest,
    updateAvailable: Boolean(found && version && latest && compareVersions(version, latest) < 0),
    // The page shows the home folder as ~ (no full path of this computer on a page).
    command, commandText: showCommand(command).split(home + path.sep).join('~/'),
  };
}

/**
 * Why an install of `bin` failed, in one plain sentence (npm's own lines stay in the page's fold): a folder npm may
 * not write, a registry it cannot reach, a server that answered with an error; else npm's last error line that is not
 * its pointer to the log; else the last line; else the exit code.
 */
export function failCause(lines, code, bin = 'the tool') {
  const errs = lines.map((l) => String(l).trim()).filter((l) => /^npm (error|ERR!)/.test(l) && !/complete log of this run|^npm (error|ERR!)\s*$/.test(l));
  if (errs.some((l) => /\bEACCES\b|permission denied/i.test(l))) {
    const where = (errs.find((l) => /^npm (error|ERR!) path /.test(l)) || '').replace(/^npm (error|ERR!) path /, '');
    return `${bin} was not installed: npm may not write to its global folder${where ? ` (${where})` : ''}.`;
  }
  if (errs.some((l) => /\b(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRESET|ENETUNREACH)\b/.test(l))) {
    return `npm could not reach its registry, so ${bin} was not installed. Check the connection and try again.`;
  }
  const status = errs.map((l) => /^npm (?:error|ERR!) (?:code E(\d{3})\b|(\d{3}) )/.exec(l)).find(Boolean);
  const answered = status ? Number(status[1] || status[2]) : 0;
  if (answered === 404) return `npm could not find ${bin} on its registry (the server answered 404).`;
  if (answered >= 400) return `npm could not download ${bin} (the server answered ${answered}). Try again later.`;
  const last = errs.length ? errs[errs.length - 1].replace(/^npm (error|ERR!)\s*/, '') : lines.map((l) => String(l).trim()).filter(Boolean).pop();
  const why = last || `npm stopped (exit ${code ?? '?'})`;
  return `${bin} was not installed: ${why}${/[.!?]$/.test(why) ? '' : '.'}`;
}

/** Run the install/update command of a checked tool, its output going to onLine. Resolves { ok, output }. */
export function updateTool(checked, { onLine = () => {}, run = stream } = {}) {
  return run(checked.command, { env: forInstalls(process.env), onLine }); // a global npm install runs scripts
}
