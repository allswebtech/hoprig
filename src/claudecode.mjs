// Everything hoprig knows about the Claude Code installation: which version is installed and where, how it was
// installed, the newest version, updating, installing (or switching to) a version, and whether an account is
// logged in. The dashboard and `hoprig setup / doctor / claude` all use this one module.
//
// Where each command comes from (read again before changing any of them; checked against Claude Code 2.1.325):
//   install, macOS / Linux / WSL   curl -fsSL https://claude.ai/install.sh | bash [-s stable|latest|VERSION]
//   install, Windows PowerShell    irm https://claude.ai/install.ps1 | iex  (a version: the script's first argument)
//                                  https://code.claude.com/docs/en/setup  (sections "Install", "Install a specific
//                                  version"). We download the same script over https to a temporary file and run
//                                  it with bash / PowerShell, which is what the pipe does, minus the pipe.
//   update                         claude update   https://code.claude.com/docs/en/setup ("Update Claude Code");
//                                  `claude update --help`: "package-manager installs update through the package
//                                  manager", so it is the right command for every install method.
//   one version (native install)   claude install <stable|latest|VERSION>
//                                  https://code.claude.com/docs/en/cli-reference ("claude install")
//   one version (npm install)      npm install -g @anthropic-ai/claude-code@<VERSION>
//                                  https://code.claude.com/docs/en/setup ("Install with npm")
//   login state                    claude auth status   JSON by default, exit code 0 when logged in, 1 when not;
//                                  `authMethod` is none | claude.ai | oauth_token | api_key | api_key_helper |
//                                  third_party.  https://code.claude.com/docs/en/cli-reference ("claude auth status")
//   log in                         claude auth login    same page ("claude auth login"); /login inside a session
//                                  does the same (https://code.claude.com/docs/en/authentication)
//   newest version                 https://downloads.claude.ai/claude-code-releases/latest, a plain-text version,
//                                  the file the official installer reads (https://claude.ai/install.sh) and the
//                                  address https://code.claude.com/docs/en/troubleshoot-install checks. The same
//                                  folder has a `stable` file for the stable channel (not named in the docs: it is
//                                  used only when the user chose that channel). npm installs ask the npm registry.
//   channel                        "autoUpdatesChannel": "latest" | "stable" in ~/.claude/settings.json
//                                  https://code.claude.com/docs/en/setup ("Configure release channel")
//   native install location        ~/.local/bin/claude -> ~/.local/share/claude/versions/<version>
//                                  (%USERPROFILE%\.local\bin\claude.exe on Windows)  https://code.claude.com/docs/en/setup
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from './config.mjs';
import { claudeDir, stateDir } from './paths.mjs';
import { replaceFile } from './replacefile.mjs';
import { clearLimited, limitedProfiles } from './autoswitch.mjs';
import { listProfiles, ownFolder } from './profiles.mjs';
import { forInstalls, withoutSecrets } from './secretenv.mjs';
import { nativeBinPath, withNativeBin } from './claudebin.mjs';
import { newSignIn, rememberLogin } from './routerstate.mjs';
import { capture, compareVersions, npmArgv, stream, which } from './setup/system.mjs';
import { execFile } from 'node:child_process';
import { resolveWindowsBin, windowsSpawnPlan } from './winspawn.mjs';

export const INSTALL_SH = 'https://claude.ai/install.sh';
export const INSTALL_PS1 = 'https://claude.ai/install.ps1';
export const RELEASES = 'https://downloads.claude.ai/claude-code-releases';
export const NPM_PACKAGE = '@anthropic-ai/claude-code';
export const REGISTRY = 'https://registry.npmjs.org';

/** What the official installer accepts as its argument (same pattern as the script itself). */
export const TARGET_RE = /^(stable|latest|\d+\.\d+\.\d+(-[^\s]+)?)$/;
const VERSION_RE = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/;

const LOOKUP_TTL_MS = 5 * 60_000;
const LOOKUP_FAIL_TTL_MS = 60_000;
export const LOOKUP_TIMEOUT_MS = 6000;

