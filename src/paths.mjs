// Where hoprig keeps things. Every location can be moved with an environment variable; nothing is hard-coded
// to one machine. Functions (not constants) so a test can change the environment between calls.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataFolder } from './gateway/datafolder.mjs';

const env = process.env;
const home = () => os.homedir();

const windows = process.platform === 'win32';

/**
 * Settings and profiles: $HOPRIG_CONFIG_DIR, else $XDG_CONFIG_HOME/hoprig, else ~/.config/hoprig
 * (on Windows %APPDATA%\hoprig).
 */
export const configDir = () =>
  env.HOPRIG_CONFIG_DIR ||
  (env.XDG_CONFIG_HOME
    ? path.join(env.XDG_CONFIG_HOME, 'hoprig')
    : windows && env.APPDATA
      ? path.join(env.APPDATA, 'hoprig')
      : path.join(home(), '.config', 'hoprig'));

/** One `<name>.env` file per profile: $HOPRIG_PROFILES_DIR, else <configDir>/profiles. */
export const profilesDir = () => env.HOPRIG_PROFILES_DIR || path.join(configDir(), 'profiles');

export const configFile = () => path.join(configDir(), 'config.json');

/**
 * Hoprig's key folders, in the order of keywall.mjs keyFolders (which says what each holds and guards them). Beside
 * the keys themselves: a restore's stage (<state>/backup-in), the files a move or a restore replaced (<state>/move-kept),
 * and a move's own folders, each of which holds a plain bundle with the providers' keys for a while (move-in: the
 * stage on the new computer; move-out: the bundle before it is sealed; move-backup: the bundle before it is sealed to
 * this computer's own key). Last, Desk's two folders (src/desk/paths.mjs): its keys and its customers' data.
 */
export const keyDirs = () => [profilesDir(), path.join(configDir(), 'connectors'), path.join(stateDir(), 'connectors', 'run'), path.join(configDir(), 'host'), path.join(configDir(), 'store'),
  path.join(configDir(), 'team'), path.join(configDir(), 'calendar'),
  path.join(configDir(), 'backup'), path.join(stateDir(), 'backup-in'), path.join(stateDir(), 'move-kept'), path.join(configDir(), 'ssh-keys'),
  path.join(stateDir(), 'move-in'), path.join(stateDir(), 'move-out'), path.join(stateDir(), 'move-backup'),
  path.join(stateDir(), 'part-servers'), path.join(stateDir(), 'setup-servers'), path.join(stateDir(), 'addons', 'fixed-link'), path.join(dataFolder(env, home()), 'db_backups'),
  path.join(configDir(), 'desk'), path.join(stateDir(), 'desk')];

/**
 * Hoprig's single key files, after keyDirs in keywall.mjs keyFolders (which says what each holds): each lies beside
 * files that hold no key, so its folder stays readable. Also the sign-ins Hoprig moves for the coding tools and the
 * gateway's own keys and database, which Hoprig moves and restores. SECURITY.md names them.
 */
export const keyFiles = () => {
  const gw = dataFolder(env, home());
  return [path.join(configDir(), 'dashboard-password.txt'), path.join(configDir(), 'machines.json'), path.join(configDir(), 'joined.json'), path.join(configDir(), 'work-access.json'), path.join(configDir(), 'notify-push.json'),
    path.join(stateDir(), 'assistant-token'), path.join(stateDir(), 'transfer-keys.json'), path.join(stateDir(), 'ship', 'computer.key'), path.join(stateDir(), 'hubprov-hubs.json'),
    path.join(stateDir(), 'devices.json'), path.join(stateDir(), 'codetools', 'codex-server.secret'), path.join(stateDir(), 'codetools', 'opencode-server.secret'),
    path.join(claudeDir(), '.credentials.json'), path.join(env.CODEX_HOME || path.join(home(), '.codex'), 'auth.json'), path.join(home(), '.cloudflared', 'cert.pem'),
    ...['cli-token', 'server.env', 'storage.sqlite', 'storage.sqlite-wal', 'storage.sqlite-shm'].map((n) => path.join(gw, n))];
};

/**
 * Runtime state (who runs where, last used profile): $HOPRIG_STATE_DIR, else $XDG_STATE_HOME/hoprig, else
 * ~/.local/state/hoprig (on Windows %LOCALAPPDATA%\hoprig\state).
 */
