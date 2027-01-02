// Desk (docs/DESK.md) as an add-on: the WhatsApp inbox runs as its own process beside the dashboard, OFF until the owner
// turns it on (Settings, Add-ons, Desk; or `hoprig desk on`).
//
//   install()  copies Desk's package.json and exact lock into <tools>/desk and runs `npm ci --ignore-scripts` there
//              (src/desk/deps.mjs installPlan), with no secret in npm's environment and a throwaway HOME: a user who never
//              turns Desk on gets none of its libraries.
//   start()    makes both Desk folders (mode 700) before the process starts (its permission flags name their real
//              paths), the local key (src/desk/localapi.mjs), Desk's Work token, then starts src/desk/cli.mjs serve
//              under Node's permission model (deskNodeFlags): as a user service (hoprig-desk.service, a launchd agent) when the
//              dashboard runs as one, so a dashboard restart never drops a WhatsApp link; else as a detached child that
//              the dashboard ends when it stops (always on Windows). Its environment is built from a short list of names: no
//              provider key, no token. Then Desk's name goes on the public link (fixedlink.mjs: one ingress rule and one
//              DNS record under the Custom address; else the second temporary address).
//   stop()     the process ends and its service file goes; Desk's data, keys and libraries stay.
//   pause()    the process ends and nothing else changes (a restore): the owner's setting, the service file and Desk's
//              name on the public link stay; start() brings it back, and so does the dashboard's next start.
//              Both wait until the process has ended (a bound, then SIGKILL): its store is never replaced under it.
//   status()   installed, running, its address, and what waits (Desk's own `GET /local/status`, over its local socket).
// Every program this starts (npm, systemctl, launchctl, Desk itself) goes through a stand-in a test can pass (makeDesk).
import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, saveConfig } from '../config.mjs';
import { stateDir, toolsDir } from '../paths.mjs';
import { takeLock } from '../codetools/lock.mjs';
import { filedProcess, askedAfter, system } from '../procid.mjs';
import { forInstalls, withoutSecrets } from '../secretenv.mjs';
import { capture, npmArgv, showCommand, stream } from '../setup/system.mjs';
import { psArgs } from '../winend.mjs';
import { serviceInstalled } from '../server/service/index.mjs';
import { DASHBOARD_SCORE, atScore, keepOwnScore } from '../server/service/oomscore.mjs';
import { inScope, scopesForChat, scopesOn, startInScope } from '../server/service/scopes.mjs';
import { createWorkToken, listWorkTokens } from '../work/access.mjs';
import { DESK_PORT, deskDataDir, deskKeyDir, deskSocket, deskToolsDir, restoredFile, socketTooLong } from '../desk/paths.mjs';
import { deskNodeFlags, installDir, installPlan, installed, stageInstall } from '../desk/deps.mjs';
import { callDesk, makeLocalKey, readLocalKey } from '../desk/localapi.mjs';
import { dashboardPort } from './cloudflared.mjs';
import { DESK_ADDON, fixedStatus } from './fixedlink.mjs';
import { makeService, removalPlan, removeService, serviceNow, servicePid, servicePlan } from './gatewayservice.mjs';
import { customStep, readSwitch, temporaryStep } from './linkswitch.mjs';
import { serviceStatus as temporaryService, stopService as stopTemporary } from './publiclink.mjs';

export const ID = DESK_ADDON;
/** The name of the Work token Desk's "Make a task" writes through (src/work/access.mjs): the owner can revoke it there. */
export const WORK_TOKEN_NAME = 'Desk';
const START_WAIT_MS = 30_000;
// How long a stop waits for Desk to end after its signal (it closes its numbers and stores), then after SIGKILL.
const END_WAIT_MS = 10_000;
const KILL_WAIT_MS = 3_000;
const LOOK_MS = 2_000;
const CACHE_MS = 10_000;

