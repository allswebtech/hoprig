// The main menu's loop: keys in, lines out, the chosen command words back. It runs nothing itself: `mainMenu` prints
// the command line and hands the words to the caller (bin/hoprig.mjs main), so an entry does exactly what the typed
// command does. A key or an arrow only moves the mark; Enter does what it points at; Esc goes back or leaves.
import { choose, commandLine, screenOf, startMark, WORDS } from './entries.mjs';
import { draw, sameLines } from './draw.mjs';

const ESC = '\x1b';

/**
 * Read one choice. o: { input, output, facts, raw, cols, rows, wait, color, parseChoice }. `raw` true: single keys,
 * drawn again in place; false: the plain form (the screen printed, a whole line read). Resolves to
 * { argv, again, say } or null (left). `setRawMode` is called only where the input has it, and put back on every way out.
 */
export function runMenu(o) {
  const { input, output, facts, parseChoice } = o;
  const raw = !!o.raw;
  const wait = Number.isFinite(o.wait) ? o.wait : 50;
  const size = () => ({
    cols: Number.isInteger(o.cols) ? o.cols : output.columns || 80,
    rows: Number.isInteger(o.rows) ? o.rows : output.rows || 24,
  });
  return new Promise((resolve) => {
    const stack = [];
    let state = { screen: 'top', mark: startMark(facts, 'top'), typed: '', message: '' };
    let drawn = 0;
    let buf = '';
    let timer = null;
    let done = false;

    const paint = () => {
      const lines = draw(facts, state, { ...size(), color: !!o.color, plain: !raw });
      if (raw) {
        output.write(`${drawn > 1 ? `${ESC}[${drawn - 1}A` : ''}\r${ESC}[J${lines.join('\n')}`);
        drawn = lines.length;
      } else output.write(`${lines.join('\n')}`);
    };
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      input.off('data', onData);
      input.off('end', onEnd);
      if (output.off) output.off('resize', onResize);
      if (raw && typeof input.setRawMode === 'function') input.setRawMode(false);
      if (typeof input.pause === 'function') input.pause();
      output.write('\n');
      resolve(v);
    };
    const open = (screen) => {
      stack.push(state);
      state = { screen, mark: startMark(facts, screen), typed: '', message: '' };
    };
    const back = () => {
      if (!stack.length) return finish(null);
      state = { ...stack.pop(), typed: '', message: '' };
    };
    const act = (entry, say) => {
      if (entry.go) return open(entry.go);
      finish({ argv: entry.argv, again: !!entry.again, ...(say ? { say } : {}) });
    };
    const enter = () => {
      const typed = state.typed;
      state.message = '';
      if (typed.trim() || state.screen === 'get') {
        const r = choose(facts, state.screen, typed, parseChoice);
        state.typed = '';
        if (!r) return;
        if (r.leave) return finish(null);
        if (r.back) return back();
        if (r.note) {
          state.message = r.note;
          return;
        }
        return act(r.entry, r.say);
      }
      const item = screenOf(facts, state.screen).items[state.mark];
      if (!item) {
        state.message = WORDS.nothingToStart;
        return;
      }
      act(item);
    };
    const move = (step) => {
      const n = screenOf(facts, state.screen).items.length;
      if (!n) return;
      state.typed = '';
      state.message = '';
      state.mark = state.mark < 0 ? (step > 0 ? 0 : n - 1) : (state.mark + step + n) % n;
    };
    const type = (ch) => {
      state.typed += ch;
      state.message = '';
      if (state.screen === 'get') return;
      const r = choose(facts, state.screen, state.typed, parseChoice);
      if (r && Number.isInteger(r.at) && r.at >= 0) state.mark = r.at;
    };

    // Raw keys: an arrow is ESC [ A; a lone ESC is told from one by the bytes that follow within `wait`.
    const keys = () => {
      while (buf.length && !done) {
        const ch = buf[0];
        if (ch === ESC) {
          if (buf.length === 1) {
            clearTimeout(timer);
            timer = setTimeout(() => {
              if (buf === ESC) {
                buf = '';
                back();
                if (!done) paint();
              }
            }, wait);
            return;
          }
          if (buf[1] === '[' || buf[1] === 'O') {
            const m = /^\x1b[[O][0-9;?]*[@-~]/.exec(buf);
            if (!m) {
              if (/^\x1b[[O][0-9;?]*$/.test(buf)) return; // the rest of it is on its way
              buf = buf.slice(2);
              continue;
            }
            buf = buf.slice(m[0].length);
            const end = m[0][m[0].length - 1];
            if (end === 'A') move(-1);
            else if (end === 'B') move(1);
            continue;
          }
          buf = buf.slice(1);
          back();
          continue;
        }
        buf = buf.slice(1);
        if (ch === '\r' || ch === '\n') enter();
        else if (ch === '\x03' || ch === '\x04') finish(null);
        else if (ch === '\x7f' || ch === '\b') state.typed = state.typed.slice(0, -1);
        else if (ch >= ' ') type(ch);
      }
      if (!done) paint();
    };
    // The plain form: whole lines; an empty one is Enter on the mark.
    const lines = () => {
      let at;
      while (!done && (at = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, at).replace(/\r$/, '');
        buf = buf.slice(at + 1);
        state.typed = line;
        state.message = '';
        enter();
        if (!done) {
          output.write('\n');
          paint();
        }
      }
    };
    const onData = (chunk) => {
      if (done) return;
      buf += String(chunk);
      if (raw) keys();
      else lines();
    };
    const onEnd = () => {
      if (!raw && buf && !done) {
        buf += '\n';
        lines();
      }
      finish(null);
    };
    const onResize = () => {
      if (!done) paint();
    };

    if (raw && typeof input.setRawMode === 'function') input.setRawMode(true);
    if (typeof input.setEncoding === 'function') input.setEncoding('utf8');
    input.on('data', onData);
    input.on('end', onEnd);
    if (output.on) output.on('resize', onResize);
    if (typeof input.resume === 'function') input.resume();
    paint();
  });
}

/** Whether single keys can be read here; else the plain form. */
export const canRaw = (input, env = process.env) => !!input.isTTY && typeof input.setRawMode === 'function' && env.TERM !== 'dumb';

/** Bold and dim only on a terminal, never with NO_COLOR or TERM=dumb. */
export const colorOn = (output, env = process.env) => !!output.isTTY && !('NO_COLOR' in env) && env.TERM !== 'dumb';

/**
 * `hoprig` alone (`args` undefined) or with a flag first: the menu, then the chosen command through `run` (bin's main
 * with the words). After an act that only looks or changes a setting the menu comes back below its output; after one
 * that starts a session or hands the terminal on, the command's exit code is the menu's. Leaving: 0.
 */
export async function mainMenu(args, run, { input = process.stdin, output = process.stdout, env = process.env } = {}) {
  const { ensureFirstProfile, parseChoice } = await import('../menu.mjs');
  const { hasSessionFlag } = await import('../launch.mjs');
  const { facts } = await import('./facts.mjs');
  ensureFirstProfile();
  for (;;) {
    output.write('\n');
    const f = facts({ args, sessionNamed: !!args && hasSessionFlag(args) });
    const r = await runMenu({ input, output, facts: f, raw: canRaw(input, env), color: colorOn(output, env), parseChoice });
    if (!r) return 0;
    if (r.say) output.write(`${r.say}\n`);
    output.write(`${sameLines(commandLine(r.argv)).join('\n')}\n`);
    const code = await run(r.argv);
    if (!r.again) return code;
  }
}

