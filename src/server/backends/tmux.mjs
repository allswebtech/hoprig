// The tmux session backend (see ./index.mjs for the interface). Every tmux call is an argument array run with
// execFile, never a shell string. By default it uses the user's normal tmux server, so `tmux attach` over SSH
// shows the same sessions; a socket name (tmux -L) keeps it separate, which the tests rely on.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startInTurn } from '../../oneturn.mjs';
import { system } from '../../procid.mjs';
import { ptySpawn } from './nodepty.mjs';
import { ensureSpawnHelper } from './pty-helper.mjs';
import { descendants, endAll } from './proctree.mjs';
import { shellLine } from './shell.mjs';
import { prefixBytes, prefixDoubler } from './tmuxprefix.mjs';
import { assertFront, assertScreen, notInFront, FRONT_GONE } from './front.mjs';
import { stateDir } from '../../paths.mjs';
import { codeBin, withCodeBin } from '../../editor/codebin.mjs';

const FIELDS = [
  'session_name', 'session_id', 'session_created', 'session_attached', 'session_activity', 'window_activity',
  'window_active', 'pane_active', 'pane_id', 'pane_pid', 'pane_dead', 'pane_current_command', 'pane_current_path',
];
/** The terminal title tmux gives the attach: the program's own, nothing while it is tmux's default (the host name). */
export const TITLE_FORMAT = '#{?#{==:#{pane_title},#{host}},,#{pane_title}}';
export const PANE_FORMAT = FIELDS.map((f) => `#{${f}}`).join('\t');

/** Parse `list-panes -a -F PANE_FORMAT`. The path is last so a tab inside it cannot shift the other fields. */
export function parsePanes(out) {
  const panes = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < FIELDS.length) continue;
    const r = Object.fromEntries(FIELDS.slice(0, -1).map((f, i) => [f, parts[i]]));
    r.pane_current_path = parts.slice(FIELDS.length - 1).join('\t');
    panes.push({
      session: r.session_name,
      id: r.pane_id,
      sid: r.session_id, // tmux's own id of the session ("$3"): a rename keeps it, a new session with the old name has another
      pid: Number(r.pane_pid),
      cwd: r.pane_current_path,
      command: r.pane_current_command,
      created: Number(r.session_created) * 1000,
      attached: Number(r.session_attached) || 0,
      // The last input (session_activity) or output (window_activity: tmux moves only this one when the program
      // prints), like the built-in terminals' own clock. A screen-only status ("Live status: basic") reads it.
      activity: Math.max(Number(r.session_activity) || 0, Number(r.window_activity) || 0) * 1000,
      active: r.window_active === '1' && r.pane_active === '1',
      dead: r.pane_dead === '1',
    });
  }
  return panes;
}

// "no current target": a server with no session left (its last one just ended and it has not exited yet, which takes a
// while on a loaded computer, or exit-empty is off) answers so to `list-panes -a`. For a listing that is no panes too.
const NO_SERVER = /no server running|error connecting to|server exited unexpectedly|no current target/i;
const KEYS = new Set(['Enter', 'Escape', 'Tab', 'BTab', 'C-c', 'Up', 'Down', 'Left', 'Right']);
// tmux turns "." and ":" in session names into "_", so names it accepts as-is avoid them. No leading "-": a
// name must never look like an option.
const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,39}$/;
// Programs started in our sessions may use 24-bit colour: tmux passes it on to clients that support it. A pane takes
// its environment from the tmux server, which may have been started long ago with another state folder: the launcher
// in it must find its launch file and write its run record in the dashboard's own (src/launchfile.mjs).
// `start`: a start line's (shell.mjs), whose words beyond ASCII go in the pane's environment, not typed.
const paneEnv = (start = null) => ['-e', 'COLORTERM=truecolor', '-e', `HOPRIG_STATE_DIR=${stateDir()}`, ...Object.entries(start ? start.env : {}).flatMap(([k, v]) => ['-e', `${k}=${v}`])];

