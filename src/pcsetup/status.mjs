// `hoprig pc status`: what this computer has, what is missing, what needs attention — in the doctor's style.
// Every check returns { id, label, status, detail, fix, group } (status ok | fail | warn | info), and a check that a
// kit fixes carries `fixKit` (the dashboard's Fix button runs `pc setup --kits <kit>` for it) or, for an optional kit,
// `setupKit` (its button opens the Set up sheet with that kit ticked: nothing runs from the row itself). Nothing here
// changes anything or needs administrator rights, and no answer ever holds a key, a token or a file's content.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stateDir, tilde } from '../paths.mjs';
import { PRESSURE_FILE, pressureHigh } from '../server/memwatch.mjs';
import { claudeCheck, loginCheck } from '../setup/checks.mjs';
import { osName, showCommand } from '../setup/system.mjs';
import { detectKits, ghAuth, gitIdentity, sshKeys } from './detect.mjs';
import { KITS, buildPlan, kitCovered, listWords, stepLine } from './kits.mjs';
import { brokenText, javaHomeText } from './java.mjs';
import { extraSteps, optionalExtras } from './optional.mjs';
import { leftOutText } from './suggest.mjs';
import { isOwnCheckout, listRepos, repoState } from './projects.mjs';
import { rulesState } from './rules.mjs';
import { discoverChildren } from './workspace.mjs';

const r = (group, id, label, status, detail, fix = '', extra = {}) => ({ group, id, label, status, detail, fix, ...extra });
const GB = 1024 ** 3;
const gb = (n) => `${(n / GB).toFixed(n < 10 * GB ? 1 : 0)} GB`;

// ---------- updates and restart, per OS (all readable without administrator rights) ----------

