// The key folders' guard: a session's own tools never read Hoprig's key folders, in any mode (Hands-off on or off,
// bypass, "Allow everything"). Those folders hold what signs in or pays: the providers' sign-ins and API keys
// (profiles), the connectors' keys (<config>/connectors and the run files <state>/connectors/run that carry them for a
// chat), the server and store keys (<config>/host, <config>/store), the team chat's bot token (<config>/team), the
// calendar's private address (<config>/calendar), the backup's key and the bucket's key (<config>/backup), the SSH
// keys of the computers linked with a key file (<config>/ssh-keys), and a restore's and a move's own folders, which
// hold keys in clear for a while (<state>/backup-in, move-kept, move-in, move-out, move-backup), the tokens of a
// lead's parts and a chat's set-up door, the fixed link's tunnel key, the gateway's database copies, and Desk's two
// folders (<config>/desk: the WhatsApp links, the API tokens, the sign-ins; <state>/desk: the customers' chats and media). Single files beside others that hold no key are held as files (paths.mjs keyFiles): the dashboard
// password, the other computers' tokens, Tia's token, the transfer keys, the coding tools' sign-ins, the gateway's
// command token, keys and database, and the like. Hoprig itself reads them in its own process (the dashboard, the hub,
// the router, `hoprig` commands and the ssh they start): none of that is a tool call of a session, so none of it is held.
//
// What is held (PreToolUse "ask": the coding tool draws the owner's card; the PermissionRequest that follows is never
// allowed by Hoprig's hook, so no mode answers it for him). In "Allow everything" (his own choice that nothing asks
// him: hook.mjs keysRefused) the same read is refused at once instead ("deny", keyRefusal): no card, and the reason
// tells the session to use Hoprig's own commands, which read the keys themselves.
//   Read          a file inside a key folder
//   Grep          a search in a key folder, or in a folder around one below the home folder (it searches inside)
//   Glob          a pattern matched in a key folder, or one that can reach into one
//   Bash          a line with a word that names a place inside a key folder (any program: cat, head, less, grep,
//                 cp, base64, …), a pattern that can reach into one, or a folder around one below the home folder
//                 with a program or option that reads a folder whole (grep -r, rg, find, tar, zip, rsync, cp -r, …);
//                 a relative word is read from where the call runs and from each folder the line `cd`s or `pushd`es
//                 to; also inside the text a shell runs for it (sh -c "…", eval "…", "…" | sh), read two levels deep.
//                 A line of Hoprig's own commands only (`hoprig …`, `hop …`) is not held.
// Before the hook a shell gate (launch.mjs keyEntry) starts it only for an event that spells a key folder's own path
// (keyGateTexts), so an ordinary call starts no node process. What the line does not spell that way is never read
// here, though keyHeld would hold it: a glob or a link that stands for a key folder, a `//` or `/./` spelling, a path
// relative to a folder near them that the line does not cd to.
// What it cannot stop, said plainly in SECURITY.md: the gate's misses above, a program of the same user that opens the
// files itself (a script, python, node), a path built in a variable or a $(…) the line does not spell out, a search of
// the whole home folder. The files are the user's own (mode 600): a person or a program with that user's rights can
// read them.
// Only node: imports and Hoprig's own small modules: the hook loads this and the coding tool waits for it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { binFile, keyDirs, keyFiles, tilde } from './paths.mjs';
import { shellWords } from './shellwords.mjs';
import { readCommands } from './wall.mjs';

const CASE_BLIND = process.platform === 'darwin' || process.platform === 'win32';
const fold = (p) => (CASE_BLIND ? p.toLowerCase() : p);

