// The Preview button's view of the runner (src/check/feature.mjs): state, start, stop and the port of ONE folder's preview,
// by the folder (the page's chat knows its folder on the server, never a path of the browser's). It is the runner's own
// work under a few names; what he types goes through the same words check and the same store as POST /api/preview/command.
import { cleanPreview } from './manifest.mjs';
import { store } from './store.mjs';

const aboutWeb = () => {
  const m = store.measured().web;
  return m && Number(m.readyS) > 0 ? Number(m.readyS) : null;
};
const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });

// How each kind of project says it is READY (the runner asks while a preview starts; detect.mjs says how it starts).
//   'port'     any HTTP answer on its port is enough: the page a person opens then is the page he gets, or it waits for
//              the build and then comes whole. vite, next, nuxt, astro: they build a page when it is asked, and the
//              asking page waits for it. angular, gatsby, react-scripts: their dev server holds every request until the
//              first bundle is built. laravel, django: the page is made on the server for each request. script and
//              custom: a command Hoprig does not know; its port is the only sign there is.
//   'flutter'  NOT the port: `flutter run -d web-server` answers at once and builds for another half minute or more,
//              and a page opened meanwhile stays white for ever (its main_module.bootstrap.js then lists no module, and
//              the loader never asks again). Ready is its line "… is being served at …" (printed when the build is
//              done) AND a fetch of the built script that lists the app's modules (port.mjs flutterBuilt). Its bound is
//              longer: a first build on a small computer takes minutes, and "Still building…" is said meanwhile.
export const READY_BY_KIND = Object.freeze({ flutter: 'flutter' });
export const FLUTTER_READY_SECONDS = 600;
/** The ready rule of a kind: { how: 'port' | 'flutter', seconds (the bound, or null: the runner's own) }. */
export const readyRule = (kind) => (READY_BY_KIND[kind] === 'flutter' ? { how: 'flutter', seconds: FLUTTER_READY_SECONDS } : { how: 'port', seconds: null });

// What Reload means for each kind, and its true words (the sheet and the pane say `done` only when it is so).
//   'restart'  flutter: a page reload would load the last BUILT app again, not the changed files (`flutter run` builds
//              only on R): Reload is the hot restart, R typed into its terminal. "Restarting…" while it goes, "Restarted"
//              only at the tool's own line ("Restarted application in …"); with no page of the app connected the press
//              waits for one (runner.mjs PENDING_MS), and past its bound the sheet says the change is not in.
//   'page'     every other kind: the page is loaded again in the browser (the pane's Reload), no request to Hoprig. vite,
//              next, nuxt, astro, angular, gatsby, react-scripts: their dev server builds the changed files for the page
//              that asks (and its own hot reload has usually put the change in already). laravel, django: the page is
//              made on the server for each request. script and custom: Hoprig does not know the program; loading the
//              page again is all it can do, and what the page then shows is what the program serves. "Reloaded".
export const RELOAD_BY_KIND = Object.freeze({ flutter: 'restart' });
/** What Reload means for a kind: { how: 'restart' | 'page', busy (the word while it goes, or null), done }. */
export const reloadRule = (kind) => (RELOAD_BY_KIND[kind] === 'restart' ? { how: 'restart', busy: 'Restarting…', done: 'Restarted' } : { how: 'page', busy: null, done: 'Reloaded' });

/**
 * How a preview stands, for the private proxy (proxy.mjs status): 'starting' (its kind's readiness rule not met yet),
 * 'ready', 'stopped' (stopped or failed); with its name, kind, the seconds so far and the measured start (the waiting
 * page's words). null: the runner does not know it (the proxy then does as before). `runner` may be a function.
 */
export const proxyStatus = (runner) => (id) => {
  const r = typeof runner === 'function' ? runner() : runner;
  const v = r && r.get ? r.get(id) : null;
  if (!v) return null;
  const state = v.state === 'starting' ? 'starting' : v.state === 'running' ? 'ready' : 'stopped';
  return { state, name: v.name, kind: v.kind, seconds: Math.max(0, Math.round((Date.now() - v.startedAt) / 1000)), about: v.kind === 'flutter' ? aboutWeb() : null };
};