/** The environment Claude Code commands run with (its installer, update, version, sign-in status): without any
 * secret (./secretenv.mjs), so the answer is about the login stored on this machine (what the default "sub"
 * profile uses), and an installer script sees no key. */
export function cleanEnv(base = process.env) {
  return withoutSecrets(base);
}

// Where the official native installer puts the launcher (see the header), and that folder on the PATH of its updater.
export { nativeBinPath } from './claudebin.mjs';

/** The configured Claude Code program; the default name when the settings file cannot be read (doctor says why). */
function configuredBin() {
  try {
    return loadConfig().claudeBin || 'claude';
  } catch {
    return 'claude';
  }
}

/**
 * The Claude Code program to use: the configured `claudeBin` found on PATH, else (for the default name) the
 * native installer's location even when that folder is not on PATH yet. { path, onPath } or null.
 */
export function resolveClaude({ bin = configuredBin(), env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const found = which(bin, env, platform);
  if (found) return { path: found, onPath: !bin.includes('/') && !bin.includes('\\') };
  if (bin === 'claude') {
    const native = nativeBinPath(platform, home);
    if (which(native, env, platform)) return { path: native, onPath: false };
  }
  return null;
}

/** How Claude Code was installed, from the real path of its program. */
export function methodOf(realPath, platform = process.platform, exists = fs.existsSync) {
  const p = String(realPath || '').replace(/\\/g, '/');
  // Windows: npm's own claude.cmd (or .ps1) shim is a file, not a link: its folder holds node_modules with the package.
  if (platform === 'win32' && /\/claude\.(cmd|ps1)$/i.test(p) && exists(path.win32.join(path.win32.dirname(String(realPath)), 'node_modules', '@anthropic-ai', 'claude-code'))) return 'npm';
  // Windows folds letter case: C:\USERS\ALEX\.LOCAL\SHARE\CLAUDE\VERSIONS\… is the same folder.
  const flags = platform === 'win32' ? 'i' : '';
  if (new RegExp('/\\.local/share/claude/versions/', flags).test(p)) return 'native';
  // Windows: the native installer puts the program itself (a copy, not a link) at %USERPROFILE%\.local\bin\claude.exe.
  if (/\/\.local\/bin\/claude\.exe$/i.test(p)) return 'native';
  if (new RegExp('/node_modules/@anthropic-ai/claude-code(/|$)', flags).test(p)) return 'npm';
  return 'unknown';
}

/**
 * The version of the Claude Code at `realPath`, read from where it lives and without starting it: the native
 * install names its program by its version (…/claude/versions/2.1.325), an npm install has its package.json a
 * few folders up. null when the place does not tell.
 */
export function versionFromPath(realPath, readFile = (f) => fs.readFileSync(f, 'utf8')) {
  const p = String(realPath || '').replace(/\\/g, '/');
  const native = /\/claude\/versions\/(\d+\.\d+\.\d+)(?:\.exe)?(?:\/|$)/.exec(p);
  if (native) return native[1];
  const npm = /^(.*\/node_modules\/@anthropic-ai\/claude-code)(?:\/|$)/.exec(p);
  if (!npm) return null;
  try {
    const v = JSON.parse(readFile(`${npm[1]}/package.json`)).version;
    return typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** The installed Claude Code's version without running it (see versionFromPath), or null. For the launcher. */
export function claudeVersionQuick({ bin = configuredBin(), env = process.env } = {}) {
  try {
    const found = resolveClaude({ bin, env });
    return found ? versionFromPath(fs.realpathSync(found.path)) : null;
  } catch {
    return null;
  }
}

// The version of a Claude Code whose place does not tell it (often on Windows: the native installer copies the program
// out of its versions folder), asked of `claude --version` once per installed program and kept in the state folder
// with the program's size and time, so a changed program is asked again. Nobody waits for the answer: a start that
// finds none asks in the background and goes on without it (null); the next start reads what was kept.
const VERSION_FILE = () => path.join(stateDir(), 'claude-version.json');
const versionAsked = new Set();
/** The installed Claude Code's version: claudeVersionQuick's, else the one kept from an earlier ask, else null (and asked now, in the background). */
export function claudeVersionKnown({ bin = configuredBin(), env = process.env, platform = process.platform, exists, ask = askVersion } = {}) {
  const quick = claudeVersionQuick({ bin, env });
  if (quick) return quick;
  let file = null;
  try {
    if (platform === 'win32') file = resolveWindowsBin(bin || 'claude', env || {}, exists);
    if (!file) {
      const found = resolveClaude({ bin, env, platform });
      if (found) file = fs.realpathSync(found.path);
    }
  } catch {
    file = null;
  }
  if (!file) return null;
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  const mark = { path: file, size: st.size, mtimeMs: st.mtimeMs };
  let kept = null;
  try {
    kept = JSON.parse(fs.readFileSync(VERSION_FILE(), 'utf8'));
  } catch {
    kept = null;
  }
  if (kept && kept.path === mark.path && kept.size === mark.size && kept.mtimeMs === mark.mtimeMs && typeof kept.version === 'string' && VERSION_RE.test(kept.version)) return kept.version;
  const key = `${mark.path}|${mark.size}|${mark.mtimeMs}`;
  if (!versionAsked.has(key)) {
    versionAsked.add(key);
    const plan = platform === 'win32' ? windowsSpawnPlan(file, ['--version'], env || {}) : { command: file, args: ['--version'], options: {} };
    ask(plan, { env }, (text) => {
      const version = parseClaudeVersion(text);
      if (!version) return void versionAsked.delete(key); // asked again at the next start
      try {
        fs.mkdirSync(stateDir(), { recursive: true });
        const tmp = `${VERSION_FILE()}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify({ ...mark, version })}\n`);
        replaceFile(tmp, VERSION_FILE());
      } catch {
        /* asked again in a new process */
      }
    });
  }
  return null;
}
// One `--version` in the background: `done(text)` with what it printed ('' when it failed). It never holds the process open.
function askVersion(plan, { env }, done) {
  try {
    const child = execFile(plan.command, plan.args, { env, timeout: 20_000, windowsHide: true, maxBuffer: 1 << 20, ...plan.options }, (err, stdout, stderr) => done(err ? '' : `${stdout || ''}\n${stderr || ''}`));
    child.unref();
  } catch {
    done('');
  }
}
/** For tests: forget what was asked in this process. */
export const forgetVersionAsked = () => versionAsked.clear();

// Whether the installed Claude Code knows its restricted mode (`--restricted`: no tool that runs a command or reaches
// the network, the file tools kept to the working folder). Asked of its own help, once per installed program; a help
// that could not be read is asked again the next time, and counts as "does not know" until then.
const restrictedSeen = new Map();
/** A start plan ({ command, args, options }) run once: { ok, stdout } as capture gives it. */
const helpOfPlan = (plan, { env, timeout }) => new Promise((resolve) => {
  try {
    execFile(plan.command, plan.args, { env, timeout, windowsHide: true, maxBuffer: 8 << 20, ...plan.options }, (err, stdout) => resolve({ ok: !err, stdout: String(stdout || '') }));
  } catch {
    resolve({ ok: false, stdout: '' });
  }
});
export async function restrictedKnown({ bin = configuredBin(), env = process.env, run = capture, platform = process.platform, exists, runPlan = helpOfPlan } = {}) {
  let key = bin || 'claude';
  // Windows: an npm install is only a claude.cmd shim, which no program start finds by the bare name (ENOENT); the
  // help is asked through the same start plan a run uses (src/winspawn.mjs: a .cmd through cmd.exe).
  if (platform === 'win32') {
    const file = resolveWindowsBin(key, env || {}, exists);
    if (file) {
      if (restrictedSeen.has(file)) return restrictedSeen.get(file);
      const r = await runPlan(windowsSpawnPlan(file, ['--help'], env || {}), { env, timeout: 20_000 });
      const known = !!r.ok && /^\s+--restricted\b/m.test(r.stdout || '');
      if (r.ok) restrictedSeen.set(file, known);
      return known;
    }
  }
  try {
    const found = resolveClaude({ bin, env });
    if (found) key = fs.realpathSync(found.path);
  } catch {
    /* asked by its name */
  }
  if (restrictedSeen.has(key)) return restrictedSeen.get(key);
  const r = await run([bin || 'claude', '--help'], { env, timeout: 20_000 });
  const known = !!r.ok && /^\s+--restricted\b/m.test(r.stdout || '');
  if (r.ok) restrictedSeen.set(key, known);
  return known;
}
/** For tests: forget what was asked. */
export const forgetRestricted = () => restrictedSeen.clear();

/** "2.1.325 (Claude Code)" -> "2.1.325"; null when the text has no version. */
export function parseClaudeVersion(text) {
  const m = VERSION_RE.exec(String(text || ''));
  return m ? m[0] : null;
}

/** The release channel the user chose for Claude Code's own updates: 'latest' (default) or 'stable'. */
export function readChannel(dir = claudeDir()) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    return s && s.autoUpdatesChannel === 'stable' ? 'stable' : 'latest';
  } catch {
    return 'latest';
  }
}