/** The key folders, each with what it holds in the words the card says. */
const WHAT = ['the providers\' sign-ins and keys', 'the connectors\' keys', 'the keys a chat\'s connectors run with', 'the server keys', 'the store keys',
  'the team chat\'s bot token and its linked chats', 'the private address of your calendar',
  'the backup\'s key and the bucket\'s key', 'the files of a restore while it runs', 'the files a move or a restore replaced', 'the SSH keys of your linked computers',
  'the files of a move coming in', 'the files of a move going out', 'what a move took off this computer',
  'the tokens of the lead sessions\' parts', 'the tokens of the chats\' set-up doors', 'the fixed link\'s tunnel key', 'the gateway\'s database copies',
  'Inbox\'s WhatsApp links, API tokens and sign-ins', 'Inbox\'s customer chats and media',
  // the single files (paths.mjs keyFiles)
  'the dashboard password', 'the tokens of your other computers', 'the link to the hub this computer joined', 'the Work webhooks\' secrets', 'your push address and its headers',
  'Tia\'s token', 'this computer\'s transfer keys', 'the key that signs your yes for a project\'s commands', 'the hubs\' relay secrets',
  'the phones\' push addresses', 'the Codex server\'s password', 'the OpenCode server\'s password',
  'the coding tool\'s sign-in', 'Codex\'s sign-in', 'the Cloudflare account\'s certificate',
  'the gateway\'s command token', 'the gateway\'s keys', 'the gateway\'s accounts and keys', 'the gateway\'s accounts and keys', 'the gateway\'s accounts and keys'];
/** The key places: the folders (keyDirs), then the single files (keyFiles); `dir` is the place, a folder or a file. */
export function keyFolders() {
  return [...keyDirs(), ...keyFiles()].map((dir, i) => ({ dir, what: WHAT[i] }));
}

const within = (a, b) => a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);

/** The real place of `p`: the real path of the longest part that exists, with the rest as written. */
function realOf(p) {
  const rest = [];
  let cur = p;
  for (let i = 0; i < 128; i += 1) {
    try {
      return path.join(fs.realpathSync(cur), ...rest);
    } catch {
      const up = path.dirname(cur);
      if (up === cur) return p;
      rest.unshift(path.basename(cur));
      cur = up;
    }
  }
  return p;
}

/** The forms of a place to compare: as written (resolved) and its real place, each case-folded where the disk folds. */
const forms = (p) => [...new Set([path.resolve(p), realOf(path.resolve(p))].map(fold))];

/**
 * Where `p` (absolute) lies against the key folders: { inside: folder } (the folder itself or below it), { around:
 * folder } (a folder that holds one, other than the home folder and what holds it: a read of it whole reads the keys),
 * or null.
 */
export function keyPlace(p, { folders = keyFolders(), home = os.homedir() } = {}) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) return null;
  const here = forms(p);
  const homes = home ? forms(home) : [];
  let around = null;
  for (const f of folders) {
    const ks = forms(f.dir);
    if (here.some((h) => ks.some((k) => within(h, k)))) return { inside: f };
    // Around: p holds k, and p is neither the home folder nor a folder that holds it (a search of the whole home is a
    // step this guard does not hold, SECURITY.md).
    if (!around && here.some((h) => ks.some((k) => within(k, h)) && !homes.some((m) => within(m, h)))) around = { around: f };
  }
  return around;
}