/**
 * A folder as tmux's -c takes it. tmux reads that argument as a format, and "#(…)" in a format runs a command through
 * /bin/sh: a folder named "x#(touch y)" would run it. "##" is a plain "#" in a format, so a run of "#" is doubled and
 * the name stays a name. A run of "#" right before "[" is a style, which tmux copies through as it is: doubled, it would
 * stay doubled and name another folder (tmux then starts in the home folder without a word), so that run is left as
 * it is. Checked on tmux 3.6 with 300 random names of "#", "[", "]", "(", ")", "{", "}" and "touch": each pane started
 * in its own folder and nothing ran. The -e values are not formats.
 */
export const tmuxDir = (dir) => String(dir).replace(/(#+)(\[?)/g, (run, hashes, style) => (style ? run : hashes + hashes));
// A pane's shell, for ending what runs under it: whether the pane is dead (remain-on-exit), and the shell's pid.
const SHELL_FORMAT = '#{pane_dead} #{pane_pid}';

/** tmux's question to the outer terminal for its name, and the answer the attach gives for the browser's terminal. */
export const XTVERSION_ASK = '\x1b[>q';
export const XTVERSION_REPLY = '\x1bP>|xterm.js\x1b\\';

// tmux commands that only read: they keep a listing of the panes (list) usable.
const READS = new Set(['list-panes', 'display-message', 'capture-pane', 'list-clients', 'list-keys', 'list-sessions', 'show-options']);

export class TmuxBackend {
  /**
   * @param {object} o
   * @param {string} [o.socket]      tmux -L name; empty = the user's default server
   * @param {string} [o.configFile]  tmux -f file (tests use an empty file so the user's tmux.conf does not apply)
   * @param {string} [o.bin]         tmux executable
   * @param {Function} [o.descendants] pid → its descendants' pids (proctree.mjs), replaceable in tests
   * @param {object} [o.ident]        who a process is beyond its pid (procid.mjs), replaceable in tests
   * @param {Function} [o.codeBin]    () → the folder of Hoprig's `code` for new panes, or null (src/editor/codebin.mjs)
   */
  constructor({ socket = '', configFile = '', bin = 'tmux', descendants: below = descendants, ident = system, codeBin: codeDir = () => codeBin() } = {}) {
    this.bin = bin;
    this.codeBin = codeDir;
    this.descendants = below;
    this.ident = ident;
    // -u on every call: this client speaks UTF-8 even when the dashboard runs without a UTF-8 locale (a service, a
    // container, a CI step). Without it tmux turns every tab and non-ASCII character it prints into "_": list()
    // then finds no session at all (its fields are split on tabs), and a folder named "café" reads "caf_".
    this.base = ['-u', ...(socket ? ['-L', socket] : []), ...(configFile ? ['-f', configFile] : [])];
    this.socket = socket; // the Operator never calls the server of this socket left over (operator/sources.mjs)
    this.kind = 'tmux';
    // tmux owns the screen and its history (the page scrolls it through scroll()), and its sessions outlive us.
    this.capabilities = { nativeScrollback: false, persistent: true };
    // How long one listing of the panes is used again (ms): the dashboard sets it (server.mjs), short while a page
    // looks, long while nobody does. Any tmux command that changes something drops the listing (run below).
    this.reuseMs = () => 0;
    this.listed = null; // { at, gen, panes }
    this.gen = 0;
  }

  /** The server is stopping: tmux sessions keep running on their own, by design. */
  async close() {}

  /**
   * The pid of the tmux server that holds the sessions (null when none runs). It is not a parent of this dashboard,
   * yet ending it ends every session: the desktop's Task manager guards it (src/desktop/procs.mjs).
   */
  async serverPid() {
    try {
      const n = Number(String(await this.run(['display-message', '-p', '#{pid}'])).trim());
      return Number.isInteger(n) && n > 1 ? n : null;
    } catch {
      return null;
    }
  }

  validName(name) {
    return typeof name === 'string' && NAME_RE.test(name);
  }

  /** Full argv of one tmux call. */
  argv(...args) {
    return [...this.base, ...args];
  }

  #env(pathValue = null) {
    const env = { ...process.env };
    delete env.TMUX; // the dashboard may itself run inside tmux; tmux refuses a nested attach otherwise
    if (pathValue) env.PATH = pathValue;
    return env;
  }

  // `now`: start at once, not in the queue. Typing (sendText, sendKey) and its checks (#live, #inFront, #screenIs) use
  // it: the owner waits for the keys, which must go right after the check's answer, and never behind a tick's starts.
  // `path`: the PATH of this call (a new pane takes it: #codePath).
  run(args, { input, now = false, path: pathValue = null } = {}) {
    // A change: the next list() asks tmux again. Also once it is done: a listing asked while it ran may hold what was
    // before it (a session renamed, still under its old name) and must not be used again after it.
    const change = !READS.has(args[0]);
    if (change) this.gen++;
    // One program start per turn of the server's thread (oneturn.mjs startInTurn), in the order asked.
    const start = now ? (fn) => Promise.resolve().then(fn) : startInTurn;
    return new Promise((resolve, reject) => start(() => {
      const child = execFile(this.bin, this.argv(...args), { env: this.#env(pathValue), timeout: 10_000, maxBuffer: 16 << 20, windowsHide: true }, (err, stdout, stderr) => {
        if (change) this.gen++;
        if (err) {
          const e = new Error((stderr || err.message).trim());
          e.noServer = NO_SERVER.test(stderr || '');
          return reject(e);
        }
        resolve(stdout);
      });
      if (input !== undefined) {
        // tmux may exit before it has read it all (its server went away): its exit is the answer, and a closed pipe
        // (EPIPE) must not become an uncaught error that ends the dashboard.
        child.stdin.on('error', () => {});
        child.stdin.end(input);
      }
    }).catch(reject));
  }

  // tmux leaves its socket file behind when its server ends. A socket nobody listens on says there is no session,
  // without starting tmux. Anything else (a server, no file, another system) is tmux's own to answer.
  #noServer() {
    if (!process.getuid) return false;
    const file = path.join(process.env.TMUX_TMPDIR || '/tmp', `tmux-${process.getuid()}`, this.socket || 'default');
    return new Promise((resolve) => {
      const probe = net.connect(file);
      probe.once('connect', () => {
        probe.destroy();
        resolve(false);
      });
      probe.once('error', (e) => resolve(e.code === 'ECONNREFUSED'));
    });
  }

  // `fresh`: tmux is asked now (whether a session just ended by itself, which no command of ours changed).
  async list({ fresh = false } = {}) {
    const l = this.listed;
    if (!fresh && l && l.gen === this.gen && Date.now() - l.at < this.reuseMs()) return l.panes.map((p) => ({ ...p }));
    const gen = this.gen;
    let panes;
    try {
      panes = (await this.#noServer()) ? [] : parsePanes(await this.run(['list-panes', '-a', '-F', PANE_FORMAT]));
    } catch (e) {
      if (!e.noServer) throw e;
      panes = [];
    }
    this.listed = { at: Date.now(), gen, panes };
    return panes.map((p) => ({ ...p }));
  }

  async create({ name, dir, argv = null, mark = null }) {
    const start = argv ? shellLine(argv, { mark }) : null; // refused (plainly) before anything is made
    const id = (await this.run(['new-session', '-d', '-s', name, '-c', tmuxDir(dir), ...paneEnv(start), '-P', '-F', '#{pane_id}'], { path: this.#codePath() })).trim();
    if (start) await this.#type(id, start.line);
    // In the browser tmux's own status line is noise (the page shows the session's name and state), and Claude
    // Code asks for focus events to know when its window is looked at. Neither may stop a session from starting.
    // The target is the pane id: set-option does not take the "=name" exact-match form other commands do.
    await this.run(['set-option', '-t', id, 'status', 'off']).catch(() => {});
    await this.run(['set-option', '-s', 'focus-events', 'on']).catch(() => {});
    // The program's title (Claude Code names its task there) reaches the attach only with set-titles; tmux's own
    // title before the program sets one is the host name, which the page has no use for.
    await this.run(['set-option', '-t', id, 'set-titles', 'on']).catch(() => {});
    await this.run(['set-option', '-t', id, 'set-titles-string', TITLE_FORMAT]).catch(() => {});
    return { name, id };
  }

  /**
   * PATH for a new pane, with Hoprig's `code` first (src/editor/codebin.mjs), or null: PATH as it is. tmux gives a
   * new pane (new-session, respawn-pane) the PATH of the client that asked for it, never one of -e: so it goes in
   * that call's environment.
   */
  #codePath() {
    const dir = this.codeBin();
    return dir ? withCodeBin(this.#env().PATH, dir) : null;
  }

  async #type(id, line) {
    await this.run(['send-keys', '-t', id, '-l', '--', line]);
    await this.run(['send-keys', '-t', id, 'Enter']);
  }

  /** Leave copy mode (the history view) if the pane is in it, so typed text reaches the program, not tmux. */
  #live(id) {
    return this.run(['copy-mode', '-q', '-t', id], { now: true }).catch(() => {});
  }

  /**
   * `front` (src/server/typing.mjs): type only while that process group holds the pane in front. tmux is asked for the
   * pane's first process at this moment, and the system for the group its terminal hands typed bytes to (what tmux
   * itself reads for #{pane_current_command}); the keys follow at once. A pane that is dead, or another program in
   * front, gets nothing.
   */
  async #inFront(id, front) {
    if (!front) return;
    const out = await this.run(['display-message', '-p', '-t', id, '#{pane_dead} #{pane_pid}'], { now: true }).catch(() => '');
    const [dead, pid] = String(out).trim().split(' ');
    if (dead !== '0') throw notInFront(FRONT_GONE);
    assertFront(Number(pid), front);
  }

  /**
   * One line goes in as typed keys (-l: literally, so "Enter" stays a word). Several lines go in as a bracketed
   * paste (-p) when the program asked for it, which Claude Code does, so the newlines stay inside the message.
   * The paste buffer is loaded through stdin: no argument size limit, and the text never shows up in `ps`.
   */
  async sendText(id, text, { front = null, when = null } = {}) {
    await this.#live(id);
    if (!text.includes('\n')) {
      await this.#inFront(id, front);
      await this.#screenIs(id, when);
      return void (await this.run(['send-keys', '-t', id, '-l', '--', text], { now: true }));
    }
    if (when) throw new Error('a screen check is for one line'); // nothing calls it so
    const buf = `paste-${crypto.randomBytes(6).toString('hex')}`;
    await this.run(['load-buffer', '-b', buf, '-'], { input: text, now: true });
    try {
      await this.#inFront(id, front);
    } catch (e) {
      await this.run(['delete-buffer', '-b', buf], { now: true }).catch(() => {});
      throw e;
    }
    await this.run(['paste-buffer', '-p', '-d', '-b', buf, '-t', id], { now: true });
  }

  async sendKey(id, key, { front = null, when = null } = {}) {
    if (!KEYS.has(key)) throw new Error(`unknown key ${key}`);
    if (key !== 'Escape') await this.#live(id);
    await this.#inFront(id, front);
    await this.#screenIs(id, when);
    await this.run(['send-keys', '-t', id, key], { now: true });
  }

  // The screen check (index.mjs: `when`), the last step before the keys go. tmux types in a second call of its own:
  // what the program draws between the capture and that call (a few milliseconds) is not seen.
  async #screenIs(id, when) {
    if (when) assertScreen(when, await this.capture(id, when.lines || 40, { now: true }));
  }

  capture(id, lines = 40, { now = false } = {}) {
    return this.run(['capture-pane', '-p', '-J', '-t', id, '-S', `-${lines}`], { now });
  }

  /**
   * The history view. tmux owns the screen, so the browser terminal has no scrollback of its own; scrolling puts
   * the pane in copy mode and moves it there. -e leaves copy mode once scrolled back to the bottom. Done through
   * commands rather than tmux mouse mode so the user's own `tmux attach` behaves exactly as before.
   */
  async scroll(id, action, n = 3) {
    if (action === 'exit') return this.#live(id);
    const count = String(Math.max(1, Math.min(500, n | 0)));
    if (action === 'up') {
      await this.run(['copy-mode', '-e', '-t', id]);
      return this.run(['send-keys', '-t', id, '-X', '-N', count, 'scroll-up']);
    }
    if (action === 'down') {
      return this.run(['send-keys', '-t', id, '-X', '-N', count, 'scroll-down']).catch(() => {}); // not in copy mode: nothing to do
    }
    throw new Error(`unknown scroll action ${action}`);
  }

  /**
   * In this order: the line is built and checked (refused plainly before anything is touched), the programs in the pane
   * end (`hold`, the pid that holds the conversation, given longer), the pane starts anew, the line is typed.
   */
  async respawn(id, dir, argv, { mark = null, hold = null } = {}) {
    const start = shellLine(argv, { mark });
    const shell = await this.#shellCommand(id);
    await this.#endPrograms(['display-message', '-p', '-t', id, SHELL_FORMAT], hold);
    await this.run(['respawn-pane', '-k', '-t', id, '-c', tmuxDir(dir), ...paneEnv(start), ...shell], { path: this.#codePath() });
    // The old program's lines (a usage-limit message among them) would otherwise stay in the history and keep
    // the card in "limit hit". The conversation itself is in Claude's transcript, which --resume shows again.
    await this.run(['clear-history', '-t', id]);
    await this.#type(id, start.line);
  }

  /**
   * What a respawn starts in pane `id`: what a new pane of its session starts, its default-command, else its
   * default-shell as a login shell. Always named: respawn-pane without a command runs again the command the pane was
   * CREATED with, and a session made outside the dashboard (`tmux new-session '<launcher line>'`) then started its
   * launcher anew, with its first message, on a new conversation. A shell tmux does not name as a full path: /bin/sh.
   */
  async #shellCommand(id) {
    const out = String(await this.run(['display-message', '-p', '-t', id, '#{default-shell}\t#{default-command}']).catch(() => ''));
    const [shell = '', command = ''] = out.replace(/\r?\n$/, '').split('\t');
    if (command.trim()) return [command];
    return [/^\/\S+$/.test(shell.trim()) ? shell.trim() : '/bin/sh', '-l'];
  }

  /**
   * What runs under the shells of the panes `query` lists (SHELL_FORMAT) ends, while their terminals are still open,
   * before a pane is started anew or the session is closed; the shells stay (a pane would close with its shell) and go
   * with respawn-pane -k or kill-session. Those alone close the terminal first: the programs in it end only afterwards,
   * while a respawn's new command already starts. A launcher still ending then holds its conversation, and the new
   * launcher on the same conversation refuses to start. And a program that sets its terminal back on its way out finds
   * it gone: Node 20 aborts there (and a crash report takes a second or more). A dead pane (remain-on-exit) is skipped:
   * its pane_pid is that of a shell that has ended, and may be another process's by now.
   */
  async #endPrograms(query, hold = null) {
    const out = String(await this.run(query).catch(() => ''));
    const shells = [];
    for (const line of out.split('\n')) {
      const [dead, pid] = line.trim().split(' ');
      if (dead === '0' && /^\d+$/.test(pid || '') && Number(pid) > 1) shells.push(Number(pid));
    }
    if (!shells.length) return;
    const pids = (await Promise.all(shells.map((s) => this.descendants(s)))).flat();
    // What ignores SIGHUP (nohup) stays, as it did when the terminal closed under it.
    await endAll(pids, { ident: this.ident, hold });
  }

  /** "=" makes tmux match the session name exactly instead of by prefix. */
  rename(name, next) {
    return this.run(['rename-session', '-t', `=${name}`, next]);
  }

  /** Every pane of the session (-s), its programs first, as in respawn (`hold` given longer). */
  async kill(name, { hold = null } = {}) {
    await this.#endPrograms(['list-panes', '-s', '-t', `=${name}`, '-F', SHELL_FORMAT], hold);
    // When a session was last closed on purpose: a tmux server that ends right after is not a death (automation/index.mjs).
    this.closedAt = Date.now();
    return this.run(['kill-session', '-t', `=${name}`]);
  }

  /**
   * argv of the attach client. -T RGB: the browser terminal shows 24-bit colour, so tmux must not reduce colours
   * to 256. tmux 3.3a and 3.4 (Debian 12, Ubuntu 24.04) do not take that from COLORTERM, as 3.6 does; every
   * tmux since 3.2 takes it from -T.
   */
  attachArgv(name) {
    return this.argv('-T', 'RGB', 'attach-session', '-t', `=${name}`);
  }

  /**
   * The session as a byte stream: `tmux attach` inside a pseudo-terminal of the requested size. tmux asks the outer
   * terminal for its name (XTVERSION) and, until it hears back or 5 s pass, holds a lone Esc for half a second and
   * joins it to the next key (Esc then Tab arrived as Alt+Tab). The browser's terminal library does not answer that
   * question, so the attach answers it once, for tmux only.
   */
  attach(name, { cols = 80, rows = 24 } = {}) {
    const env = { ...this.#env(this.#codePath()), TERM: 'xterm-256color' }; // a pane split from the page gets `code` too
    ensureSpawnHelper();
    const term = ptySpawn(this.bin, this.attachArgv(name), { name: 'xterm-256color', cols, rows, cwd: os.homedir(), env });
    let answered = false;
    term.onData((d) => {
      if (answered || !d.includes(XTVERSION_ASK)) return;
      answered = true;
      term.write(XTVERSION_REPLY);
    });
    // What the browser types waits the few milliseconds until tmux has said which key is its prefix (tmuxprefix.mjs),
    // at most a second: a slow tmux must not hold every key (its calls time out after 10 s); until it answers the
    // keys go as they are. Nothing is written once the page has left: the client is gone (node-pty: EBADF).
    let filter = null;
    let closed = false;
    let gone = false;
    term.onExit(() => void (gone = true));
    let sent = false; // a key reached the client: what it has not read yet must not be lost when the page leaves
    let focused = true; // as tmux holds it: focused from the attach on, then as the browser's focus reports say
    const send = (s) => {
      sent = true;
      const i = s.lastIndexOf('\x1b[I');
      const o = s.lastIndexOf('\x1b[O');
      if (i !== o) focused = i > o;
      term.write(s);
    };
    const early = [];
    const use = (f) => {
      if (closed) return;
      filter = f;
      for (const s of early.splice(0)) send(f(s));
    };
    const slow = setTimeout(() => filter || use((s) => s), 1000);
    this.#prefixFilter(name).then((f) => {
      clearTimeout(slow);
      use(f);
    });
    return {
      onData: (fn) => term.onData(fn),
      onExit: (fn) => term.onExit(fn),
      write: (s) => {
        if (closed) return;
        if (filter) send(filter(s));
        else early.push(s);
      },
      // The page's size may come after the client has ended (node-pty: "ioctl(2) failed, EBADF"), while terminal.mjs
      // still asks whether the session lives: thrown there, it would end the dashboard.
      resize: (c, r) => {
        try {
          term.resize(c, r);
        } catch {
          /* the attach client has ended */
        }
      },
      pause: () => term.pause(),
      resume: () => term.resume(),
      close: () => {
        closed = true;
        early.length = 0;
        clearTimeout(slow);
        // Ended at once, the client lost what tmux had not read yet: a whole paste written just before the page left
        // reached the program without its end mark, and the program stayed inside the paste. On a loaded computer the
        // last kilobytes still waited in the pseudo-terminal when node-pty's queue was empty. tmux reads the client's
        // keys in order, so the page's leaving is typed after them as the focus-out it is (after a focus-in when the
        // page had already said it was left), and the client ends once tmux shows that change: everything before it
        // was read. The wait ends 5 s after the last sign of tmux reading (node-pty's queue getting shorter: a megabyte
        // took more than 5 s on a loaded computer), at most a minute after the page left. A tmux that never shows
        // "focused" gets the moment it had before.
        const last = Date.now() + 60_000;
        let until = Date.now() + 5000;
        let left = Infinity;
        // node-pty's queue of writes is its own field: without it, only the 5 s.
        const queued = () => (term._writeStream?._writeQueue || []).reduce((n, t) => n + t.buffer.byteLength - t.offset, 0);
        const timeUp = () => {
          const now = queued();
          if (now < left) until = Math.min(last, Date.now() + 5000);
          left = now;
          return Date.now() >= until;
        };
        const kill = () => {
          try {
            term.kill(); // ends only this attach client; the session keeps running
          } catch {
            /* already gone */
          }
        };
        // `ms` 0: tmux has read it all. Else, as before: once node-pty's queue is empty, a moment more.
        const end = (ms = 0) => {
          if (ms && queued() && !timeUp()) return void setTimeout(() => end(ms), 20);
          setTimeout(kill, ms);
        };
        if (!sent || gone) return void end();
        // 'seen' once tmux shows the client focused as `want` after a look that did not; 'first' when the first look
        // already does (a tmux without the flag shows every client unfocused); null when it cannot say (no client, or
        // time up).
        const shows = async (want) => {
          for (let looks = 0; !timeUp() && !gone;) {
            // What is still in node-pty's queue has not reached tmux, the focus report last: no need to ask yet.
            if (queued()) {
              await new Promise((r) => setTimeout(r, 20));
              continue;
            }
            const flags = await this.#clientFlags(term.pid);
            if (flags === null) return null;
            if (/(^|,)focused(,|$)/.test(flags) === want) return looks ? 'seen' : 'first';
            looks += 1;
            await new Promise((r) => setTimeout(r, 50));
          }
          return null;
        };
        (async () => {
          if (!focused) {
            // The page's own focus-out first (tmux may not have read it yet), then a focus-in to leave from.
            if (!(await shows(false)) || gone) return end(200);
            term.write('\x1b[I');
            if (!(await shows(true))) return end(200);
          }
          if (gone) return;
          term.write('\x1b[O');
          end((await shows(false)) === 'seen' ? 0 : 200);
        })();
      },
    };
  }

  /** The flags tmux shows for its client of process `pid` (attached,focused,...), or null when it has no such client. */
  async #clientFlags(pid) {
    try {
      const out = String(await this.run(['list-clients', '-F', '#{client_pid}\t#{client_flags}'], { now: true }));
      const row = out.split('\n').find((l) => l.split('\t')[0] === String(pid));
      return row === undefined ? null : row.split('\t')[1] || '';
    } catch {
      return null;
    }
  }

  /** The writer's filter that doubles session `name`'s prefix key; one that changes nothing when tmux cannot say. */
  async #prefixFilter(name) {
    try {
      const [prefix, prefix2, escapeTime] = String(await this.run(['display-message', '-p', '-t', `=${name}`, '#{prefix}\t#{prefix2}\t#{escape-time}'])).trim().split('\t');
      const joinMs = Number(escapeTime) || 0;
      return prefixDoubler(prefixBytes({ prefix, prefix2, keys: await this.run(['list-keys', '-T', 'prefix']) }), { joinMs });
    } catch {
      return (s) => s;
    }
  }

  /** The whole tmux server (tests; the dashboard never ends it): every pane's programs first, as in kill. */
  async killServer() {
    await this.#endPrograms(['list-panes', '-a', '-F', SHELL_FORMAT]);
    return this.run(['kill-server']).catch(() => {});
  }
}