export const stateDir = () => stateDirOf(env, home());

/**
 * stateDir by the same rule for the environment `e` of a process (another one's, read from the system: ownstate.mjs);
 * `homeDir` when it names no HOME.
 */
export const stateDirOf = (e, homeDir = e.HOME || home()) =>
  e.HOPRIG_STATE_DIR ||
  (e.XDG_STATE_HOME
    ? path.join(e.XDG_STATE_HOME, 'hoprig')
    : windows && e.LOCALAPPDATA
      ? path.join(e.LOCALAPPDATA, 'hoprig', 'state')
      : path.join(homeDir, '.local', 'state', 'hoprig'));

/** One JSON file per running launcher. */
export const runsDir = () => path.join(stateDir(), 'runs');

/**
 * The coding tools Hoprig installs itself (Codex, OpenCode): one npm prefix per tool under $HOPRIG_TOOLS_DIR, else
 * <stateDir>/tools. Never a global install.
 */
export const toolsDir = () => env.HOPRIG_TOOLS_DIR || path.join(stateDir(), 'tools');

/** The per-launch settings file handed to Claude Code (our hooks), one per running launcher. */
export const hookSettingsDir = () => path.join(stateDir(), 'hook-settings');

/** Claude Code's own folder. Sessions live in <claudeDir>/projects, shared by every profile. */
/** This computer's host name as the dashboard tells it (HOPRIG_HOSTNAME: the demo's made-up one). */
export const hostName = () => env.HOPRIG_HOSTNAME || os.hostname();
export const claudeDir = () => env.CLAUDE_CONFIG_DIR || path.join(home(), '.claude');

/**
 * The workspace (docs/WORKSPACE.md): $HOPRIG_WORKSPACE_DIR, else the "workspaceDir" setting (read in
 * src/workspace/layout.mjs, which knows the settings file), else ~/Workspace.
 */
export const workspaceEnvDir = () => env.HOPRIG_WORKSPACE_DIR || null;
export const defaultWorkspaceDir = () => path.join(home(), 'Workspace');

/** Absolute path of the hoprig executable script (bin/hoprig.mjs). */
export const binFile = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'hoprig.mjs');

/** The small program Claude Code starts for a hook event (bin/hoprig-hook.mjs): `hoprig hook` without the rest. */
export const hookFile = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'hoprig-hook.mjs');

/** The small program Claude Code starts for a chat's own MCP server (bin/hoprig-mcp.mjs): `hoprig mcp` without the rest. */
export const mcpFile = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'hoprig-mcp.mjs');

// Where Hoprig comes from: the one place the install, the update and the lookup of the newest version all read, so
// they cannot drift apart (install.sh and install.ps1 carry the same address; a test holds them to it). Today that
// is the public repository's main branch: npm installs its tarball directly, and the newest version is the one in
// package.json on that branch. When the package is published on npm, this becomes the package name, and the
// lookup in src/setup/selfupdate.mjs asks npm instead.
const REPO = 'allswebtech/hoprig';
const BRANCH = 'main';
const SOURCE = Object.freeze({
  /** what `npm install -g` is given */
  package: `https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz`,
  /** the package.json that install would get, read for its version */
  versionFile: `https://raw.githubusercontent.com/${REPO}/${BRANCH}/package.json`,
});
export const hoprigSource = () => SOURCE;
/** The one-line installer for macOS and Linux. */
export const INSTALL_SCRIPT_URL = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/install.sh`;

/** `~/x` for display. */
export const tilde = (p) => (p === home() || p.startsWith(home() + path.sep) ? '~' + p.slice(home().length) : p);

/**
 * Hoprig's own folders on this computer: its settings (configDir, which holds the profiles), its runtime state
 * (stateDir, which holds the runs, the handed hook settings and the coding tools Hoprig installs — all under it, so
 * one entry covers them), and the directory Hoprig is installed in (the parent of bin/). An administrator command of
 * Tia's that would write any of these is refused with no card at every level, Full too, since it could switch a
 * safety rule of Hoprig's off: the run_command administrator path passes this list to adminRefusal / sudoArgv
 * (src/assistant/adminrefused.mjs), which stays pure and reads no real path of its own. It is the same set the hook's
 * wall protects (src/hook.mjs places().hoprig); keep them in step.
 */
export const hoprigOwnDirs = () => [configDir(), stateDir(), path.dirname(path.dirname(hookFile()))];