/** A glob part ("prof*", "[pq]rofiles") as a pattern for one name. */
function partRe(part) {
  let re = '';
  for (let i = 0; i < part.length; i += 1) {
    const c = part[i];
    if (c === '*') re += '[^/\\\\]*';
    else if (c === '?') re += '[^/\\\\]';
    else if (c === '[') {
      const e = part.indexOf(']', i + 2);
      if (e < 0) re += '\\[';
      else {
        const body = part.slice(i + 1, e).replace(/\\/g, '\\\\');
        re += `[${body.startsWith('!') ? `^${body.slice(1)}` : body}]`;
        i = e;
      }
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, CASE_BLIND ? 'i' : '');
}

/** Can the pattern `pat` (absolute) match a key folder or a place inside one? → the folder, or null. */
export function globReaches(pat, { folders = keyFolders() } = {}) {
  if (typeof pat !== 'string' || !path.isAbsolute(pat)) return null;
  const parts = pat.split(/[\\/]+/).filter(Boolean);
  for (const f of folders) {
    for (const k of new Set([path.resolve(f.dir), realOf(path.resolve(f.dir))])) {
      const ks = k.split(/[\\/]+/).filter(Boolean);
      let ok = true;
      for (let i = 0; i < ks.length; i += 1) {
        if (parts[i] === '**') break;
        if (i >= parts.length || !partRe(parts[i]).test(ks[i])) {
          ok = false;
          break;
        }
      }
      if (ok) return f;
    }
  }
  return null;
}

// Programs that read the files of a folder whole, and options that make a reader do so (`cp -a` as well).
const WHOLE = new Set(['rg', 'ag', 'ack', 'find', 'tar', 'bsdtar', 'zip', '7z', 'cpio', 'rsync', 'scp', 'restic', 'borg']);
const WHOLE_OPT = /^(?:-[A-Za-z]*[rR][A-Za-z]*|--recursive|--archive)$/;
const base = (w) => path.basename(String(w)).replace(/\.(exe|cmd|bat|com)$/i, '').toLowerCase();
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Is the whole line Hoprig's own commands (`hoprig …`, `hop …`, Hoprig's own program run by node)? */
function hoprigOwn(line) {
  const cmds = readCommands(line);
  if (!cmds || !cmds.length) return false;
  const bin = fold(path.resolve(binFile()));
  return cmds.every((c) => {
    const words = c.map((x) => x.word);
    while (words.length && ASSIGN.test(words[0])) words.shift();
    if (!words.length) return false;
    const head = base(words[0]);
    if (head === 'hoprig' || head === 'hop') return true;
    return head === 'node' && typeof words[1] === 'string' && path.isAbsolute(words[1]) && fold(path.resolve(words[1])) === bin;
  });
}

// The programs that run a text as a shell line (sh -c "…", eval "…", "…" | sh, watch "…", su -c "…").
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish', 'csh', 'tcsh', 'busybox', 'eval', 'source', 'watch', 'su', 'script']);

/**
 * Every word of a line, and of the text it hands a shell to run (a word with a space or a ; on a line that runs a shell
 * or eval), two levels deep. A message or a body that only names a key place (git commit -m "…") is not read again.
 */
function lineWords(text, home, depth = 0) {
  const out = [];
  const words = shellWords(text, { home });
  const runs = depth < 2 && words.some((w) => !w.unsure && SHELLS.has(base(w.value)));
  for (const w of words) {
    out.push(w);
    if (runs && !w.unsure && /[\s;|&]/.test(w.value)) out.push(...lineWords(w.value, home, depth + 1));
  }
  return out;
}

/** The place a word may name: the value after an option's `=` or a NAME=, resolved from `cwd`; null when none. */
function wordPlace(text, cwd) {
  let t = text;
  const eq = t.indexOf('=');
  if (t.startsWith('-')) {
    if (eq < 0) return null;
    t = t.slice(eq + 1);
  } else if (eq > 0 && !t.slice(0, eq).includes('/')) t = t.slice(eq + 1);
  if (!t) return null;
  if (path.isAbsolute(t)) return t;
  return typeof cwd === 'string' && path.isAbsolute(cwd) ? path.join(cwd, t) : null;
}

/**
 * What of a tool call reads a key folder: { tool, dir, what } or null. `cwd` the folder the call runs in (the event's),
 * `home` the home folder a `~` stands for.
 */