/** config.json `desk`: { on, port } (port: Desk's own, 7436 unless set). Everything else of Desk lives in its store. */
export function deskSettings(cfg = loadConfig()) {
  const d = cfg && cfg.desk && typeof cfg.desk === 'object' ? cfg.desk : {};
  const port = Number(d.port);
  return { on: d.on === true, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DESK_PORT, restored: d.restored === true };
}
const saveDesk = (patch) => {
  const cur = deskSettings();
  const next = { on: cur.on, port: cur.port, ...(cur.restored ? { restored: true } : {}), ...patch };
  if (!next.restored) delete next.restored;
  saveConfig({ desk: next });
};

/** The name Desk gets under the owner's Custom name: pc.example.com gives pc-desk.example.com, example.com desk.example.com. */
export function deskName(hostname) {
  const labels = String(hostname || '').toLowerCase().split('.');
  if (labels.length < 2 || labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  const name = labels.length === 2 ? `desk.${labels.join('.')}` : `${labels[0]}-desk.${labels.slice(1).join('.')}`;
  return name.split('.')[0].length <= 63 && name.length <= 253 ? name : null;
}

/**
 * Desk's own public address: { url, kind: custom | temporary | none }. Custom: its entry on the Custom address; temporary:
 * the second temporary address while it leads to Desk's port (only the owner uses that one: it changes at every start).
 */
export function deskAddress({ fixed = fixedStatus, temporary = temporaryService, port = deskSettings().port } = {}) {
  const f = fixed() || {};
  const e = f.mode === 'named' ? (f.extra || []).find((x) => x.addon === DESK_ADDON) : null;
  if (e) return { url: e.url, kind: 'custom' };
  const t = temporary();
  if (t && Number(t.port) === Number(port) && t.url) return { url: t.url, kind: 'temporary' };
  return { kind: 'none' };
}

// The names a Desk process gets from the dashboard's environment: where it runs, its language and time; nothing else.
const PASSED = ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'TMPDIR',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TZ', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'HOPRIG_CONFIG_DIR', 'HOPRIG_STATE_DIR', 'HOPRIG_TOOLS_DIR', 'HOPRIG_HOSTNAME'];
// HOPRIG_HOSTNAME: the computer's name as the dashboard shows it, which Delete Desk's data asks for (paths.mjs hostName).
const HOPRIG_DIRS = ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'HOPRIG_CONFIG_DIR', 'HOPRIG_STATE_DIR', 'HOPRIG_TOOLS_DIR', 'HOPRIG_HOSTNAME'];

/**
 * What Desk's process is told: the dashboard's loopback address (HOPRIG_DESK_DASHBOARD, src/desk/localapi.mjs
 * dashboardBase), its port (HOPRIG_DESK_PORT), and the folder variables Hoprig's paths are read from. `full`: also
 * the plain names a program needs to run (a child); a service gets those from its manager.
 */
export function deskEnv(base = process.env, { dashboard = dashboardPort(), port = deskSettings().port, full = true } = {}) {
  const out = {};
  for (const k of full ? PASSED : HOPRIG_DIRS) if (typeof base[k] === 'string' && base[k] !== '') out[k] = base[k];
  out.HOPRIG_DESK_DASHBOARD = `http://127.0.0.1:${dashboard}/`;
  out.HOPRIG_DESK_PORT = String(port);
  return withoutSecrets(out);
}

/**
 * Where Hoprig's own packages (ws, which Desk's server loads) really are, when that is outside the install folder (a
 * node_modules linked from elsewhere): Desk needs a read allow of its own there. → [] or one flag.
 */
export function packagesAllow(install = installDir()) {
  let real;
  try {
    real = fs.realpathSync(path.join(install, 'node_modules'));
  } catch {
    return [];
  }
  let root;
  try {
    root = fs.realpathSync(install);
  } catch {
    root = path.resolve(install);
  }
  return real === path.join(root, 'node_modules') || real.startsWith(root + path.sep) ? [] : [`--allow-fs-read=${real}`];
}

/** The command line of Desk's process: this Node, the permission flags, then its main script (src/desk/cli.mjs serve). */
export const deskArgv = ({ node = process.execPath, flags = deskNodeFlags(), port = deskSettings().port } = {}) => [node, ...flags, ...packagesAllow(), path.join(installDir(), 'src', 'desk', 'cli.mjs'), 'serve', '--port', String(port)];