/**
 * The channel an install follows. Homebrew's `claude-code` cask follows stable and `claude-code@latest` latest
 * (https://code.claude.com/docs/en/setup, "Homebrew"); everything else follows the user's setting.
 */
export function channelFor(realPath, configured = 'latest') {
  const p = String(realPath || '').replace(/\\/g, '/');
  if (/\/Caskroom\/claude-code@latest\//.test(p)) return 'latest';
  if (/\/Caskroom\/claude-code\//.test(p)) return 'stable';
  return configured;
}

/** Where to ask for the newest version: { kind: 'text' | 'npm', url }. */
export function latestSource(method, channel = 'latest') {
  const ch = channel === 'stable' ? 'stable' : 'latest';
  if (method === 'npm') return { kind: 'npm', url: `${REGISTRY}/-/package/${NPM_PACKAGE}/dist-tags`, tag: ch };
  return { kind: 'text', url: `${RELEASES}/${ch}` };
}

/** The releases file holds one version and nothing else; anything else (an error page) is no answer. */
export function parseLatestText(text) {
  const t = String(text || '').trim();
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(t) ? t : null;
}

/** The registry's dist-tags answer ({ latest, stable, next }) -> the version for the channel, or null. */
export function parseRegistryTags(json, tag = 'latest') {
  let o = json;
  if (typeof json === 'string') {
    try {
      o = JSON.parse(json);
    } catch {
      return null;
    }
  }
  const v = o && typeof o === 'object' ? o[tag] || (tag === 'stable' ? o.latest : null) : null;
  return typeof v === 'string' && parseLatestText(v) ? v : null;
}

// One cache per fetch function: a caller that looks "offline" on purpose (a stand-in fetch that always fails, as the
// onboarding check passes) must not leave its "unknown" in the cache that the real lookups read.
let lookupCaches = new WeakMap();
const cacheFor = (fetchImpl) => {
  if (!lookupCaches.has(fetchImpl)) lookupCaches.set(fetchImpl, new Map());
  return lookupCaches.get(fetchImpl);
};

/** Forget cached lookups (after an update, and in tests). */
export function clearLatestCache() {
  lookupCaches = new WeakMap();
}

/** The newest version for this install method and channel, or null when it cannot be found out. Cached, except when
 * `fresh` (Check now: the owner asked to look again). */
export async function latestVersion(method, channel, { fetchImpl = globalThis.fetch, now = Date.now(), fresh = false } = {}) {
  const src = latestSource(method, channel);
  const key = `${src.url}#${src.tag || ''}`;
  const lookupCache = cacheFor(fetchImpl);
  const hit = lookupCache.get(key);
  if (!fresh && hit && now - hit.at < (hit.value ? LOOKUP_TTL_MS : LOOKUP_FAIL_TTL_MS)) return hit.value;
  let value = null;
  try {
    const res = await fetchImpl(src.url, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS), headers: { accept: src.kind === 'npm' ? 'application/json' : 'text/plain' } });
    if (res.ok) {
      const body = await res.text();
      value = src.kind === 'npm' ? parseRegistryTags(body, src.tag) : parseLatestText(body);
    }
  } catch {
    value = null; // offline, DNS, timeout: we say "unknown", never guess
  }
  lookupCache.set(key, { at: now, value });
  return value;
}