export function keyHeld({ tool, input, cwd = null, home = os.homedir(), folders = keyFolders() } = {}) {
  const i = input && typeof input === 'object' ? input : {};
  // A `~` path is the home folder (Claude Code hands hooks the expanded path today; this does not rest on it).
  const homeOf = (p) => (p === '~' ? home : /^~[\\/]/.test(p) ? path.join(home, p.slice(2)) : p);
  const at = (p) => (typeof p === 'string' && p ? (p = homeOf(p), path.isAbsolute(p) ? p : typeof cwd === 'string' && path.isAbsolute(cwd) ? path.join(cwd, p) : null) : null);
  const hit = (f) => (f ? { tool, dir: f.dir, what: f.what } : null);
  const o = { folders, home };
  if (tool === 'Read' || tool === 'NotebookRead') {
    const p = keyPlace(at(i.file_path || i.notebook_path), o);
    return hit(p && p.inside);
  }
  if (tool === 'Grep' || tool === 'LS') {
    const p = keyPlace(at(i.path) || at(cwd), o);
    return hit(p && (p.inside || (tool === 'Grep' && p.around)));
  }
  if (tool === 'Glob') {
    const where = at(i.path) || at(cwd);
    const p = keyPlace(where, o);
    if (p && p.inside) return hit(p.inside);
    const pat = typeof i.pattern === 'string' ? (path.isAbsolute(homeOf(i.pattern)) ? homeOf(i.pattern) : where ? path.join(where, i.pattern) : null) : null;
    if (!pat) return null;
    const fixed = pat.split(/[*?[]/)[0];
    const fp = keyPlace(fixed.endsWith(path.sep) || fixed.endsWith('/') ? fixed.slice(0, -1) || fixed : path.dirname(fixed), o);
    // A pattern from the home folder or above (`**/*.env` in the home) is left: a search of the whole home is not held.
    return fp ? hit(fp.inside || globReaches(pat, o)) : null;
  }
  if (tool === 'Bash') {
    const line = typeof i.command === 'string' ? i.command : '';
    if (!line) return null;
    const found = bashHit(line, cwd, o);
    // A line of Hoprig's own commands only is not held (read only when it names a key folder: most lines do not).
    return found && !hoprigOwn(line) ? hit(found) : null;
  }
  return null;
}

// Programs whose `-r` is "reverse" or "raw" and reads no folder whole (`ls` only without `-R`).
const PLAIN_R = new Set(['sort', 'ls', 'read', 'tail', 'jq']);
const KEYWORDS = new Set(['while', 'until', 'if', 'then', 'do', 'else', 'elif', '!', 'time']);
const R_OPT = /^-[A-Za-z]*[rR][A-Za-z]*$/;

/**
 * The `-r` words of the line that are a PLAIN_R program's own: word → how many. Only a line whose commands can be told
 * apart for certain counts: one with a group, a subshell, a comment, `$'…'` or a `&` or `|` inside a redirection
 * (`>&`, `&>`, `>|`) gives none, so every such option counts as a folder read as before. A copy of a file descriptor
 * (`2>&1`) is taken out first; a wrapper (sudo, env, xargs) is the program then, so its `-r` counts as well.
 */
function plainR(line) {
  const found = new Map();
  const text = line.replace(/(?<![^\s;|])[0-9]?>&[0-9](?![^\s;|&])/g, ' ').replace(/\$\{(\w+)\}/g, '$$$1');
  const bare = text.replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]/g, 'Q');
  if (text.includes("$'") || /[(){}#`]|[<>]\s*[&|]|&\s*[<>]/.test(bare)) return found;
  for (const cmd of readCommands(text) || []) {
    // A word with a variable in it is not the word shellWords counts (it skips it), so it lets nothing off.
    const words = cmd.filter((t) => !t.redirect).map((t) => (t.vars || t.varAfter || t.glued ? '' : t.word));
    while (words.length && (ASSIGN.test(words[0]) || KEYWORDS.has(words[0]))) words.shift();
    const head = words.shift();
    if (!PLAIN_R.has(head)) continue;
    for (const w of words) if (R_OPT.test(w) && !(head === 'ls' && w.includes('R'))) found.set(w, (found.get(w) || 0) + 1);
  }
  return found;
}

const CD = new Set(['cd', 'pushd']);

/** The key folder a shell line reads, or null (keyHeld). */
function bashHit(line, cwd, o) {
  const words = lineWords(line, o.home);
  const cp = words.some((w) => !w.unsure && base(w.value) === 'cp');
  const plain = plainR(line);
  // Each `-r` word of a plain program is let off once; one more of the same spelling counts.
  const folderOpt = (v) => {
    if (!WHOLE_OPT.test(v)) return false;
    const n = plain.get(v) || 0;
    if (n) plain.set(v, n - 1);
    return !n;
  };
  const whole = words.some((w) => !w.unsure && (folderOpt(w.value) || WHOLE.has(base(w.value)) || (cp && /^-[A-Za-z]*a/.test(w.value)) || w.value.includes('**')));
  // Where a relative word is read from: the folder the call runs in, and each folder the line moves to (a cd that
  // fails, or one in a subshell, leaves the shell where it was, so the earlier ones count as well). A bare `cd` goes home.
  const cwds = typeof cwd === 'string' && path.isAbsolute(cwd) ? [cwd] : [];
  if (o.home && words.some((w) => !w.unsure && CD.has(w.value))) cwds.push(o.home);
  let prev = null;
  for (const w of words) {
    if (w.unsure) {
      prev = null;
      continue;
    }
    if (prev && CD.has(prev.value) && !w.value.startsWith('-')) {
      const to = path.isAbsolute(w.value) ? w.value : cwds.length ? path.join(cwds[cwds.length - 1], w.value) : null;
      if (to && !cwds.includes(to)) cwds.push(to);
    }
    prev = w;
    for (const at of cwds.length ? cwds : [null]) {
      const f = wordHit(w, at, whole, o);
      if (f) return f;
    }
  }
  return null;
}

/** The key folder one word of a shell line reads, read from the folder `cwd`, or null. */
function wordHit(w, cwd, whole, o) {
  const p = wordPlace(w.value, cwd);
  if (!p) return null;
  if (w.glob) {
    // The folder the pattern is matched in: up to the fixed text's last separator, or where it runs.
    const fixed = w.fixed ? wordPlace(w.fixed, cwd) : typeof cwd === 'string' ? cwd : null;
    const dir = fixed && w.fixed && !/[\\/]$/.test(w.fixed) ? path.dirname(fixed) : fixed;
    const fp = dir ? keyPlace(dir, o) : null;
    if (fp && fp.inside) return fp.inside;
    if (fp && fp.around) {
      const f = globReaches(p, o);
      if (f || whole) return f || fp.around;
    }
    return null;
  }
  const kp = keyPlace(p, o);
  if (kp && kp.inside) return kp.inside;
  if (kp && kp.around && whole) return kp.around;
  return null;
}

/** The line in the coding tool's dialog for a held read. */
export const keyLine = (h) => `Hoprig holds this in every mode: it reads ${h.what} in ${tilde(h.dir)}, which only Hoprig itself reads. Yes runs it once; No does not run it.`;

/** The reason of a read refused in "Allow everything": what the session reads in the tool's result. */
export const keyRefusal = (h) => `Hoprig keeps its key files from sessions: this reads ${h.what} in ${tilde(h.dir)}. Use hoprig commands instead (they read the keys themselves); do not read the files another way.`;

/**
 * The hook's answer for a PreToolUse event that reads a key folder: { output, held, act, refused } or null. `act` is the
 * hold as the wall's own kind of Hoprig's own files (wall.mjs WALL_TITLE settings), what the run record keeps (askcard.mjs
 * heldRecord), so a terminal's card says why it waits: the call's path or command is its part. `refuse` (asked only for
 * a held read): the session is in "Allow everything", so the read is refused at once ("deny", no card, refused: true).
 */
export function keyHold(ev, { home = os.homedir(), folders = keyFolders(), refuse = null } = {}) {
  if (!ev || ev.hook_event_name !== 'PreToolUse') return null;
  const held = keyHeld({ tool: ev.tool_name, input: ev.tool_input, cwd: typeof ev.cwd === 'string' ? ev.cwd : null, home, folders });
  if (!held) return null;
  const i = ev.tool_input && typeof ev.tool_input === 'object' ? ev.tool_input : {};
  const part = [i.command, i.file_path, i.notebook_path, i.path, i.pattern].find((v) => typeof v === 'string' && v) || held.dir;
  let refused = false;
  try {
    refused = typeof refuse === 'function' && refuse() === true;
  } catch {
    refused = false; // not known: his card, as in every other mode
  }
  const decision = refused ? { permissionDecision: 'deny', permissionDecisionReason: keyRefusal(held) } : { permissionDecision: 'ask', permissionDecisionReason: keyLine(held) };
  return { output: { hookSpecificOutput: { hookEventName: 'PreToolUse', ...decision } }, held, act: { kind: 'settings', why: 'settings', part }, refused };
}