/** runner: the preview runner (runner.mjs). */
export function previewAdapter(runner) {
  return {
    /** { state: none|starting|running|stopped|failed, port, command, guess, needCommand, reason, tail, ask? }.
     *  `ask` is the project's own words that wait for his yes: { kind: 'confirm', text, seen, dir }. */
    state(dir) {
      const v = runner.byDir(dir);
      const pl = runner.plan(dir);
      const text = pl.ask ? null : pl.text;
      const ask = pl.ask && pl.ask.kind === 'confirm' ? { kind: 'confirm', text: pl.ask.text, seen: pl.ask.seen, dir, port: pl.ask.port ?? 'auto', words: pl.ask.words || [] } : null;
      return {
        id: v ? v.id : null,
        state: v ? v.state : 'none',
        port: v ? v.port : null,
        appKind: v ? v.kind : null, // 'flutter': the sheet offers Reload (the hot restart) and Open at phone size
        look: v ? v.look || null : null, // 'iphone': the web version runs as the iPhone look (src/ios/look.mjs)
        command: v ? v.text : null,
        guess: text,
        needCommand: !v && !!pl.ask && pl.ask.kind === 'command',
        // The words he typed for this folder ({port} where he wrote it), or null: the sheet's Change the command shows them.
        asked: (store.command(dir) || {}).run || null,
        reason: v ? v.why : null,
        tail: v ? v.tail || [] : [],
        again: v ? !!v.again : false, // a Flutter app that ended on a Reload and was started again by the runner
        reload: v ? reloadRule(v.kind).how : null, // what Reload means for its kind (above)
        restart: v ? v.restart || null : null, // the last Reload's way: { state: waiting|restarting|done|failed, at, why }
        exit: v ? v.exit ?? null : null, // the program's own exit code when it ended by itself (a Flutter web build that failed)
        // The unit's (runner.mjs start as a unit): the phase while it starts, the branch and commit it started on and
        // whether the folder moved since, the names (never the values) of its own settings.
        phase: v && v.state === 'starting' ? v.phase || 'app' : null,
        branch: v ? v.branch || null : null,
        commit: v ? v.commit || null : null,
        moved: v ? v.moved || null : null,
        envKeys: v ? v.envKeys || [] : [],
        // While it starts: the seconds so far, and for a Flutter app the last measured true start here (the sheet says
        // "Building the app: about N s on this computer", then "Still building…").
        ...(v && v.state === 'starting' ? { seconds: Math.max(0, Math.round((Date.now() - v.startedAt) / 1000)), about: v.kind === 'flutter' ? aboutWeb() : null } : {}),
        ...(ask && !v ? { ask } : {}),
      };
    },
    /** Start (or leave it running). o: { command } the words he typed: kept for this folder, as /command keeps them;
     *  { chat } the chat that pressed Start: its terminal is recorded for that chat, so archiving the chat ends it. */
    async start(dir, o = {}) {
      if (o.command !== undefined) {
        const c = cleanPreview({ run: o.command });
        if (c.error) throw fail(400, c.error);
        store.setCommand(dir, c.block);
      }
      // The unit's own (unit.mjs): its settings, set-up steps, lock files and the needs he said yes to on this press.
      const more = Object.fromEntries(['env', 'setup', 'locks', 'ok'].filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
      const r = await runner.start({ dir, chat: typeof o.chat === 'string' ? o.chat : null, ...more });
      if (r.ask && r.ask.kind === 'command') throw fail(409, 'Hoprig does not know how to start this project: type the command', 'command');
      if (r.needs) throw Object.assign(fail(409, 'A start asks first.', 'needs'), { needs: r.needs });
      return r;
    },
    async stop(dir) {
      const v = runner.byDir(dir);
      if (v) await runner.stop(v.id);
    },
    /** A Flutter app's hot restart (runner.reload; reloadRule says what Reload means for the other kinds). */
    async reload(dir) {
      const v = runner.byDir(dir);
      if (!v) throw fail(409, 'The preview is not running.', 'not-running');
      return runner.reload(v.id);
    },
    portOf(dir) {
      const v = runner.byDir(dir);
      return v && v.state === 'running' ? v.port : null;
    },
  };
}