/** How long `claude --version` may take: one that answers later is slow, not broken. */
export const VERSION_TIMEOUT_MS = 15_000;
/**
 * `claude --version` → { version, slow }. A failure is asked once more, so "does not run" means it failed twice in a
 * row; one that did not answer in time is slow (ended at the time limit) and not asked again.
 */
async function installedVersion(file, env, timeoutMs = VERSION_TIMEOUT_MS) {
  for (let i = 0; i < 2; i++) {
    const t0 = Date.now();
    const r = await capture([file, '--version'], { env, timeout: timeoutMs });
    const version = r.ok ? parseClaudeVersion(r.stdout || r.stderr) : null;
    if (version) return { version, slow: false };
    if (!r.ok && Date.now() - t0 >= timeoutMs - 100) return { version: null, slow: true };
  }
  return { version: null, slow: false };
}
/** The version alone (a string, or null): what an install or update reports as `version`. */
const versionNow = async (file, env) => (await installedVersion(file, env)).version;

/**
 * { installed, path, latest, method, updateAvailable }. `installed` and `path` are null when Claude Code is not
 * found; `latest` is null when it cannot be looked up (offline). Found but no version: also `slow` (it did not answer
 * within `versionTimeoutMs`) and `was` (the version its place tells, versionFromPath, or null).
 */
