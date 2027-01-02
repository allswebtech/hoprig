// Preview, as a server feature (docs/PREVIEW.md): { name, routes, start, close, previews }.
//
//   POST /api/preview/command { dir, run, port? }       his own command for that folder: run is a list of words ("{port}" where
//                                      the port goes; null forgets it)
//   POST /api/preview/command { dir, seen }             his yes for the project's own "preview" words, as the page showed them
//                                      (seen: their hash)
//   POST /api/preview/free { port }    end the program that holds a port, when it is his own and not Hoprig's: { freed }
//   POST /api/previews/command { action: list | stop | stop-all, name? }   `hoprig preview` on this computer, with the
//                                      preview command token (a file of mode 600 in Hoprig's state folder, new at every
//                                      start, good for this route only): the list of every preview, or Stop
//
// Start, stop and the state of a folder's preview are NOT routes of this file: the Preview button's own routes (the chat's
// project, GET /api/preview?chat=, POST /api/preview/start and /stop, src/check/feature.mjs) call `adapter` below, built on
// the runner, so that there is one set of routes. `previews` is the runner itself (get, list, byDir, onEnd) for the proxy.
//
// The owner's own page (and a hub that controls this computer, with its token). Never Tia's door yet (her start and stop come
// with the assistant's lane, with the limits of the design). Nothing is exposed to the internet here: a preview listens on
// 127.0.0.1 only; its address and who may open it are the proxy's and the link's.
import { allow, blockHash } from '../ship/allow.mjs';
import { folderRefusal } from '../chat/deletes.mjs';
import { insideRoots, resolveRoots } from '../server/folders.mjs';
import { absPath } from '../server/validate.mjs';
import { cleanPreview, readPreview } from './manifest.mjs';
import { PORTS, ownerOfPort } from './port.mjs';
import { previewAdapter } from './adapter.mjs';
import { makeApk } from './apk.mjs';
import { emulator as theEmulator } from './emulator.mjs';
import { makeEmuApp } from './emuapp.mjs';
import { makeEmuSetup } from './emusetup.mjs';
import { makeSimulator } from '../ios/simulator.mjs';
import { makeRunner } from './runner.mjs';
import { makeUnits, realTunnels } from './unit.mjs';
import { store } from './store.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { COMMAND_HEADER, TOKEN_RE, commandTokenFile } from './cli.mjs';
import { replaceFile, writeTmp } from '../replacefile.mjs';

// `hoprig preview`'s route: the same as cli.mjs COMMAND_PATH (test/preview/cli.test.mjs holds them equal).
export const COMMAND_ROUTE = '/api/previews/command';
const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (b, allowed) => {
  if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
  for (const k of Object.keys(b)) if (!allowed.includes(k)) throw fail(400, `"${String(k).slice(0, 30)}" is not something this takes`);
};