/** Ubuntu's apt-check prints "<updates>;<security updates>" on stderr. */
export function parseAptCheck(text) {
  const m = /^(\d+);(\d+)$/m.exec(String(text || '').trim());
  return m ? { updates: Number(m[1]), security: Number(m[2]) } : null;
}
/** Ubuntu's own note of the updates (update-notifier writes it): "8 updates can be applied immediately." → 8, or null. */
export function parseUpdatesAvailable(text) {
  const m = /^(\d+) updates? can be applied immediately/m.exec(String(text || ''));
  return m ? Number(m[1]) : null;
}
const UPDATES_FILE = '/var/lib/update-notifier/updates-available';
/** `apt list --upgradable`: one "name/suite version arch [upgradable from: …]" line per package. */
export const parseAptList = (text) => String(text || '').split('\n').filter((l) => /\[upgradable from:/.test(l)).length;
/** `dnf check-update` / `checkupdates` / `apk version -l '<'`: one package per non-empty, non-header line. */
export const countLines = (text) => String(text || '').split('\n').filter((l) => /^\S+[\s.]+\S/.test(l.trim()) && !/^(Last metadata|Obsoleting|Security:|Installed|Upgrading|WARNING)/i.test(l.trim())).length;
/** `softwareupdate -l`: "* Label: …" lines; "Action: restart" or "[restart]" when one needs a restart. */
export function parseSoftwareUpdate(text) {
  const t = String(text || '');
  return { updates: (t.match(/^\s*\* Label:/gm) || []).length, restart: /Action: restart|\[restart\]/i.test(t) };
}

let macCache = null;

export async function updatesCheck(sys, { offline = false } = {}) {
  const name = osName(sys.platform);
  const label = 'Operating system';
  const say = (updates, restart, how) => {
    const parts = [name];
    if (updates === null) parts.push('updates not checked');
    else parts.push(updates ? `${updates} update${updates > 1 ? 's' : ''} waiting` : 'up to date');
    if (restart) parts.push('a restart is pending');
    return r('system', 'os', label, restart || updates ? 'warn' : 'ok', parts.join(' · '), updates ? how : restart ? 'Restart the computer when it suits you.' : '');
  };
  if (sys.platform === 'linux') {
    const restart = sys.exists('/var/run/reboot-required'); // a file read, always safe
    // offline skips the package-manager probe (which starts a real program), as the macOS branch skips softwareupdate.
    // Offline (Health reads it so): the count Ubuntu keeps in a file, so Health and Setup give one answer (a file read).
    if (offline && sys.pm === 'apt' && sys.exists(UPDATES_FILE)) {
      let text = '';
      try {
        text = sys.read ? sys.read(UPDATES_FILE) : fs.readFileSync(UPDATES_FILE, 'utf8');
      } catch {
        /* unreadable: not checked */
      }
      const n = parseUpdatesAvailable(text);
      if (n !== null) return say(n, restart, 'sudo apt update && sudo apt upgrade');
    }
    if (!offline && sys.pm === 'apt') {
      if (sys.exists('/usr/lib/update-notifier/apt-check')) {
        const c = parseAptCheck((await sys.run(['/usr/lib/update-notifier/apt-check'])).stderr);
        if (c) return say(c.updates, restart, 'sudo apt update && sudo apt upgrade');
      }
      const l = await sys.run(['apt', 'list', '--upgradable'], { timeout: 20_000 });
      return say(l.ok ? parseAptList(l.stdout) : null, restart, 'sudo apt update && sudo apt upgrade');
    }
    if (!offline && sys.pm === 'dnf') {
      const c = await sys.run(['dnf', 'check-update', '-q', '--cacheonly'], { timeout: 30_000 });
      const n = c.code === 100 ? countLines(c.stdout) : c.code === 0 ? 0 : null;
      const nr = sys.has('needs-restarting') ? (await sys.run(['needs-restarting', '-r'])).code === 1 : false;
      return say(n, restart || nr, 'sudo dnf upgrade');
    }
    if (!offline && sys.pm === 'pacman' && sys.has('checkupdates')) {
      const c = await sys.run(['checkupdates'], { timeout: 60_000 });
      return say(c.code === 0 ? countLines(c.stdout) : c.code === 2 ? 0 : null, restart, 'sudo pacman -Syu');
    }
    return say(null, restart, '');
  }
  if (sys.platform === 'darwin' && !offline) {
    // softwareupdate asks Apple's servers and takes half a minute: its answer is kept for an hour.
    if (!macCache || Date.now() - macCache.at > 3600_000) macCache = { at: Date.now(), c: await sys.run(['softwareupdate', '-l'], { timeout: 60_000 }) };
    const { c } = macCache;
    if (c.ok || c.stdout || c.stderr) {
      const s = parseSoftwareUpdate(`${c.stdout}\n${c.stderr}`);
      return say(s.updates, s.restart, 'Open System Settings → General → Software Update');
    }
  }
  return say(null, false, '');
}

// ---------- disks, memory, swap ----------

/** Free space of the disks that hold the home folder and the projects folder (one line per disk). */
export function diskChecks(dirs, statfs = (p) => fs.statfsSync(p)) {
  const seen = new Map();
  for (const d of dirs) {
    let p = d;
    while (p && !fs.existsSync(p) && path.dirname(p) !== p) p = path.dirname(p);
    try {
      const s = statfs(p);
      const key = `${s.type}:${s.blocks}:${s.bsize}`;
      if (!seen.has(key)) seen.set(key, { dir: d, size: s.blocks * s.bsize, free: s.bavail * s.bsize });
    } catch {
      /* unreadable: left out */
    }
  }
  return [...seen.values()].map(({ dir, size, free }, i) => {
    const frac = size ? free / size : 1;
    const status = free < 2 * GB || frac < 0.03 ? 'fail' : free < 10 * GB || frac < 0.1 ? 'warn' : 'ok';
    return r('system', `disk-${i}`, 'Disk', status, `${gb(free)} free of ${gb(size)} (holds ${tilde(dir)})`, status === 'ok' ? '' : 'Free some space: old downloads, caches (npm cache clean --force), unused Docker images (docker system prune).');
  });
}

/** Linux /proc/meminfo → { total, available, swapTotal, swapFree } in bytes. */
export function parseMeminfo(text) {
  const k = (n) => Number((new RegExp(`^${n}:\\s+(\\d+) kB`, 'm').exec(text) || [])[1]) * 1024;
  return { total: k('MemTotal'), available: k('MemAvailable'), swapTotal: k('SwapTotal'), swapFree: k('SwapFree') };
}
/** macOS `sysctl vm.swapusage`: "total = 2048.00M  used = 1024.00M  free = 1024.00M ..." */
export function parseSwapusage(text) {
  const n = (w) => {
    const m = new RegExp(`${w} = ([\\d.]+)([MG])`).exec(text);
    return m ? Number(m[1]) * (m[2] === 'G' ? GB : 1024 ** 2) : NaN;
  };
  return { swapTotal: n('total'), swapFree: n('free') };
}

export async function memoryChecks(sys) {
  let m = { total: os.totalmem(), available: os.freemem(), swapTotal: NaN, swapFree: NaN };
  if (sys.platform === 'linux' && sys.exists('/proc/meminfo')) m = { ...m, ...parseMeminfo(fs.readFileSync('/proc/meminfo', 'utf8')) };
  if (sys.platform === 'darwin') {
    // macOS keeps free memory as cache, so os.freemem() is always small; the kernel's own "memory free" level
    // (what memory pressure is judged by) is the honest figure.
    const lvl = Number((await sys.run(['sysctl', '-n', 'kern.memorystatus_level'])).stdout.trim());
    if (lvl > 0 && lvl <= 100) m.available = (m.total * lvl) / 100;
    m = { ...m, ...parseSwapusage((await sys.run(['sysctl', 'vm.swapusage'])).stdout) };
  }
  const frac = m.available / m.total;
  const out = [r('system', 'memory', 'Memory', frac < 0.05 ? 'warn' : 'ok', `${gb(m.available)} available of ${gb(m.total)}`, frac < 0.05 ? 'Close programs you do not need (hoprig pc shows the largest).' : '')];
  if (Number.isFinite(m.swapTotal)) {
    const used = m.swapTotal - m.swapFree;
    const full = m.swapTotal > 0 && used / m.swapTotal > 0.9;
    out.push(r('system', 'swap', 'Swap', full ? 'warn' : 'info', m.swapTotal ? `${gb(used)} used of ${gb(m.swapTotal)}` : 'none', full ? 'Swap is nearly full: the computer slows down. Close large programs.' : ''));
  }
  // The dashboard keeps one memory pressure sample a minute (server/memwatch.mjs): a line only when it was high.
  const high = sys.platform === 'linux' ? pressureHigh(readOr(pressureFile(sys)), Date.now()) : null;
  if (high) out.push(r('system', 'pressure', 'Memory pressure', 'warn', `programs waited for memory ${Math.round(high.some)} % of the minute at ${new Date(high.at).toTimeString().slice(0, 5)}: the computer was slow then`, 'Run large builds, dev servers and browsers one at a time, or on another computer (hoprig pc shows the largest).'));
  return out;
}

const pressureFile = (sys) => (sys.pressureFile !== undefined ? sys.pressureFile : `${stateDir()}/${PRESSURE_FILE}`);
const readOr = (f) => {
  try {
    return f ? fs.readFileSync(f, 'utf8') : '';
  } catch {
    return '';
  }
};

// ---------- clock ----------

/** Seconds between this clock and a server's Date header. */
export const clockOffset = (dateHeader, now = Date.now()) => (dateHeader ? Math.round((now - Date.parse(dateHeader)) / 1000) : null);

export async function clockCheck(sys, { offline = false, fetchImpl = globalThis.fetch } = {}) {
  if (sys.platform === 'linux' && sys.has('timedatectl')) {
    const t = await sys.run(['timedatectl', 'show', '-p', 'NTPSynchronized', '--value']);
    if (t.ok && /^(yes|no)$/.test(t.stdout.trim())) {
      const ok = t.stdout.trim() === 'yes';
      return r('system', 'clock', 'Clock', ok ? 'ok' : 'warn', ok ? 'in sync (NTP)' : 'not synchronised', ok ? '' : 'sudo timedatectl set-ntp true');
    }
  }
  if (offline) return r('system', 'clock', 'Clock', 'info', 'not checked (offline)');
  try {
    const res = await fetchImpl('https://github.com', { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    const off = clockOffset(res.headers.get('date'));
    if (off === null) return r('system', 'clock', 'Clock', 'info', 'not checked');
    const bad = Math.abs(off) > 60;
    return r('system', 'clock', 'Clock', bad ? 'warn' : 'ok', bad ? `${Math.abs(off)} s ${off > 0 ? 'ahead' : 'behind'}` : 'in sync', bad ? 'Turn on "set time automatically" in the system settings.' : '');
  } catch {
    return r('system', 'clock', 'Clock', 'info', 'not checked (no network)');
  }
}

// ---------- kits, GitHub, Claude Code, projects ----------

const STATE_MARK = { ok: 'ok', missing: 'fail', old: 'warn', na: 'info', offpath: 'info' }; // off this shell's PATH only: nothing that Hoprig starts lacks it

export function kitChecks(found, sys, extras = null) {
  const out = [];
  for (const kit of KITS) {
    const optional = !kit.defaultOn;
    // A fix runs `pc setup --kits <kit>`: every missing item of the kit, not only the row's. So a row's fix is the kit's
    // whole plan. An optional kit is never installed from its row: its button opens "Set up this computer" with that kit
    // ticked (`setupKit`), where its commands, MariaDB's start and the PHP note are shown before the one yes.
    const plan = (found[kit.id] || []).some((i) => i.state === 'missing') ? buildPlan([kit.id], found, sys, { extra: extraSteps(extras) }) : null;
    let told = false; // the suggestion is said once per kit, on its first missing row
    for (const it of found[kit.id] || []) {
      if (it.state === 'na' || it.id === 'identity' || it.id === 'signin') continue;
      const status = it.state === 'missing' && optional ? 'info' : STATE_MARK[it.state];
      // A kit whose plan installs nothing here (fvm without Flutter's dart, no package manager) gets no button: its
      // row says what comes first instead of offering an Install that installs nothing. Only an optional kit's row
      // becomes a note: a default kit's missing item (git with no package manager) stays among the things to fix.
      const only = (kit.items.find((x) => x.id === it.id) || {}).foundOnly; // found, never installed (Android Studio)
      const nothing = it.state === 'missing' && (only || !plan.steps.length);
      const none = nothing && optional;
      const why0 = nothing ? (plan.cannot.find((c) => c.item === it.id) || plan.cannot[0] || {}).why : null;
      const fix = it.state === 'missing'
        ? nothing ? '' : !optional ? plan.steps.map((s) => stepLine(s, showCommand)).join(' && ') : `hoprig pc setup --kits ${kit.id}`
        : it.state === 'old' ? oldFix(it.id) : it.state === 'offpath' ? it.fix : '';
      // An optional kit a project here would use says why ("suggested: shop has composer.json"); it stays optional.
      const why = optional && it.state === 'missing' && extras && !told ? (extras.suggested || []).filter((x) => x.kit === kit.id).map((x) => x.reason) : [];
      if (why.length) told = true;
      const okText = it.version ? `${it.version}${it.detail && optional ? ` · ${it.detail}` : ''}` : it.detail || 'present';
      // Nothing to install here: the reason is said once, in the row's words (no command line under it).
      const said = nothing ? why0 || 'Hoprig has no way to install it on this computer.' : it.detail;
      const missText = optional ? `not installed (optional)${said ? `: ${said}` : ''}${why.length ? ` · suggested: ${why.join('; ')}` : ''}` : said || 'missing';
      out.push(r(`kit:${kit.id}`, `${kit.id}.${it.id}`, it.name, status, it.state === 'ok' ? okText : it.state === 'old' || it.state === 'offpath' ? `${it.version} ${it.detail}` : missText, fix, it.state === 'missing' ? none ? { note: true } : nothing ? {} : optional ? { setupKit: kit.id } : { fixKit: kit.id } : {}));
    }
  }
  return out;
}

/**
 * The PHP note of each PHP project (a warning when the PHP here, or the one the kit would install, does not fit: the same
 * '!' pc setup shows), the Java line, and on
 * Windows one line that the optional kits are not covered there.
 */
export function extraChecks(extras, platform) {
  const out = [];
  for (const [i, n] of ((extras && extras.php) || []).entries()) {
    const bad = ['newer', 'older', 'other'].includes(n.verdict);
    out.push(r('kit:php', `php.note-${i}`, `PHP for ${n.where ? `${n.project}/${n.where}` : n.project}`, n.verdict === 'fits' ? 'ok' : bad ? 'warn' : 'info', n.text, n.offer ? showCommand(n.offer.argv) : '', { note: true }));
  }
  if (extras && extras.leftOut) out.push(r('system', 'projects-left-out', 'Projects read', 'info', leftOutText(extras.leftOut), '', { note: true }));
  const not = KITS.filter((k) => !kitCovered(k, platform)).map((k) => k.title);
  if (not.length) out.push(r('system', 'optional-windows', 'Optional kits', 'info', `${listWords(not)}: not covered on Windows (Hoprig does not set them up there)`));
  const j = extras && extras.java;
  // A Java that works beside a JAVA_HOME that does not is a warning, so what to do is shown on the Setup tab and in pc
  // status (neither shows a fix under a row that is fine); still a note, never "to fix". The sentence goes with the
  // row's words and only the export line is the command (the page draws a fix as a command to type).
  if (j && j.staleJavaHome) out.push(r('java', 'java', 'Java', 'warn', [j.text, brokenText(j), j.javaHomeHint].filter(Boolean).join(' '), j.javaHome || '', { note: true }));
  else if (j) out.push(r('java', 'java', 'Java', j.state === 'ok' ? 'ok' : 'info', [j.text, brokenText(j)].filter(Boolean).join(' '), javaHomeText(j), { note: true }));
  return out;
}

const oldFix = (id) => (id === 'node' ? 'nvm install --lts   (or: https://nodejs.org/en/download)' : id === 'python' ? 'Install a supported Python: https://www.python.org/downloads/' : '');

export async function githubChecks(sys) {
  const [id, auth] = await Promise.all([gitIdentity(sys), ghAuth(sys)]);
  const keys = sshKeys(sys);
  // Offline (ghAuth): the sign-in is not asked, as the clock is not; its kit stays known for Setup's Fix (it asks offline).
  const off = auth.unchecked === true;
  return [
    r('kit:github', 'identity', 'Commit name and e-mail', id.name && id.email ? 'ok' : 'warn', id.name && id.email ? `${id.name} <${id.email}>` : 'not set', id.name && id.email ? '' : 'git config --global user.name "Your Name" && git config --global user.email you@example.com', id.name && id.email ? {} : { fixKit: 'github' }),
    off ? r('kit:github', 'signin', 'GitHub sign-in', 'info', auth.reason, '', { fixKit: 'github' })
      : r('kit:github', 'signin', 'GitHub sign-in', auth.signedIn ? 'ok' : 'warn', auth.signedIn ? `signed in as ${auth.account}` : auth.reason || 'not signed in', auth.signedIn ? '' : sys.has('gh') ? 'gh auth login' : 'hoprig pc setup --kits github', auth.signedIn ? {} : { fixKit: 'github' }),
    r('kit:github', 'sshkey', 'SSH key', keys.length ? 'ok' : 'info', keys.length ? `${keys.join(', ')} (public key present)` : auth.signedIn ? 'none (not needed: gh signs git in over https)' : 'none', keys.length || auth.signedIn || off ? '' : 'ssh-keygen -t ed25519   then add ~/.ssh/id_ed25519.pub at https://github.com/settings/ssh/new'),
  ];
}

export async function claudeChecks(sys, { offline = false, remember = true } = {}) {
  try {
    const cc = await import('../claudecode.mjs');
    const info = await cc.claudeInfo({ env: sys.env, fetchImpl: offline ? async () => ({ ok: false }) : undefined });
    const login = await cc.claudeLoginStatus({ env: sys.env, remember }); // remember: false for a look that changes nothing (doctor)
    let profiles = [];
    try {
      profiles = await (await import('../setup/uses.mjs')).profilesSeen(); // no key made for a hub's rows: a look changes nothing
    } catch {
      /* no profiles folder yet */
    }
    return [claudeCheck(info), loginCheck(login, profiles)].map((c) => ({ ...c, group: 'claude' })).concat(rulesCheck());
  } catch (e) {
    return [r('claude', 'claude', 'Claude Code', 'warn', `could not be checked: ${e.message}`)];
  }
}

/**
 * The offered coding tools Hoprig installs into its own tools folder (OpenCode): fine when there, an optional extra with an
 * Install button when not (POST /api/pcsetup/tool). `tools`: the descriptors (src/codetools; tests pass stand-ins).
 */
export async function codingToolChecks(tools = null) {
  const list = tools || (await import('../codetools/index.mjs')).TOOLS.filter((t) => t.managed);
  return list.map((t) => {
    const v = t.installedVersion();
    return v
      ? r('codetools', `tool.${t.id}`, t.name, 'ok', `${v} (Hoprig's tools folder)`)
      : r('codetools', `tool.${t.id}`, t.name, 'info', 'not installed (optional: another coding tool)', `hoprig tools install ${t.id}`, { action: 'tool-install', tool: t.id });
  });
}

/** The opt-in working rules (rules.mjs): information when not added; a warning while an earlier version's import
 * line is still in CLAUDE.md (it points at a file that moved), or while the file is an earlier Hoprig text. */
export function rulesCheck(state = rulesState()) {
  if (state.oldBlock) return r('claude', 'rules', 'Working rules', 'warn', `an old import line in ${tilde(state.claudeMd)} is no longer needed`, state.symlinked ? `remove the Hoprig block from ${state.claudeMd}` : 'hoprig pc setup --rules', state.symlinked ? {} : { action: 'rules' });
  if (state.older) return r('claude', 'rules', 'Working rules', 'warn', `${tilde(state.rules)} is an earlier Hoprig text (not edited)`, 'hoprig pc setup --rules', { action: 'rules' });
  if (state.installed) return r('claude', 'rules', 'Working rules', 'ok', `${tilde(state.rules)}${state.edited ? ' (your edited copy)' : ''}`);
  return r('claude', 'rules', 'Working rules', 'info', 'not added (optional: a good set of rules for Claude, yours to edit)', 'hoprig pc setup --rules', { action: 'rules' });
}

export async function projectChecks(dir, run) {
  if (!fs.existsSync(dir)) return [r('projects', 'projects', 'Projects folder', 'info', `${tilde(dir)} does not exist yet`, 'hoprig pc setup   (it asks where your projects live)')];
  const repos = listRepos(dir);
  const out = [r('projects', 'projects', 'Projects folder', 'ok', `${tilde(dir)} · ${repos.length} repositor${repos.length === 1 ? 'y' : 'ies'}`)];
  const states = await Promise.all(repos.map((d) => repoState(d, run)));
  for (const s of states) {
    out.push(repoLine(s));
    // A project workspace: its code repositories under it (the parent tracks only code/.gitignore).
    for (const c of await discoverChildren(s.dir, run)) out.push(repoLine({ ...(await repoState(path.join(s.dir, c.dir), run)), dir: path.join(s.dir, c.dir) }, 'projects', `${path.basename(s.dir)}/${c.dir}`));
  }
  return out;
}

/** One repository as a status line: branch, changes, ahead/behind (counts only). */
export function repoLine(s, group = 'projects', name = path.basename(s.dir)) {
  if (!s.ok) return r(group, `repo:${name}`, name, 'warn', s.error);
  const parts = [s.branch];
  if (s.changes) parts.push(`${s.changes} uncommitted change${s.changes > 1 ? 's' : ''}`);
  if (s.ahead) parts.push(`${s.ahead} to push`);
  if (s.behind) parts.push(`${s.behind} to pull`);
  if (!s.upstream) parts.push(isOwnCheckout(s.dir) ? 'the local branch this Hoprig runs from' : 'no upstream');
  return r(group, `repo:${name}`, name, 'info', parts.join(' · '), '', { repo: { branch: s.branch, changes: s.changes, ahead: s.ahead, behind: s.behind, upstream: Boolean(s.upstream) } });
}

/** Every check. Slow ones run in parallel. */
export async function pcStatus({ sys: given, offline = false, projects, fetchImpl, remember = true } = {}) {
  // Offline: no look on the network, the GitHub sign-in's either (detect.mjs ghAuth).
  const sys = offline ? { ...given, offline: true } : given;
  const found = await detectKits(sys);
  const [os1, mem, clock, gh, claude, tools, proj, extras] = await Promise.all([
    updatesCheck(sys, { offline }),
    memoryChecks(sys),
    clockCheck(sys, { offline, fetchImpl }),
    githubChecks(sys),
    claudeChecks(sys, { offline, remember }),
    codingToolChecks(),
    projectChecks(projects, sys.run),
    optionalExtras(sys, projects, found).catch(() => null),
  ]);
  const kits = kitChecks(found, sys, extras);
  const more = extraChecks(extras, sys.platform);
  const phpAt = kits.findLastIndex((c) => c.group === 'kit:php') + 1;
  kits.splice(phpAt || kits.length, 0, ...more.filter((c) => c.group === 'kit:php'));
  const ghAt = kits.findLastIndex((c) => c.group === 'kit:github') + 1;
  kits.splice(ghAt, 0, ...gh);
  return [os1, ...diskChecks([sys.home, projects]), ...mem, clock, ...more.filter((c) => c.group === 'system'), ...kits, ...more.filter((c) => c.group === 'java'), ...claude, ...tools, ...proj];
}

export const GROUPS = { system: 'System', ...Object.fromEntries(KITS.map((k) => [`kit:${k.id}`, k.title])), java: 'Java', claude: 'Claude Code', codetools: 'Coding tools', projects: 'Projects' };
export const exitCode = (checks) => (checks.some((c) => c.status === 'fail') ? 1 : 0);