export async function claudeInfo({ env = process.env, fetchImpl, fresh = false, versionTimeoutMs = VERSION_TIMEOUT_MS } = {}) {
  const found = resolveClaude({ env });
  let installed = null;
  let slow = false;
  let method = 'unknown';
  let real = null;
  if (found) {
    ({ version: installed, slow } = await installedVersion(found.path, cleanEnv(env), versionTimeoutMs));
    real = found.path;
    try {
      real = fs.realpathSync(found.path);
    } catch {
      /* keep the path we have */
    }
    method = methodOf(real);
  }
  const latest = await latestVersion(method, channelFor(real, readChannel()), { fetchImpl, fresh });
  return {
    installed,
    path: found ? found.path : null,
    latest,
    method,
    updateAvailable: !!(installed && latest && compareVersions(latest, installed) > 0),
    ...(found && !installed ? { slow, was: versionFromPath(real) } : {}),
  };
}

/**
 * How to run the official installer that was saved to `file`: argv for this OS. `target` is optional
 * (stable | latest | a version).
 */
export function installerArgv({ platform = process.platform, file, target } = {}) {
  if (target != null && !TARGET_RE.test(target)) throw new Error(`"${target}" is not a version (like 2.1.89), "stable" or "latest"`);
  const extra = target ? [target] : [];
  if (platform === 'win32') return ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...extra];
  return ['bash', file, ...extra];
}

/** The installer script's address for this OS. */
export const installerUrl = (platform = process.platform) => (platform === 'win32' ? INSTALL_PS1 : INSTALL_SH);

/**
 * How to switch an existing install to `version`: an argv, or { error } when this install is managed by
 * something we should not go around (Homebrew, WinGet, apt...).
 */
export function versionPlan({ method, bin, version, platform = process.platform }) {
  if (!TARGET_RE.test(String(version || ''))) return { error: `"${version}" is not a version (like 2.1.89), "stable" or "latest".` };
  if (method === 'native') return { argv: [bin, 'install', version] };
  if (method === 'npm') return { argv: npmArgv(['install', '-g', `${NPM_PACKAGE}@${version}`], platform) };
  return {
    error:
      'This Claude Code was installed by a package manager (for example Homebrew, WinGet or apt). ' +
      'Change its version with that package manager, or remove it and install the official build with: hoprig claude install ' + version,
  };
}

/** Download the official installer script over https into a fresh temporary folder. Returns its path. */
export async function downloadInstaller({ platform = process.platform, fetchImpl = globalThis.fetch } = {}) {
  const url = installerUrl(platform);
  const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`could not download ${url}: HTTP ${res.status}`);
  if (res.url && !res.url.startsWith('https://')) throw new Error(`${url} redirected to a non-https address; not running it`);
  const text = await res.text();
  if (platform !== 'win32' && !text.startsWith('#!')) throw new Error(`${url} did not return an installer script`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-claude-'));
  const file = path.join(dir, platform === 'win32' ? 'install.ps1' : 'install.sh');
  fs.writeFileSync(file, text, { mode: 0o700 });
  return file;
}