/** The file a Desk that the dashboard started keeps its process in (not a service): { pid, proc }. */
export const runFile = () => path.join(stateDir(), 'desk-run.json');
/** Desk's own log: in its data folder (a key folder), as what it says may name a customer. */
export const logFile = () => path.join(deskDataDir(), 'desk.log');

const ownerDir = (d) => {
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(d, 0o700);
  } catch {
    /* Windows: no mode bits */
  }
};
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const lastLines = (file, n = 5) => {
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n').slice(-n).join(' ').slice(0, 400);
  } catch {
    return '';
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Desk's Work token: made once, at a Turn on, when there is none of that name (its value is never needed: the dashboard writes the task). */
export function deskWorkToken({ list = listWorkTokens, create = createWorkToken } = {}) {
  const have = list().find((t) => t.name === WORK_TOKEN_NAME);
  if (have) return have.id;
  return create(WORK_TOKEN_NAME).id;
}

/**
 * Windows: wait up to `ms` until process `pid` has ended (its process object signalled, so its handles are closed).
 * The process this dashboard started: its own exit event (libuv waits on its handle). Another (a Desk that a
 * dashboard started, ended from a terminal's restore): one PowerShell call of plain .NET, no module (as winend.mjs),
 * whose WaitForExit waits on the handle. → true when it has ended or no such process is left; false when it still
 * runs; null when the call gave no answer (endSpawned then asks a signal 0, as before).
 */
export async function winWaitExit(pid, ms, c = null, { run = capture } = {}) {
  if (c && c.pid === pid && typeof c.once === 'function') {
    if (c.exitCode !== null || c.signalCode !== null) return true;
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), ms);
      c.once('exit', () => {
        clearTimeout(t);
        resolve(true);
      });
    });
  }
  if (!Number.isInteger(pid) || pid <= 4) return true;
  const wait = Math.max(0, Math.round(ms));
  const r = await run(['powershell.exe', ...psArgs(winWaitScript(pid, wait))], { timeout: wait + 15_000 });
  const said = /^(ended|gone|running)$/m.exec(String((r && r.stdout) || ''));
  return said ? said[1] !== 'running' : null;
}

/** The PowerShell of winWaitExit: one line, "ended", "gone" (no process of that pid) or "running". */
export const winWaitScript = (pid, ms) => {
  if (!Number.isInteger(pid) || pid <= 4 || !Number.isInteger(ms) || ms < 0) throw new Error('bad pid or wait');
  return `$ErrorActionPreference = 'SilentlyContinue'
$p = $null
try { $p = [System.Diagnostics.Process]::GetProcessById(${pid}) } catch { $p = $null }
if ($p -eq $null) { [Console]::Out.WriteLine('gone') }
elseif ($p.WaitForExit(${ms})) { [Console]::Out.WriteLine('ended') }
else { [Console]::Out.WriteLine('running') }`;
};

/**
 * The add-on. `deps` (tests): run (npm: stream), svc (systemctl and launchctl: capture), spawn, platform,
 * asService () → bool, call (callDesk), link { fixed, step, temporaryStep, temporary, stopTemporary, linkOn },
 * workToken, kill (pid), owned (rec) → bool, alive (pid) → bool, waitExit (pid, ms) → Promise<bool|null> (Windows),
 * startWaitMs, endWaitMs,
 * mailLibs () → { ok, error? } (installMail).
 */
