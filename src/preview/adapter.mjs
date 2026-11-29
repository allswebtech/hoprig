// The Preview button's view of the runner (src/check/feature.mjs): state, start, stop and the port of ONE folder's preview,
// by the folder (the page's chat knows its folder on the server, never a path of the browser's). It is the runner's own
// work under four names; what he types goes through the same words check and the same store as POST /api/preview/command.
import { cleanPreview } from './manifest.mjs';
import { store } from './store.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });

/** runner: the preview runner (runner.mjs). */
export function previewAdapter(runner) {
  return {
    /** { state: none|starting|running|stopped|failed, port, command, guess, needCommand, reason, tail, ask? }.
     *  `ask` is the project's own words that wait for his yes: { kind: 'confirm', text, seen, dir }. */
    state(dir) {
      const v = runner.byDir(dir);
      const pl = runner.plan(dir);
      const text = pl.ask ? null : pl.text;
      const ask = pl.ask && pl.ask.kind === 'confirm' ? { kind: 'confirm', text: pl.ask.text, seen: pl.ask.seen, dir } : null;
      return {
        id: v ? v.id : null,
        state: v ? v.state : 'none',
        port: v ? v.port : null,
        command: v ? v.text : null,
        guess: text,
        needCommand: !v && !!pl.ask && pl.ask.kind === 'command',
        reason: v ? v.why : null,
        tail: v ? v.tail || [] : [],
        ...(ask && !v ? { ask } : {}),
      };
    },
    /** Start (or leave it running). o: { command } the words he typed: kept for this folder, as /command keeps them. */
    async start(dir, o = {}) {
      if (o.command !== undefined) {
        const c = cleanPreview({ run: o.command });
        if (c.error) throw fail(400, c.error);
        store.setCommand(dir, c.block);
      }
      const r = await runner.start({ dir });
      if (r.ask && r.ask.kind === 'command') throw fail(409, 'Hoprig does not know how to start this project: type the command', 'command');
      return r;
    },
    async stop(dir) {
      const v = runner.byDir(dir);
      if (v) await runner.stop(v.id);
    },
    portOf(dir) {
      const v = runner.byDir(dir);
      return v && v.state === 'running' ? v.port : null;
    },
  };
}