/**
 * Claude Code's first-run onboarding (theme, "Press Enter to continue") marked done the way the tool records it after
 * its own first run: `hasCompletedOnboarding: true` in its settings file (CLAUDE_CONFIG_DIR/.claude.json, or
 * ~/.claude.json). Without it a session the dashboard starts on a computer where Hoprig installed the tool stands at
 * that screen with nobody to see it. Nothing else of the file changes; the file as it was is kept beside it first
 * (`.claude.json.hoprig-backup-<time>`); a file that is not a JSON object, or one marked already, is left as it is.
 * Only after an install Hoprig ran. → true when it was written.
 */
export function markOnboarded({ env = process.env, now = Date.now() } = {}) {
  const file = env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(env.HOME || os.homedir(), '.claude.json');
  try {
    let data = {};
    let mode = 0o600;
    let had = false;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
      mode = fs.statSync(file).mode & 0o777;
      had = true;
    } catch (e) {
      if (e.code !== 'ENOENT') return false;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.hasCompletedOnboarding === true) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (had) {
      const backup = `${file}.hoprig-backup-${new Date(now).toISOString().replace(/[:.]/g, '-')}`;
      fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(backup, mode);
    }
    data.hasCompletedOnboarding = true;
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode });
    replaceFile(tmp, file);
    return true;
  } catch {
    return false; // the onboarding then shows as before; the install stays done
  }
}