export function makeDesk(deps = {}) {
  const platform = deps.platform || process.platform;
  const run = deps.run || stream;
  const svc = deps.svc || capture;
  const spawn = deps.spawn || nodeSpawn;
  const call = deps.call || callDesk;
  const link = { fixed: fixedStatus, step: customStep, temporaryStep, temporary: temporaryService, stopTemporary, linkOn: readSwitch, ...(deps.link || {}) };
  const asService = deps.asService || (() => (platform === 'linux' || platform === 'darwin') && serviceInstalled(platform));
  const startWaitMs = deps.startWaitMs ?? START_WAIT_MS;
  const endWaitMs = deps.endWaitMs ?? END_WAIT_MS;
  // Does the process still run? A signal 0 tells (EPERM: it runs, as another user's).
  const alive = deps.alive || ((pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return e?.code === 'EPERM';
    }
  });
  // Windows: has the process ended, its handles closed? Only the process object's signal tells. TerminateProcess (what
  // a signal is there) returns before the end, and a signal 0 already says "gone" once the exit code is set (libuv
  // uv__kill reads GetExitCodeProcess before it waits on the handle), while the process may still hold desk.sqlite.
  const waitExit = deps.waitExit || ((pid, ms) => winWaitExit(pid, ms, child));
  const mailLibs = deps.mailLibs || (async () => (await import('../desk/mail/install.mjs')).installMail());
  let child = null; // the process this dashboard started (not a service)
  let last = { at: 0, status: null };

  const addon = {
    id: ID,
    title: 'Inbox',
    summary: 'One inbox for WhatsApp on this computer, for you and the people of your team. Off until you turn it on.',
    homepage: 'https://github.com/allswebtech/hoprig/blob/main/docs/DESK.md',
    ownService: true, // its service is hoprig-desk.service (gatewayservice.mjs)
    ownerPress: true, // install, start and stop are the owner's own press (feature.mjs): Tia only proposes them
    profile: null,
    servicePort: () => deskSettings().port,
    command: () => deskArgv(),
    listen: () => ({ args: [], env: deskEnv(process.env, { full: false }) }),
    logPath: logFile,
  };

  /** Desk's own state over its local socket, or null when it does not answer (2 s). */
  async function look() {
    const key = readLocalKey();
    if (!key) return null;
    try {
      const s = await call('GET /local/status', null, { key, socket: deskSocket(platform), timeoutMs: LOOK_MS });
      last = { at: Date.now(), status: s };
      return s;
    } catch {
      last = { at: Date.now(), status: null };
      return null;
    }
  }

  addon.status = async () => {
    const st = deskSettings();
    const ok = installed().ok;
    const s = ok ? await look() : null;
    const a = deskAddress({ fixed: link.fixed, temporary: link.temporary, port: st.port });
    return {
      installed: ok, version: null, running: !!s, url: s ? a.url || null : null, account: false, on: st.on,
      address: a.kind, waiting: s ? s.waiting : 0, rulesToApprove: s ? s.rulesToApprove : 0, numbers: s ? s.numbers.length : 0,
      ...(platform === 'win32' ? { notes: ['On Windows, Inbox runs while the dashboard runs.'] } : {}),
    };
  };

  /** What Today and the menu read: the last answer of Desk (at most 10 s old, else asked again), never waiting long. */
  addon.summary = async () => {
    const st = deskSettings();
    if (!st.on) return { on: false };
    const s = Date.now() - last.at < CACHE_MS ? last.status : await look();
    return { on: true, running: !!s, ...(s ? { waiting: s.waiting, rulesToApprove: s.rulesToApprove, tokenEnds: s.tokenEnds, numbers: s.numbers, posts: s.posts } : {}) };
  };

  addon.install = async ({ onLine = () => {}, env = process.env } = {}) => {
    const release = await takeLock(path.join(toolsDir(), '.desk.lock'), { staleMs: 30 * 60_000 });
    if (!release) {
      onLine('Another install of Inbox is running right now. Nothing changed.');
      return { ok: false, busy: true };
    }
    let scratch = null;
    try {
      const plan = stageInstall(installPlan(deskToolsDir()));
      scratch = fs.mkdtempSync(path.join(plan.dir, '.install-'));
      // npm's own folders point into the throwaway folder: nothing of it lands in the home, no secret goes to it.
      const own = { ...forInstalls(env), HOME: scratch, USERPROFILE: scratch, XDG_CONFIG_HOME: path.join(scratch, 'config'), XDG_CACHE_HOME: path.join(scratch, 'cache') };
      const argv = npmArgv(plan.args, platform === process.platform ? process.platform : platform, own);
      onLine(`$ ${showCommand(argv)}`);
      const r = await run(argv, { env: own, cwd: plan.dir, onLine });
      const have = installed(plan.dir);
      if (!r.ok || !have.ok) {
        onLine(`Inbox's libraries were not installed${r.ok ? ` (${have.why})` : ''}.`);
        return { ok: false, error: `Inbox's libraries were not installed${have.why ? `: ${have.why}` : ''}.` };
      }
      onLine('Inbox\'s libraries are installed, exactly as its lock says.');
      return { ok: true };
    } finally {
      if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
      release();
    }
  };
  // An update of Hoprig may bring a new lock: Update installs it again (npm ci replaces the folder's packages).
  addon.update = (o) => addon.install(o);

  async function spawnDesk(say) {
    // Started by the command inside an App chat's scope, Desk would end with that chat: then a scope of its own beside
    // the dashboard, at the dashboard's score, as the public link's address gets (publiclink.mjs quickTunnel).
    const chat = platform === 'linux' ? await scopesForChat() : null;
    const out = fs.openSync(logFile(), 'a', 0o600);
    const [cmd, ...args] = deskArgv();
    // Detached on every system: on Windows a child that is not detached sits in a job object that kills it when its
    // parent ends, so a Desk started by `hoprig desk on` or a restore from a terminal would end with that command.
    // The dashboard's stop still ends it (detach, endSpawned).
    const env = deskEnv(process.env);
    const own = { command: cmd, args, options: {} };
    const plan = chat ? inScope(own, { gateway: 'desk', env }) : own;
    const spawnOne = (p, more = []) => spawn(p.command, p.args, { detached: true, stdio: ['ignore', out, out, ...more], env, cwd: deskDataDir(), windowsHide: true });
    let c;
    try {
      c = await startInScope(plan, (p, more) => keepOwnScore(() => (chat && p.plain ? atScore(DASHBOARD_SCORE, () => spawnOne(p, more)) : spawnOne(p, more))));
    } finally {
      fs.closeSync(out);
    }
    if (chat && !scopesOn()) say('Inbox runs inside this chat\'s scope and ends with this chat (archived, deleted or put aside): a scope of its own could not be made here.');
    c.unref?.();
    c.on?.('error', () => {});
    child = c;
    const proc = system.of([c.pid]).get(c.pid) || null;
    fs.writeFileSync(runFile(), `${JSON.stringify({ pid: c.pid, proc })}\n`, { mode: 0o600 });
  }

  /**
   * End the process this dashboard filed and wait until it has ended: END_WAIT_MS after SIGTERM, then SIGKILL and
   * KILL_WAIT_MS more. → true when none of ours runs any more; false when it still does (its record stays, so the next
   * stop finds it again).
   */
  async function endSpawned() {
    const rec = readJson(runFile());
    let ended = true;
    if (rec && Number.isInteger(rec.pid)) {
      const ours = deps.owned ? deps.owned(rec) : filedProcess(runFile(), rec, { after: await askedAfter([rec.pid]) }) === true;
      if (ours) {
        const kill = deps.kill || ((pid, sig = 'SIGTERM') => process.kill(platform === 'win32' ? pid : -pid, sig));
        const gone = async (ms) => {
          if (platform === 'win32') {
            const w = await waitExit(rec.pid, ms);
            if (w !== null) return w;
          }
          for (let t = 0; t < ms; t += 100) {
            if (!alive(rec.pid)) return true;
            await sleep(100);
          }
          return !alive(rec.pid);
        };
        try {
          kill(rec.pid);
        } catch {
          /* ended meanwhile */
        }
        ended = await gone(endWaitMs);
        if (!ended) {
          try {
            kill(rec.pid, 'SIGKILL');
          } catch {
            /* ended meanwhile */
          }
          ended = await gone(Math.min(KILL_WAIT_MS, endWaitMs));
        }
      }
    }
    if (ended) {
      fs.rmSync(runFile(), { force: true });
      child = null;
    }
    return ended;
  }
  const notEnded = () => `Inbox did not end within ${Math.round((endWaitMs + Math.min(KILL_WAIT_MS, endWaitMs)) / 1000)} seconds`;

  /** Desk's name on the public link, when the link is on: the Custom address gets one entry, the Temporary one its second address. */
  async function nameOn(port, say) {
    const sw = link.linkOn();
    if (!sw.on) return;
    if (sw.kind === 'custom') {
      const f = link.fixed() || {};
      if (f.mode !== 'named') return say('With a tunnel token, add Inbox\'s name in the Cloudflare dashboard yourself.');
      if ((f.extra || []).some((x) => x.addon === DESK_ADDON)) return;
      const name = deskName(f.hostname);
      if (!name) return say('Inbox\'s name would be too long for a host name: Inbox has no public address.');
      const r = await link.step('add-service', { port, hostname: name, confirmed: true }, { internal: DESK_ADDON, onLine: say });
      return say(r && r.ok ? `Inbox has the address https://${name}` : `Inbox has no public address: ${(r && r.error) || 'the name was not added'}`);
    }
    const t = link.temporary();
    if (t && Number(t.port) === Number(port)) return;
    const r = await link.temporaryStep('add-service', { port, confirmed: true }, {});
    say(r && r.ok ? `Inbox has the temporary address ${r.url} (it changes at every start)` : `Inbox has no public address: ${(r && r.error) || 'none was given'}`);
  }

  async function nameOff(port, say) {
    const f = link.fixed() || {};
    const e = f.mode === 'named' ? (f.extra || []).find((x) => x.addon === DESK_ADDON) : null;
    if (e) await link.step('remove-service', { hostname: e.hostname }, { internal: DESK_ADDON, onLine: say });
    const t = link.temporary();
    if (t && Number(t.port) === Number(port)) await link.stopTemporary();
  }

  addon.start = async ({ onLine = () => {} } = {}) => {
    const lines = [];
    const say = (l) => {
      lines.push(l);
      onLine(l);
    };
    if (!installed().ok) return { ok: false, error: 'Inbox is not installed yet: Turn on installs it first.' };
    const sock = deskSocket(platform);
    if (socketTooLong(sock, platform)) return { ok: false, error: `Hoprig's state folder is too deep for Inbox's local socket (${sock.length} characters, at most 103): set HOPRIG_STATE_DIR to a shorter folder.` };
    // Both folders before the process: its permission flags name their real paths.
    ownerDir(deskKeyDir());
    ownerDir(deskDataDir());
    makeLocalKey();
    try {
      (deps.workToken || deskWorkToken)();
    } catch (e) {
      say(`Inbox has no Work token, so "Make a task" will not work: ${e.message}`);
    }
    const st = deskSettings();
    saveDesk({ on: true, port: st.port });
    let already = !!(await look());
    if (!already) {
      if (asService()) {
        const plan = servicePlan(addon, { platform });
        const made = await makeService(plan, { run: svc });
        for (const l of made.lines || []) say(l);
        if (!made.ok) return { ok: false, error: `Inbox's service was not made: ${(made.lines || []).at(-1) || plan.sentence || 'no reason given'}` };
      } else {
        if (!(await endSpawned())) return { ok: false, error: `${notEnded()}: it was not started twice.` };
        await spawnDesk(say);
      }
      let s = null;
      for (let t = 0; t < startWaitMs && !s; t += 250) {
        await sleep(250);
        s = await look();
      }
      if (!s) {
        const said = lastLines(logFile());
        return { ok: false, error: `Inbox did not answer within ${Math.round(startWaitMs / 1000)} seconds.${said ? ` It said: ${said}` : ''}` };
      }
    } else already = true;
    await nameOn(st.port, say);
    // An email account whose libraries are not here (a restore on a new computer, a newer lock): installed now.
    if ((await look())?.numbers?.some((n) => n.kind === 'email')) {
      const m = await mailLibs().catch((e) => ({ ok: false, error: e.message }));
      if (!m?.ok) say(m?.error || 'The mail libraries were not installed.');
    }
    // After a restore: every QR number asks to be linked again (its link is never in a backup).
    if (deskSettings().restored) {
      try {
        await call('POST /local/restored', {}, { key: readLocalKey(), socket: sock });
        saveDesk({ restored: false });
      } catch {
        /* asked again at the next start */
      }
    }
    const a = deskAddress({ fixed: link.fixed, temporary: link.temporary, port: st.port });
    return { ok: true, url: a.url || null, already, said: a.url ? `Inbox runs: ${a.url}` : 'Inbox runs, on this computer only: set up the public link to open it from elsewhere.' };
  };

  addon.stop = async ({ onLine = () => {} } = {}) => {
    const st = deskSettings();
    saveDesk({ on: false });
    await nameOff(st.port, onLine);
    const plan = removalPlan(ID, addon.title, { platform, own: true });
    if (plan && fs.existsSync(plan.file)) {
      const r = await removeService(plan, { run: svc });
      if (r && r.ok === false) return { ok: false, error: `Inbox's service was not removed: ${(r.lines || []).at(-1) || 'no reason given'}` };
    }
    if (!(await endSpawned())) return { ok: false, error: `${notEnded()}.` };
    last = { at: 0, status: null };
    return { ok: true, said: 'Inbox is off. Its chats, numbers and settings stay on this computer.' };
  };

  /** A restore's stop: the process ends, and the owner's setting, the service file and Desk's name stay as they are. */
  addon.pause = async () => {
    if (asService()) {
      const plan = servicePlan(addon, { platform });
      if (plan && fs.existsSync(plan.file)) {
        const r = await serviceNow(plan, 'stop', { run: svc });
        if (!r.ok) return r;
        let pid = await servicePid(ID, { platform, run: svc, own: true });
        for (let t = 0; pid && t < endWaitMs; t += 250) {
          await sleep(250);
          pid = await servicePid(ID, { platform, run: svc, own: true });
        }
        if (pid) return { ok: false, error: `${notEnded()}.` };
      }
    }
    if (!(await endSpawned())) return { ok: false, error: `${notEnded()}.` };
    last = { at: 0, status: null };
    return { ok: true };
  };

  /** The dashboard starts: a Desk that is on and runs as no service starts with it. */
  addon.attach = async () => {
    const st = deskSettings();
    if (!st.on || !installed().ok || asService()) return;
    if (!(await look())) await addon.start();
  };
  /** The dashboard stops: a Desk it started (not a service) stops with it, and stays on for the next start. */
  addon.detach = async () => {
    if (!asService() && readJson(runFile())) await endSpawned();
  };

  /** Open Desk: a one-use ticket of 60 s that signs the owner in, in the address's #signin= part (never sent to a server). */
  addon.openUrl = async () => {
    const key = readLocalKey();
    if (!key) return { ok: false, error: 'Inbox is off: turn it on first.' };
    let t;
    try {
      t = await call('POST /local/ticket', {}, { key, socket: deskSocket(platform) });
    } catch {
      return { ok: false, error: 'Inbox does not answer: turn it on again.' };
    }
    const st = deskSettings();
    const a = deskAddress({ fixed: link.fixed, temporary: link.temporary, port: st.port });
    const base = a.url || `http://127.0.0.1:${st.port}`;
    return { ok: true, url: `${base.replace(/\/$/, '')}/#signin=${encodeURIComponent(t.ticket)}`, local: !a.url };
  };

  addon.address = () => deskAddress({ fixed: link.fixed, temporary: link.temporary });
  addon.look = look;
  return addon;
}

/** The one Desk of this dashboard (index.mjs lists it). */
export const desk = makeDesk();

/** After a restore of Desk's store: its next start asks every QR number to be linked again (src/backup/desk.mjs). */
export const markRestored = () => {
  fs.mkdirSync(deskDataDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(restoredFile(), '', { mode: 0o600 });
  saveDesk({ restored: true });
};
