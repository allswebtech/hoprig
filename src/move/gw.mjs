// The gateway inside Hoprig, as a move needs it (docs/MOVE.md): its data folder, its counts, stop and start, and the
// check start of a COPY of its data on a free loopback port. The move code only knows this small shape, so a test can hand
// in a stand-in:
//   folder()          the data folder
//   look()            { accounts, combos, keys } of the running gateway: accounts counts only those it can open (hasKey)
//   stop(), start()   through the add-on (Providers → TRouteAI), never a process kill
//   autostartOff()    its service unit off, so it does not come back at a boot
//   check(folder)     starts the copy in `folder` on a free port, reads the same three numbers, stops it. No request that
//                     spends tokens is ever made. → { ok, accounts, combos, keys, reason? }
// Written against the gateway's own management routes (/api/providers, /api/combos, /api/keys) with its command token; a
// run against the real gateway is the replay's job (it is said in the hand-in when that was not done).
import { spawn } from 'node:child_process';
import { findAddon } from '../addons/index.mjs';
import { dataFolder, commandToken } from '../gateway/trouteaibase.mjs';
import { settle, stopForMove } from '../gateway/trouteaimove.mjs';
import { OWN_PORTS, portIn } from '../preview/port.mjs';

const HOST = '127.0.0.1';
const TOKEN_HEADER = 'x-trouteai-cli-token';

// The copy binds its port only when its program has started: one of its own range (OWN_PORTS), never a port the
// system hands out, which another program could take in between.
const freePort = () => portIn(OWN_PORTS.gatewayTrial);

async function get(port, path, token) {
  const r = await fetch(`http://${HOST}:${port}${path}`, { headers: token ? { [TOKEN_HEADER]: token } : {}, redirect: 'manual', signal: AbortSignal.timeout(8000) });
  if (r.status !== 200) throw new Error(`the gateway answered ${r.status} for its list`);
  return r.json();
}

/** The three numbers, read from a gateway on `port` with the command token of `folder`. */
export async function countsOn(port, folder) {
  const token = commandToken(folder);
  if (!token) throw new Error('the gateway\'s command token is not usable');
  const [p, c, k] = await Promise.all([get(port, '/api/providers', token), get(port, '/api/combos', token), get(port, '/api/keys', token)]);
  const list = (j, key) => (Array.isArray(j && j[key]) ? j[key] : []);
  return {
    accounts: list(p, 'connections').filter((a) => a && a.hasKey !== false).length,
    combos: list(c, 'combos').length,
    keys: list(k, 'keys').length,
  };
}

/** The reason line of the gateway's own output (the last plain line), never a stack tail. */
const reasonOf = (text) => String(text || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^\s*at /.test(l)).pop() || '';

export function realGateway({ addon = () => findAddon('trouteai'), spawnImpl = spawn, waitMs = 30_000, onUnit = null, platform = process.platform } = {}) {
  const a = () => {
    const x = addon();
    if (!x) throw new Error('the gateway is not set up on this computer');
    return x;
  };
  return {
    folder: () => dataFolder(),
    async look() {
      const x = addon();
      if (!x) return null;
      const port = Number(x.gateway.port());
      return countsOn(port, dataFolder());
    },
    // A gateway that is not set up or not running is not an error of a move: there is nothing to stop.
    async stop() {
      try {
        const x = addon();
        if (x) await x.stop();
      } catch {
        /* not running */
      }
      // The port closes before the gateway has finished its database (the -wal is written back as it ends): a copy taken
      // now is not the one that stays. Wait until the files are quiet (found by the replay of the gateway lane).
      try {
        await settle(dataFolder());
      } catch {
        /* no folder */
      }
    },
    async start() {
      const x = addon();
      if (x) await x.start();
    },
    // The old computer's gateway does not come back: its service is taken away and the owner-stop mark is written.
    async autostartOff() {
      if (onUnit) return onUnit();
      const x = addon();
      if (x) await stopForMove({ addon: x });
    },
    // The move back made this computer the hub again: the owner-stop mark goes, so the gateway comes back at a boot.
    async autostartOn() {
      const x = addon();
      if (x) (await import('../addons/stopmark.mjs')).noteStarted(x.id);
    },
    async check(folder) {
      const { ownProgramCommand } = await import('../gateway/trouteai.mjs');
      const port = await freePort();
      const plan = ownProgramCommand(a(), ['--port', String(port)], folder, platform);
      if (!plan) return { ok: false, reason: 'the gateway program was not found on this computer' };
      let out = '';
      let child;
      try {
        child = spawnImpl(plan.command, plan.args, { env: { ...process.env, DATA_DIR: folder, HOST, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...plan.options });
      } catch (e) {
        // A start that throws at once (bad options, a name the system refuses) is a refusal too, never a rejected check.
        return { ok: false, reason: `the gateway copy could not be started: ${String((e && e.message) || e).slice(0, 200)}` };
      }
      child.stdout.on('data', (b) => (out = (out + b).slice(-2000)));
      child.stderr.on('data', (b) => (out = (out + b).slice(-2000)));
      let dead = null;
      child.once('exit', (c) => (dead = c));
      // A program that is not there (spawn fails) is an event on the child: with nobody listening it stops the dashboard.
      child.once('error', (e) => {
        dead = -1;
        out = e && e.code === 'ENOENT' ? 'The gateway is not installed on this computer: set it up here first, then press Make this my hub again.' : String((e && e.message) || e);
      });
      try {
        const end = Date.now() + waitMs;
        for (;;) {
          if (dead !== null) return { ok: false, reason: reasonOf(out) || 'the gateway copy stopped at once' };
          try {
            const r = await fetch(`http://${HOST}:${port}/healthz`, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
            if (r.status === 200) break;
          } catch {
            /* not listening yet */
          }
          if (Date.now() > end) return { ok: false, reason: reasonOf(out) || 'the gateway copy did not answer in time' };
          await new Promise((r) => setTimeout(r, 400));
        }
        return { ok: true, ...(await countsOn(port, folder)) };
      } catch (e) {
        return { ok: false, reason: reasonOf(out) || String(e.message || e).slice(0, 200) };
      } finally {
        try {
          child.kill('SIGTERM');
        } catch {
          /* gone */
        }
      }
    },
  };
}
