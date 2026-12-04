// Preview, as a server feature (docs/PREVIEW.md): { name, routes, start, close, previews }.
//
//   POST /api/preview/command { dir, run, port? }       his own command for that folder: run is a list of words ("{port}" where
//                                      the port goes; null forgets it)
//   POST /api/preview/command { dir, seen }             his yes for the project's own "preview" words, as the page showed them
//                                      (seen: their hash)
//   POST /api/preview/free { port }    end the program that holds a port, when it is his own and not Hoprig's: { freed }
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
import { ownerOfPort } from './port.mjs';
import { previewAdapter } from './adapter.mjs';
import { makeApk } from './apk.mjs';
import { emulator as theEmulator } from './emulator.mjs';
import { makeEmuApp } from './emuapp.mjs';
import { makeEmuSetup } from './emusetup.mjs';
import { makeRunner } from './runner.mjs';
import { store } from './store.mjs';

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

  return {
    name: 'preview',
    routes,
    start: () => {
      runner.restore().catch(() => {}); // a restart takes up the previews whose terminal is still alive
      apk.begin(); // APKs past their time are removed
      if (emu.emulator.begin) emu.emulator.begin(); // an emulator a crashed dashboard left behind is ended
    },
    close: async () => {
      runner.close();
      apk.close();
      emu.app.close();
      if (emu.setup && emu.setup.close) await emu.setup.close(); // a set-up that runs ends, what it put there is recorded
      await emu.emulator.close(); // the emulator goes with Hoprig
    },
    previews: runner, // for the proxy: get(id), list(), byDir(dir), onEnd(fn)
    adapter: previewAdapter(runner), // for the Check's routes: state(dir), start(dir, { command }), stop(dir), reload(dir), portOf(dir)
    apk, // for the sheet's APK routes (src/check/feature.mjs): start(dir), view(dir), stop(dir), file(id)
    emu, // for the sheet's emulator routes: { emulator, app (open, view, reload, stop), setup (view, prepare, run, cancel, remove) }
  };
}