/** o: { runner (a runner of a test), reserved() (ports that are Hoprig's own: the proxy's), madeShell(chat, name), own(port) } */
export function previewFeature(ctx, o = {}) {
  const cfg = () => (ctx.config ? ctx.config() : {});
  const runner =
    o.runner ||
    makeRunner({
      backend: ctx.backend,
      madeShell: o.madeShell || (() => {}),
      reserved: o.reserved || (() => []),
      dashboardPort: () => (ctx.listening && ctx.listening() ? ctx.listening().port : null),
      // "preview": { "ports": [from, to] } of the settings, else the product's range.
      ports: () => {
        const r = cfg().preview && cfg().preview.ports;
        return Array.isArray(r) && r.length === 2 && r.every((n) => Number.isInteger(n) && n > 1024 && n < 65536) && r[0] <= r[1] ? r : PORTS;
      },
      ...o.runnerOptions,
    });
  // Make an APK (apk.mjs): a build job in a terminal of its own, on the same backend; its routes are the sheet's (check).
  const apk = o.apk || makeApk({ backend: ctx.backend, madeShell: o.madeShell || (() => {}) });
  // The Android emulator (one per computer, the module's own: the screen viewer reaches the same one), the app on it
  // and its set-up; their routes are the sheet's (check).
  const emulator = o.emulator || theEmulator();
  const emu = o.emu || {
    emulator,
    app: makeEmuApp({ backend: ctx.backend, emulator, madeShell: o.madeShell || (() => {}) }),
    setup: makeEmuSetup({ stopEmulator: () => emulator.stopAny('Stopped to remove its set-up.') }),
  };
  // The iPhone simulator, on a Mac only (src/ios/simulator.mjs): the app on it the same way as on the emulator.
  const simulator = o.simulator !== undefined ? o.simulator : process.platform === 'darwin' ? makeSimulator() : null;
  const sim = o.sim || (simulator ? { simulator, app: makeEmuApp({ backend: ctx.backend, emulator: simulator, madeShell: o.madeShell || (() => {}), kind: 'iphone' }) } : null);
  const ownerOnly = (req) => {
    if (ctx.caller && ctx.caller(req) === 'self') throw fail(403, 'A preview is started from the owner\'s own page', 'owner-only');
  };
  const folder = (v) => {
    const asked = absPath(v);
    const dir = insideRoots(asked, resolveRoots(cfg().server && cfg().server.roots));
    if (!dir) throw fail(400, folderRefusal(asked)); // the page's words for the folders Hoprig may open (src/chat/deletes.mjs)
    return dir;
  };
  const planOf = (dir) => runner.plan(dir);
  // The units: the runner, the address of his domain (preview-address feature), the quick tunnels (cloudflared).
  let tunnels = null;
  void (o.tunnels ? Promise.resolve(o.tunnels) : realTunnels()).then((t) => { tunnels = t; }, () => {});
  const units = o.units || makeUnits({
    runner,
    addresses: o.addresses || null,
    tunnels: () => tunnels,
    idleMinutes: () => { const v = cfg().preview && cfg().preview.idleMinutes; return Number.isInteger(v) && v >= 0 ? v : 120; },
    outlives: () => !!(ctx.backend && ctx.backend.capabilities && ctx.backend.capabilities.persistent),
    ...o.unitOptions,
  });

  const routes = [
    ['POST', /^\/api\/preview\/command$/, async (req) => {
      ownerOnly(req);
      const b = await ctx.readJson(req);
      keys(b, ['dir', 'run', 'port', 'seen']);
      const dir = folder(b.dir);
      if (b.run === undefined) {
        // His yes for the project's own words, for exactly what the page showed him.
        const pj = readPreview(dir);
        if (!pj.block) throw fail(409, 'this project has no preview words of its own to confirm', 'none');
        if (typeof b.seen !== 'string' || b.seen !== blockHash(pj.block)) throw fail(409, 'the words changed since they were shown: look at them again', 'changed');
        allow(dir, 'preview', pj.block);
        return { plan: planOf(dir) };
      }
      if (b.run === null) store.setCommand(dir, null);
      else {
        const c = cleanPreview({ run: b.run, ...(b.port !== undefined ? { port: b.port } : {}) });
        if (c.error) throw fail(400, c.error);
        store.setCommand(dir, c.block);
      }
      return { plan: planOf(dir) };
    }],
    ['POST', /^\/api\/preview\/free$/, async (req) => {
      ownerOnly(req);
      const b = await ctx.readJson(req);
      keys(b, ['port']);
      if (!Number.isInteger(b.port) || b.port < 1 || b.port > 65535) throw fail(400, 'The port is a number from 1 to 65535.');
      const dash = ctx.listening && ctx.listening() ? ctx.listening().port : null;
      if (b.port === dash || (o.reserved ? o.reserved() : []).includes(b.port)) throw fail(400, 'That port is Hoprig\'s own.', 'port-refused');
      const who = await (o.ownerOf || ownerOfPort)(b.port);
      if (!who || !who.mine || !who.pid) throw fail(409, 'That port is not held by a program of yours.', 'not-yours');
      process.kill(who.pid, 'SIGTERM');
      return { freed: true, name: who.name };
    }],
  ];

  // `hoprig preview`: the token is made at the start and is good for COMMAND_PATH only.
  let token = null;
  const tokenOk = (given) => typeof given === 'string' && TOKEN_RE.test(given) && !!token && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token));
  async function command(b) {
    keys(b, ['action', 'name']);
    if (b.action === 'list') return { list: units.list() };
    if (b.action === 'stop-all') return { ...(await units.stopAll()), list: units.list() };
    if (b.action !== 'stop' || typeof b.name !== 'string' || !b.name || b.name.length > 200) throw fail(400, 'say list, stop with a name, or stop-all');
    const all = units.list();
    const hit = all.filter((r) => r.name === b.name || `${r.project}/${r.name}` === b.name);
    if (!hit.length) throw fail(404, `No preview is named ${b.name.slice(0, 80)}. hoprig preview lists them.`);
    if (hit.length > 1) throw fail(409, `Two previews are named ${b.name.slice(0, 80)}: say ${hit.map((r) => `${r.project}/${r.name}`).join(' or ')}.`);
    await units.stop(hit[0].dir);
    return { name: hit[0].name, list: units.list() };
  }
  const handle = async (req, res) => {
    if (req.method !== 'POST' || String(req.url || '').split('?')[0] !== COMMAND_ROUTE) return false;
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (!tokenOk(req.headers && req.headers[COMMAND_HEADER])) {
      send(401, { error: 'the preview command token is not this dashboard\'s: run the command again' });
      return true;
    }
    try {
      send(200, await command(await ctx.readJson(req)));
    } catch (e) {
      send(e.status || 500, { error: String((e && e.message) || e).slice(0, 300) });
    }
    return true;
  };

  return {
    name: 'preview',
    routes,
    handle,
    start: () => {
      try {
        token = `hpv_${crypto.randomBytes(32).toString('hex')}`;
        const f = commandTokenFile();
        fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
        writeTmp(`${f}.${process.pid}.tmp`, `${token}\n`, { mode: 0o600 });
        replaceFile(`${f}.${process.pid}.tmp`, f);
      } catch {
        token = null; // the state folder cannot be written: hoprig preview says the dashboard does not answer
      }
      // A restart takes up the previews whose terminal is still alive, then the units their address.
      runner.restore().then(async () => { if (!tunnels && !o.tunnels) tunnels = await realTunnels().catch(() => null); await units.restore(); }).catch(() => {});
      apk.begin(); // APKs past their time are removed
      if (emu.emulator.begin) emu.emulator.begin(); // an emulator a crashed dashboard left behind is ended
    },
    close: async () => {
      try {
        if (token && fs.readFileSync(commandTokenFile(), 'utf8').trim() === token) fs.rmSync(commandTokenFile(), { force: true });
      } catch { /* gone already */ }
      await units.close().catch(() => {}); // a unit stays whole where its terminal outlives the dashboard
      runner.close();
      apk.close();
      emu.app.close();
      if (emu.setup && emu.setup.close) await emu.setup.close(); // a set-up that runs ends, what it put there is recorded
      await emu.emulator.close(); // the emulator goes with Hoprig
      if (sim) {
        sim.app.close();
        await sim.simulator.close(); // and so does the iPhone simulator
      }
    },
    previews: runner, // for the proxy: get(id), list(), byDir(dir), onEnd(fn)
    adapter: previewAdapter(runner), // for the Check's routes: state(dir), start(dir, { command }), stop(dir), reload(dir), portOf(dir)
    units, // one preview as one unit (unit.mjs): the Check's routes, the chat's tool and hoprig preview
    apk, // for the sheet's APK routes (src/check/feature.mjs): start(dir), view(dir), stop(dir), file(id)
    emu, // for the sheet's emulator routes: { emulator, app (open, view, reload, stop), setup (view, prepare, run, cancel, remove) }
    sim, // on a Mac, for the sheet's iPhone simulator routes: { simulator, app (open, view, reload, stop) }; else null
  };
}