async function runInstaller(target, { onLine = () => {}, env = process.env, platform = process.platform, fetchImpl } = {}) {
  let file;
  const lines = [];
  const say = (l) => {
    lines.push(l);
    onLine(l);
  };
  try {
    file = await downloadInstaller({ platform, fetchImpl });
  } catch (e) {
    say(e.message);
    return { ok: false, version: null, output: lines.join('\n') };
  }
  try {
    const argv = installerArgv({ platform, file, target });
    const r = await stream(argv, { env: withNativeBin(forInstalls(env), { platform, always: true }), onLine: say });
    clearLatestCache();
    const found = resolveClaude({ env, platform });
    const version = found ? await versionNow(found.path, cleanEnv(env)) : null;
    if (r.ok && version) markOnboarded({ env });
    return { ok: r.ok && !!version, version, output: lines.join('\n') };
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
}

/** Install Claude Code the officially documented way for this OS (the native installer). */
export function claudeInstall({ onLine } = {}) {
  return runInstaller(undefined, { onLine });
}

/**
 * Install one version (or channel: stable | latest). With Claude Code already installed natively this is
 * `claude install <version>`; with an npm install it is npm; with nothing installed, the official installer.
 */
export async function claudeInstallVersion(version, { onLine = () => {} } = {}) {
  if (!TARGET_RE.test(String(version || ''))) {
    const output = `"${version}" is not a version (like 2.1.89), "stable" or "latest".`;
    onLine(output);
    return { ok: false, version: null, output };
  }
  const found = resolveClaude();
  if (!found) return runInstaller(version, { onLine });
  let real = found.path;
  try {
    real = fs.realpathSync(found.path);
  } catch {
    /* keep */
  }
  const plan = versionPlan({ method: methodOf(real), bin: found.path, version });
  if (plan.error) {
    onLine(plan.error);
    return { ok: false, version: await versionNow(found.path, cleanEnv(process.env)), output: plan.error };
  }
  const r = await stream(plan.argv, { env: withNativeBin(forInstalls(process.env), { always: true }), onLine });
  clearLatestCache();
  const now = await versionNow(found.path, cleanEnv(process.env));
  if (r.ok && now) markOnboarded();
  return { ok: r.ok, version: now, output: r.output };
}

/** `claude update`. Works for native, npm and package-manager installs alike (see the header). */
export async function claudeUpdate({ onLine = () => {} } = {}) {
  const found = resolveClaude();
  if (!found) {
    const output = 'Claude Code is not installed. Install it with: hoprig claude install latest';
    onLine(output);
    return { ok: false, version: null, output };
  }
  const r = await stream([found.path, 'update'], { env: withNativeBin(forInstalls(process.env), { always: true }), onLine });
  clearLatestCache();
  return { ok: r.ok, version: await versionNow(found.path, cleanEnv(process.env)), output: r.output };
}

/**
 * Read `claude auth status` (JSON; exit 0 = logged in, 1 = not). Returns { loggedIn: true|false|null, method, plan }.
 * null means "could not tell" (an old Claude Code without `auth status`, or an answer we do not understand).
 * Only the login method and the plan type ("pro", "max", "team", …: it decides whether usage figures exist) are
 * kept. The answer also names the account (e-mail, organisation): that part is read by parseAuthAccount, and only
 * for the owner's own page (claudeAccount).
 */
export function parseAuthStatus({ code, stdout }) {
  let j = null;
  try {
    j = JSON.parse(String(stdout || '').trim());
  } catch {
    j = null;
  }
  const method = j && typeof j.authMethod === 'string' ? j.authMethod : null;
  const plan = j && typeof j.subscriptionType === 'string' && /^[a-z0-9_-]{1,32}$/i.test(j.subscriptionType) ? j.subscriptionType.toLowerCase() : null;
  if (j && typeof j.loggedIn === 'boolean') return { loggedIn: j.loggedIn, method, plan: j.loggedIn ? plan : null };
  if (code === 0 && j) return { loggedIn: method !== 'none', method, plan: method !== 'none' ? plan : null };
  if (code === 1 && j) return { loggedIn: false, method, plan: null };
  return { loggedIn: null, method, plan: null };
}

const oneLine = (v, max) => (typeof v === 'string' && v.trim() ? v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : null);

/**
 * Who is signed in, from the same answer (Claude Code 2.1.325: "email", "orgName", "orgId"): { email, org, id }.
 * `id` tells one account from another (address and organisation); routerstate.mjs keeps only a salted fingerprint
 * of it, for noticing that another account signed in. All null when the answer names nobody (not signed in, an API
 * key, an older Claude Code).
 */
export function parseAuthAccount(stdout) {
  let j = null;
  try {
    j = JSON.parse(String(stdout || '').trim());
  } catch {
    j = null;
  }
  const email = j && j.loggedIn !== false ? oneLine(j.email, 200) : null;
  const org = j && j.loggedIn !== false ? oneLine(j.orgName, 120) : null;
  const orgId = j && j.loggedIn !== false ? oneLine(j.orgId, 80) : null;
  const who = [email, orgId || org].filter(Boolean);
  return { email, org, id: who.length ? who.join('\n').toLowerCase() : null };
}

/**
 * Another account is signed in than the last one seen: what was known about the earlier one's limits no longer
 * holds for the providers that use the stored sign-in. Their limit marks and usage figures go.
 */
function accountChanged() {
  for (const p of listProfiles()) {
    if (p.kind !== 'login' || ownFolder(p)) continue; // a folder of its own keeps its own account
    try {
      clearLimited(p.name);
      newSignIn(p.name); // its figures (the way back waits for a read of the new one), its refusal and its wall
    } catch {
      /* a state folder that cannot be written must not break a check */
    }
  }
}

async function askAuthStatus(env, remember) {
  const found = resolveClaude({ env });
  if (!found) return { s: { loggedIn: null, method: null, reason: 'Claude Code is not installed' }, account: { email: null, org: null, id: null }, changed: false };
  const r = await capture([found.path, 'auth', 'status', '--json'], { env: cleanEnv(env), timeout: 20_000 });
  const s = parseAuthStatus(r);
  const account = parseAuthAccount(r.stdout);
  // The answer is kept for the page (routerstate.mjs: providerFacts), which must not start a program per request.
  // `remember: false` for a run that may change nothing at all (setup --dry-run).
  let changed = false;
  if (remember) {
    try {
      ({ changed } = rememberLogin({ ...s, account: account.id }));
      if (changed) accountChanged();
    } catch {
      /* the answer still stands */
    }
  }
  return { s: s.loggedIn === null ? { ...s, reason: 'this Claude Code cannot report its login (update it)' } : s, account, changed };
}

/** Is an account logged in on this machine (the stored login, without any profile's variables)? */
export async function claudeLoginStatus({ env = process.env, remember = true } = {}) {
  return (await askAuthStatus(env, remember)).s;
}

/**
 * Notice soon that the stored sign-in changed outside the page — /login or /logout typed in a session, `claude auth
 * login` in a terminal — instead of at the half-hourly check: until the check runs, the earlier account's limit mark
 * stays, Home says "at its limit", and Auto mode passes the provider by. `check()` is cheap and meant to be called
 * every few seconds: it only looks at the modification time of Claude Code's credentials file (Linux and Windows
 * keep the sign-in there; Hoprig never reads it) and asks `claude auth status` (`ask`) once when it changed. Where
 * there is no such file (macOS keeps the sign-in in the Keychain, or nobody is signed in) a change cannot be seen,
 * so while a provider on the stored sign-in has a limit mark it asks every `blindEveryMs` (5 minutes) instead.
 * A token refresh rewrites the file as well; that costs one check, which finds the same account and clears nothing.
 */
export function signInWatch({
  file = path.join(claudeDir(), '.credentials.json'),
  ask = () => claudeLoginStatus(),
  marked = storedSignInMarked,
  platform = process.platform,
  now = Date.now,
  blindEveryMs = 5 * 60_000,
} = {}) {
  let asking = null;
  let askedAt = now(); // the server asks once at start anyway
  const look = () => {
    try {
      const st = fs.statSync(file);
      return `${st.mtimeMs}:${st.size}:${st.ino}`;
    } catch {
      return null;
    }
  };
  let last = look(); // what the file looked like at the last look; a change from now on counts
  const run = async () => {
    askedAt = now();
    try {
      await ask();
    } catch {
      /* the next change or the half-hourly check asks again */
    }
    last = look(); // what the check itself wrote (a refreshed token) is not another change
    asking = null;
  };
  return {
    check() {
      if (asking) return asking;
      const seen = look();
      const changed = seen !== last;
      last = seen;
      let due = false;
      if (!changed && (platform === 'darwin' || seen === null) && now() - askedAt >= blindEveryMs) {
        try {
          due = marked();
        } catch {
          due = false;
        }
      }
      return changed || due ? (asking = run()) : Promise.resolve();
    },
  };
}

/** A provider that uses the stored sign-in has a limit mark. */
function storedSignInMarked() {
  const marks = limitedProfiles();
  return listProfiles().some((p) => p.kind === 'login' && !ownFolder(p) && marks[p.name]);
}

/**
 * The same check with who is signed in: { loggedIn, method, plan, email, org, changed }. `changed`: another account
 * than the last one seen (its providers' limit marks and figures were cleared just now). For the owner's own page
 * only: nothing else may pass the address on, and it is never written to a file or a log.
 */
export async function claudeAccount({ env = process.env } = {}) {
  const { s, account, changed } = await askAuthStatus(env, true);
  return { ...s, email: s.loggedIn ? account.email : null, org: s.loggedIn ? account.org : null, changed };
}

/**
 * Sign out (`claude auth logout`; 2.1.325 prints one line and exits 0, signed in or not). Claude Code removes the
 * stored sign-in and what else it saved with it. Returns { ok, error? }; the next sign-in check tells the rest.
 */
export async function claudeLogout({ env = process.env } = {}) {
  const found = resolveClaude({ env });
  if (!found) return { ok: false, error: 'Claude Code is not installed' };
  const r = await capture([found.path, 'auth', 'logout'], { env: cleanEnv(env), timeout: 30_000 });
  if (r.code === 0) return { ok: true };
  const said = String(r.stderr || r.stdout || '').trim().split('\n').pop() || '';
  return { ok: false, error: said.slice(0, 200) || `claude auth logout ended with code ${r.code}` };
}

/** Start the browser sign-in in this terminal (`claude auth login`). Interactive only. */
export async function claudeLogin() {
  const found = resolveClaude();
  if (!found) return { ok: false };
  const r = await stream([found.path, 'auth', 'login'], { env: cleanEnv(process.env), interactive: true });
  return { ok: r.ok };
}
