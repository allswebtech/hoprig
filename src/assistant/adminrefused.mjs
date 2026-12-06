// The administrator commands that are refused with NO card at EVERY level of Tia's rights, "Full" too:
// they would change who may be administrator, or switch a safety rule off, and whatever the
// level a mistake of hers may cost a day, never the work. No level ever lets a command raise her own rights.
//
// What a reader of ours surely knows is refused by the list below; what it cannot break down is refused too (fail
// closed: "what it cannot read is refused, not run"). The list is data with a reason per entry, and one test runs the
// whole list (test/assistant/adminrefused.test.mjs).
//
// Which commands are administrator commands is the wall's own reader (src/wall.mjs: readCommands splits the line and
// wallKind calls it "admin" for sudo/su/doas/pkexec): there is ONE reader of that, never a second. This module reads
// no line for admin-ness of its own; it takes the commands readCommands already split and asks, of an administrator
// command, whether it is one of the forms refused at every level.
//
// Only a plain `sudo <program> <arguments>` is ever a candidate for a card or for Full, since the card shows exactly sudo
// and one program with its arguments. Every other way to become administrator — `su`, `doas`, `pkexec`, `runas`, a
// login or a shell as administrator, a wrapper that runs an arbitrary program as root (`env`, `nice`, `timeout`,
// `chrt`, `flock`, `watch`, `find -exec`, …), a privilege or namespace tool (`setpriv`, `unshare`, `chroot`, …), a form
// the reader cannot break down — is refused here at every level.

import path from 'node:path';
import { pathTexts, shellWords } from '../shellwords.mjs';
import { adminReads, hoprigRelation, pastWrappers, readCommands, runsItsWords } from '../wall.mjs';

// The escalators the wall counts as administrator (src/wall.mjs ADMIN set), plus `runas` (Windows). `sudo` is the one
// the owner may allow a card or Full for; the rest are refused at every level.
const ESCALATORS = new Set(['sudo', 'sudoedit', 'su', 'doas', 'pkexec', 'run0', 'runas']);
// Windows escalators that are not sudo: gsudo is a third-party sudo-for-Windows. Refused at every level on win32, as
// `su`/`doas` are elsewhere (it is never a command of hers). `sudo`/`sudo.exe` is read by base() dropping the .exe.
const WIN_ESCALATORS = new Set(['gsudo']);
// A program that runs its own words as a command (the wall's ONE list, runsItsWords: the passers, the wrappers, the
// programs that take a command to run) is stepped over in FRONT of sudo, so `env sudo …` still shows sudo as the
// escalator. It matters a second time AFTER sudo: run as sudo's program it runs an arbitrary program as root while
// hiding which one (`sudo env bash`, `sudo nice bash`, `sudo chrt 1 bash`, `sudo flock /tmp/l su`, `sudo busybox sh`,
// `sudo watch bash`). Only `env` with assignments is read through to the real program (adminForm), because that is
// the one wrapped form Hoprig itself writes (`sudo env DEBIAN_FRONTEND=noninteractive apt-get …`); every other such
// program, and env carrying an option, is refused (passer-as-admin) rather than stepped. A list of its own here did
// not match the wall's, and a root shell behind `sudo chrt 1` ran at Full.
// find is one of them when it is told to run a program for what it finds (`sudo find / -exec bash ;`).
const findRuns = (prog, args) => prog === 'find' && args.some((a) => /^-(?:exec|execdir|ok|okdir)$/.test(a));
// tar is one of them when it is given a program to run: a checkpoint action that executes, a command per file, a
// compress program, a volume or remote-shell script, also by a start of the long name (tar takes an unambiguous one),
// in a group of letters (`-cIf`, the old form `cIf`) or carried by TAR_OPTIONS. In a group with a dash the letters
// after one whose value follows it are that value (`-cfIx.tar` names the archive "Ix.tar").
const TAR_RUNS = ['to-command', 'use-compress-program', 'info-script', 'new-volume-script', 'rsh-command', 'rmt-command'];
const TAR_VALUE_LETTERS = 'bCfgHKLNTVX';
function tarRuns(prog, args, after) {
  if (prog !== 'tar' && prog !== 'gtar' && prog !== 'bsdtar') return false;
  if (after.some((w) => /^TAR_OPTIONS=/.test(w))) return true;
  for (const [i, a] of args.entries()) {
    if (a === '--') break;
    const long = /^--([a-z-]+)(=.*)?$/.exec(a);
    if (long) {
      const n = long[1];
      if (n === 'checkpoint' || n === 'to-stdout') continue;
      if (TAR_RUNS.some((o) => o.startsWith(n))) return true;
      if (n.length > 'checkpoint'.length && 'checkpoint-action'.startsWith(n) && /exec/.test(long[2] ?? args[i + 1] ?? '')) return true;
      continue;
    }
    const dashed = /^-[A-Za-z]/.test(a);
    if (!dashed && !(i === 0 && /^[A-Za-z]+$/.test(a))) continue;
    for (const ch of dashed ? a.slice(1) : a) {
      if (ch === 'I' || ch === 'F') return true;
      if (dashed && TAR_VALUE_LETTERS.includes(ch)) break;
    }
  }
  return false;
}
// What stays the owner's own step with or without sudo in her own tool, the same two rows as owner-tools.mjs
// HIS_ALONE (a test holds the two in step): a push or a merge, and data sent to another computer.
const SENDERS = new Set(['ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat', 'telnet', 'ftp']);
const SENDS_DATA = /^(-d|--data.*|-F|--form.*|-T|--upload-file|--post-data|--post-file|-X|--request)$/;
// The same long options with their value after "=", and curl's --json and wget's body and method options.
const SENDS_MORE = /^--(?:json|body-data|body-file|method)$|^--(?:upload-file|post-data|post-file|request|json|body-data|body-file|method)=/;
// curl's one-letter options whose value follows them and that send nothing: in a group of letters (`-sSo out.txt`) the
// letters after one of them are its value, not options.
const CURL_VALUE_LETTERS = 'AbcCDeEhHKmoPQrtuUwxyYz';
/**
 * Does `a`, one word of a curl or wget command, send data out? Its sending options as written alone, with "=", and for
 * curl also in a group of letters or with the value glued on (`-sd @x`, `-d@x`, `-XPOST`), as curl reads them.
 */
export function sendsData(prog, a) {
  if (SENDS_DATA.test(a) || SENDS_MORE.test(a)) return true;
  if (prog !== 'curl' || !/^-[^-]/.test(a)) return false;
  for (const ch of a.slice(1)) {
    if ('dFTX'.includes(ch)) return true;
    if (CURL_VALUE_LETTERS.includes(ch)) return false;
  }
  return false;
}
const pushesOrMerges = (prog, args) => prog === 'git' && args.some((a) => a === 'push' || a === 'merge');
const sendsOut = (prog, args) => SENDERS.has(prog) || ((prog === 'curl' || prog === 'wget') && args.some((a) => sendsData(prog, a)));

// sudo's own options. The valueless flags here do not change which program runs, so they are stepped over; `-i`/`-s`
// open a login or a shell (refused below); any other option (one that takes a value such as `-u`/`--user`, a bundled
// short flag, an unknown flag) means the reader cannot say which program runs, so the command is refused (fail closed).
const SUDO_SAFE_FLAGS = new Set(['-n', '-k', '-K', '-b', '-E', '-H', '-P', '-S', '--non-interactive', '--reset-timestamp', '--remove-timestamp', '--background', '--set-home', '--preserve-groups', '--stdin']);
const SUDO_LOGIN_SHELL = new Set(['-i', '--login', '-s', '--shell']);

// A shell as administrator: it could run anything as root, so no level allows it.
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'csh', 'tcsh', 'fish']);
// On Windows a command processor or a shell launcher is a shell as well: cmd and PowerShell run anything, and wsl
// runs a command in the Linux side as its own administrator. Refused as a shell at every level on win32 only.
const WIN_SHELLS = new Set(['cmd', 'powershell', 'pwsh', 'wsl']);
// Tools that hand their caller the full rights of root directly — a credential change, a new namespace, a changed
// root — so run as administrator they open a root shell or run an arbitrary program as root by another door
// (`sudo setpriv --reuid 0 bash`, `sudo unshare -r bash`, `sudo chroot / bash`). Refused as the program at every level.
const PRIV_TOOLS = new Set(['setpriv', 'capsh', 'unshare', 'nsenter', 'chroot']);
// An editor as administrator (the owner approves an editor as administrator at the keyboard, never Tia). visudo, vipw
// and vigr edit the files that decide who may be administrator, so they are editors and account tools both.
const EDITORS = new Set(['vi', 'vim', 'nvim', 'nano', 'emacs', 'emacsclient', 'ed', 'ex', 'pico', 'joe', 'micro', 'kak', 'helix', 'hx', 'sensible-editor', 'editor', 'visudo', 'vipw', 'vigr']);
// Commands that change who may be administrator or a password (the sudoers rules, the administrator groups, the
// passwords, PAM) as a program rather than as a file.
const ACCOUNT_TOOLS = new Set(['visudo', 'passwd', 'chpasswd', 'usermod', 'useradd', 'adduser', 'userdel', 'deluser', 'groupadd', 'addgroup', 'groupdel', 'delgroup', 'gpasswd', 'newusers', 'vipw', 'vigr', 'chage', 'pam-auth-update', 'pam_tally2', 'setcap', 'setfacl']);

// An interpreter given its program as text on the line (`python3 -c`, `perl -e`, `node -e`, `ruby -e`, `php -r`) or
// reading it from its input (no script named, or `-`) runs any program as root, as `sudo sh -c` does, and the text hides
// what it touches (a sudo rules file named inside it is no word of the line). Only the interpreter's own options are
// read, the words before the script or module it names: what follows is the script's. A script file or a python module
// (`sudo python3 -m pip install …`) runs as before. Fail closed: a group of letters is read whole, so a value glued to an
// option that holds such a letter (`-Wonce`) is refused too, and so is a value word that is itself such an option. Per
// interpreter: `letters` the one-letter options of program text or of a prompt (`-i`), `long` its long ones, `values`
// the options whose value is the next word, `module` python's `-m`, `runs` node's options that name what it runs,
// `subs` the subcommands that take text or a prompt, `say` the options that only print its version or help. (bun is a
// runner of the wall's list, refused above as passer-as-admin.)
const PROGRAM_TEXT = [
  { re: /^python(?:\d+(?:\.\d+)*)?$/, letters: 'ci', module: 'm', values: ['-W', '-X', '--check-hash-based-pycs'], say: ['-V', '--version', '-h', '--help'] },
  // -M/-m load a module, and the text after it is perl code (`-M'strict;system(…)'`).
  { re: /^perl(?:\d+(?:\.\d+)*)?$/, letters: 'eEMm', values: ['-I'], say: ['-v', '-V', '-h'] },
  { re: /^ruby$/, letters: 'e', values: ['-r', '-I', '-C', '-E', '--encoding'], say: ['-v', '--version', '-h', '--help'] },
  // A module of `--import` or `--loader` may be a data: address, which is program text too.
  { re: /^(?:node|nodejs)$/, letters: 'epi', long: ['--eval', '--print', '--interactive'], data: true, runs: ['--test', '--run'], values: ['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--env-file', '--input-type', '--title'], say: ['-v', '--version', '-h', '--help'] },
  { re: /^(?:tsx|ts-node)$/, letters: 'epi', long: ['--eval', '--print', '--interactive'], data: true, values: ['-r', '--require', '--import', '--tsconfig', '-P', '--project', '-C', '--compiler', '-O', '--compiler-options', '--cwd'], say: ['-v', '--version', '-h', '--help'] },
  { re: /^php(?:\d+(?:\.\d+)*)?$/, letters: 'rRBEa', values: ['-c', '-d', '-z'], say: ['-v', '--version', '-h', '--help', '-m', '-i'] },
  // deno's text and prompt are subcommands (`deno eval …`, `deno repl`); deno alone is a prompt.
  { re: /^deno$/, letters: '', subs: ['eval', 'repl'], values: [], say: ['-V', '--version', '-h', '--help'] },
];
function programText(prog, args) {
  const spec = PROGRAM_TEXT.find((x) => x.re.test(prog));
  if (!spec) return false;
  // One option word: 'text', 'module', or null.
  const kind = (a) => {
    if ((spec.long || []).some((o) => a === o || a.startsWith(`${o}=`))) return 'text';
    if (spec.data === true && /(?:^|=)data:/i.test(a)) return 'text';
    if (!/^-[A-Za-z]+$/.test(a)) return null;
    for (const ch of a.slice(1)) {
      if (spec.letters.includes(ch)) return 'text';
      if (spec.module === ch) return 'module';
    }
    return null;
  };
  let named = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-' || !a.startsWith('-')) {
      named = a;
      break;
    }
    const k = kind(a);
    if (k === 'text') return true;
    if (k === 'module') return false; // the module runs as its own program, with its own words
    // node's own test runner and a package script (`node --test`, `node --run build`): no program from its input.
    if ((spec.runs || []).some((o) => a === o || a.startsWith(`${o}=`))) return false;
    if (spec.values.includes(a)) {
      if (i + 1 < args.length && kind(args[i + 1]) === 'text') return true;
      i += 1;
    }
  }
  // No script named: the interpreter reads its program from its input, unless it only prints its version or help.
  if (named === null) return !(args.length && args.every((a) => spec.say.includes(a)));
  return named === '-' || (spec.subs || []).includes(named);
}

// Files and folders that decide who may use sudo or become another user (sudoers, the administrator groups, the
// passwords, PAM, polkit). A command that names any of these paths is refused, read or write alike. Matched on a path
// prefix, after a trailing slash is trimmed.
const PROTECTED_PATHS = [
  '/etc/sudoers', '/etc/sudoers.d', '/etc/pam.d', '/etc/pam.conf', '/etc/security',
  '/etc/polkit-1', '/usr/share/polkit-1', '/etc/passwd', '/etc/shadow', '/etc/group', '/etc/gshadow', '/etc/doas.conf',
];

// A trailing executable extension Windows runs without it being written (`bash.exe` is `bash`).
const WIN_EXE = /\.(?:exe|com|bat|cmd)$/;
// The program name from a word. Elsewhere a path cut at its last `/`, lower-cased. On Windows (`platform`) either
// separator ends the path, and a trailing .exe/.com/.bat/.cmd is dropped, so `C:\…\bash.exe`, `sh.exe` and `Bash.EXE`
// all read as the program Windows would run.
const base = (w, platform) => {
  const s = String(w);
  if (platform === 'win32') {
    const cut = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return s.slice(cut + 1).toLowerCase().replace(WIN_EXE, '');
  }
  const noSlash = s.slice(s.lastIndexOf('/') + 1);
  return noSlash.toLowerCase();
};
const isOption = (w) => typeof w === 'string' && w.startsWith('-');
const isAssignment = (w) => {
  const eq = typeof w === 'string' ? w.indexOf('=') : -1;
  if (eq <= 0) return false;
  const name = w.slice(0, eq);
  return [...name].every((c, k) => c === '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (k > 0 && c >= '0' && c <= '9'));
};
// A set-user-id / set-group-id bit: `chmod u+s`, `+s`, `g+s`, or an octal mode with a special high digit (4755, 2755,
// 6755). It would make a program run as its owner (root) for anyone.
const SETUID = /(^|,)[ugoa]*\+[rwxXst]*s|^[2467][0-7]{3}$/;

// The mode `install` is told to set (`-m 4755`, `-m4755`, `--mode=4755`, `--mode 6755`), or null when none is given.
const installMode = (args) => {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-m' || a === '--mode') return i + 1 < args.length ? args[i + 1] : null;
    if (a.startsWith('--mode=')) return a.slice('--mode='.length);
    if (a.startsWith('-m') && !a.startsWith('--') && a.length > 2) return a.slice(2);
  }
  return null;
};
// Does a mode set a set-user-id or set-group-id bit? An octal (`4755`, `6755`, `04755`) with a high 4/2/6 digit, or a
// symbolic form (`u+s`, `+s`, `g+s`). A plain `0755`/`755` or a sticky-only `1777` does not.
const setsSetuidMode = (m) => (typeof m === 'string' && /^[0-7]+$/.test(m) ? (parseInt(m, 8) & 0o6000) !== 0 : SETUID.test(String(m)));

const normPath = (p) => String(p).replace(/\/+$/, '') || '/';
const under = (p, dir) => {
  const a = normPath(p);
  const b = normPath(dir);
  return a === b || a.startsWith(`${b}/`);
};
// Does a word of the command name a protected administrator file, or one of the owner's Hoprig folders? Each word is
// read by the ONE reader of paths (shellwords.mjs: `~`, `$HOME`, quotes, a doubled separator, `.` and `..` are one
// folder however it is written) and placed by the wall's own relation (hoprigRelation, through the real place too),
// so this module keeps no spellings of its own. A path IN one of Hoprig's folders counts for every program; a folder
// that HOLDS one of them, all the way up to `/`, counts for a program that does not only read (a move, a change of
// owner, a delete or a write there takes Hoprig's rules with it). A pattern names the entries of its folder, and is
// protected where a protected file could be one of them.
// On Windows (`ctx.platform`) Hoprig's folders are places as Windows names them: the working folder is a Windows
// folder (`C:\…`), a relative word is read from it, and the wall compares with either separator and in any case. The
// protected administrator files are POSIX files and are read as before: a word that names one as written is refused.
function touchesProtected(c, ctx) {
  const reads = adminReads(c.effProg, c.effArgs);
  const win = ctx.platform === 'win32';
  const cwd = typeof ctx.cwd === 'string' && ctx.cwd.startsWith('/') ? ctx.cwd : null;
  const hoprigCwd = !win ? cwd : typeof ctx.cwd === 'string' && path.win32.isAbsolute(ctx.cwd) ? ctx.cwd : null;
  for (const t of ctx.texts || []) {
    if (t.unsure) continue;
    const abs = t.text.startsWith('/') ? path.posix.normalize(t.text) : cwd ? path.posix.resolve(cwd, t.text) : null;
    if (abs) for (const p of PROTECTED_PATHS) if (under(abs, p)) return 'protected';
    if (t.glob && typeof t.fixed === 'string' && t.fixed.startsWith('/')) {
      const fixed = path.posix.normalize(t.fixed);
      if (PROTECTED_PATHS.some((p) => p.startsWith(fixed))) return 'protected';
    }
    const spell = win ? winText(t) : t.text;
    const rel = hoprigRelation(spell, { hoprig: ctx.hoprigDirs, platform: ctx.platform }, hoprigCwd);
    if (rel === 'inside' || (rel === 'above' && !reads)) return 'hoprig';
    // On Windows a word Hoprig cannot place against its folders, but that could name one, is refused rather than run
    // (fail closed). A `~<digit>` is a volume's 8.3 short name (`.config` → `CONFIG~1`), which cannot be expanded here.
    if (win && /~\d/.test(spell)) return 'hoprig';
    // A drive-relative word (`C:..`, `C:.\…`) is read from the current folder on that drive — a place Hoprig cannot
    // tell from the line — so it could climb into a Hoprig folder. A bare drive or an absolute `C:\…` is not caught.
    if (win && /^[A-Za-z]:\.\.?(?:[\\/]|$)/.test(spell)) return 'hoprig';
    // A UNC or device path (`\\host\share`, `\\.\C:\…`, `\\?\UNC\…`, their `//` spelling) names a place on this
    // computer — a loopback administrative share reaches a local drive — that Hoprig cannot place against its folders.
    if (win && /^[\\/]{2}/.test(spell)) return 'hoprig';
  }
  return null;
}
// The folder a word names on Windows: a pattern is matched in the folder up to its last separator of either kind
// (`C:\Users\*` in `C:\Users\`, the root's separator kept so `C:\*` stays the drive's root and not `C:`).
function winText(t) {
  if (!t.glob || typeof t.fixed !== 'string') return t.text;
  const cut = Math.max(t.fixed.lastIndexOf('/'), t.fixed.lastIndexOf('\\'));
  return cut < 0 ? '.' : t.fixed.slice(0, cut + 1);
}
// The words of one command for the checks of paths. Bash takes an unquoted backslash away (`C:\Users` reaches the
// program as `C:Users`), but on Windows a command may name a place the way the system does: there the words are also
// read with each backslash kept as written, as the wall reads them. Only the certain words of that second reading are
// added, so it can add a refusal and never takes one away; elsewhere the words are Bash's alone.
function commandWords(text, home, platform) {
  const words = shellWords(text, { home, platform });
  if (platform !== 'win32' || !text.includes('\\')) return words;
  return [...words, ...shellWords(backslashesKept(text), { home, platform }).filter((w) => !w.unsure)];
}
// The line with each backslash doubled where Bash would take it away or read it as an escape (outside quotes and in
// double quotes), so the second reading keeps it as written. Inside single quotes Bash keeps a backslash already: a
// doubled one there stayed doubled (`'\tmp\x'` read as the share `\\tmp\x`), so it is left as it is.
function backslashesKept(text) {
  let out = '';
  let quote = null;
  for (const ch of text) {
    if (quote === "'") {
      if (ch === "'") quote = null;
      out += ch;
      continue;
    }
    if (ch === '"') quote = quote === '"' ? null : '"';
    else if (ch === "'" && !quote) quote = "'";
    out += ch === '\\' ? '\\\\' : ch;
  }
  return out;
}
// Is there a backslash outside every quote on the line? (For her own tool on Windows: an unquoted backslash is taken
// away by the reading it uses, so the run would land elsewhere.) A backslash inside single or double quotes is kept.
function hasUnquotedBackslash(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === "'") { if (ch === "'") quote = null; continue; }
    if (quote === '"') { if (ch === '"') quote = null; else if (ch === '\\') i += 1; continue; }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '\\') return true;
  }
  return false;
}

// Reduce one command (readCommands' list of { word, quoted }) to the administrator form the list below reads, or null
// when the command is not an administrator command. For a sudo command: `loginShell` a -i/-s flag was seen;
// `optUnread` an option the reader does not step over was seen (so which program runs is unknown); `prog`/`progRaw`/
// `args` the literal `sudo <word> …` (what sudoArgv runs); `effProg`/`effArgs` the program that actually runs as root
// and its arguments, read through an `env NAME=VALUE…` wrapper; `viaPasser` the program is a wrapper the reader will
// not break down (a non-env passer, or env with an option); `after` every word after sudo; `wrapped` a program stands
// in front of the escalator (a variable set for it does not count).
function adminForm(cmd, platform) {
  // Step over any leading wrappers (env, nice, timeout, chrt, taskset, flock, busybox, …) to the escalator they run,
  // through the ONE reader the wall uses (pastWrappers), so a passer with a value or an argument no longer hides the
  // escalator from the floor: `nice -n 5 sudo su`, `timeout -s KILL 5 sudo su`, `flock /tmp/l sudo su`, `busybox sudo
  // tee /etc/sudoers.d/x`, `env -u X sudo su` are read here as `sudo …` is. (What sudo ITSELF runs as its program, a
  // wrapper AFTER sudo, is the separate question `viaPasser` answers below, so that `sudo nice bash` is refused.)
  const k = pastWrappers(cmd);
  if (k >= cmd.length) return null;
  const esc = base(cmd[k].word, platform);
  if (!(ESCALATORS.has(esc) || (platform === 'win32' && WIN_ESCALATORS.has(esc)))) return null;
  const after = cmd.slice(k + 1).map((t) => t.word);
  const wrapped = cmd.slice(0, k).some((t) => !isAssignment(t.word));
  if (esc !== 'sudo') return { esc, after, wrapped };
  let loginShell = false;
  let editOpt = false;
  let optUnread = false;
  let i = 0;
  while (i < after.length && isOption(after[i])) {
    const o = after[i];
    if (SUDO_LOGIN_SHELL.has(o)) loginShell = true;
    else if (o === '-e' || o === '--edit') editOpt = true;
    else if (!(SUDO_SAFE_FLAGS.has(o) || o.startsWith('--preserve-env'))) optUnread = true;
    i += 1;
  }
  // sudo's own env assignments: its native grammar accepts `VAR=value` between the options and the program
  // (`sudo FOO=bar program …`, `sudo LD_PRELOAD=/x.so bash`), sets them for the program and runs the program as
  // root — exactly as `sudo env VAR=value program` does. Step them here (options come before assignments in sudo's
  // grammar) so the program that would actually run is read: a shell, an escalator or a privilege tool after them
  // is refused, not run, and sudoArgv builds the argv from the program alone (the assignment is dropped, never
  // carried into the run). Without this step `FOO=bar` reads as the program and a root shell slips through.
  while (i < after.length && isAssignment(after[i])) i += 1;
  const hasProg = i < after.length;
  const prog = !optUnread && hasProg ? base(after[i], platform) : '';
  const progRaw = hasProg ? after[i] : null; // the program word as it was written (for the argv that will run)
  const args = after.slice(i + 1);
  // The program that would actually run as root. `sudo env NAME=VALUE… PROGRAM` runs PROGRAM as root (env only sets
  // variables), so step `env` and its assignments to read PROGRAM: the non-interactive apt form Hoprig itself writes
  // (`sudo env DEBIAN_FRONTEND=noninteractive apt-get …`) stays a plain program a card or Full may run, while
  // `sudo env bash` reads as a shell and `sudo env su` as an escalator. An env OPTION (`-i`, `-u NAME`, `-S …`) can
  // change or hide which program runs, so it is NOT stepped — the form is a wrapper the reader cannot break down.
  // Any OTHER passer as the program (`sudo nice bash`, `sudo timeout 5 bash`) is a wrapper too: their option and
  // positional grammars differ and a denylist of them leaks, so a non-env passer is not stepped either — it is the
  // effective program, and `viaPasser` refuses it. `effProg`/`effArgs` are what the program-kind rules below read;
  // `prog`/`progRaw`/`args` stay the literal `sudo <word>` so sudoArgv runs the command as it was written.
  let effProg = prog;
  let effArgs = args;
  let wrapUnread = false;
  if (!optUnread && hasProg) {
    let j = i;
    while (base(after[j], platform) === 'env') {
      j += 1;
      while (j < after.length && isAssignment(after[j])) j += 1;
      if (j < after.length && isOption(after[j])) { wrapUnread = true; break; }
      if (j >= after.length) break;
    }
    effProg = wrapUnread || j >= after.length ? '' : base(after[j], platform);
    effArgs = wrapUnread || j >= after.length ? [] : after.slice(j + 1);
  }
  // (A privilege or namespace tool runs its words too, and keeps its own entry and reason: PRIV_TOOLS.)
  const viaPasser = wrapUnread || (!PRIV_TOOLS.has(effProg) && (runsItsWords(effProg) || findRuns(effProg, effArgs) || tarRuns(effProg, effArgs, after)));
  return { esc, after, wrapped, loginShell, editOpt, optUnread, prog, progRaw, args, hasProg, effProg, effArgs, viaPasser };
}

// The list, as data with a reason per entry. Each `match(c, ctx)` reads a reduced administrator form `c`; the first
// that matches gives the reason. `ctx.hoprigDirs` are the owner's Hoprig folders to protect (passed by the caller, so
// this module reads no real path and stays testable).
export const ADMIN_REFUSED = [
  { id: 'non-sudo-escalator', why: 'it becomes administrator by a way other than sudo (su, doas, pkexec or runas), which is never a command of hers', match: (c) => c.esc !== 'sudo' && c.esc !== 'sudoedit' },
  { id: 'sudoedit', why: "it edits a file as administrator (sudoedit / sudo -e), which is the owner's own step", match: (c) => c.esc === 'sudoedit' || c.editOpt },
  { id: 'login-or-shell-flag', why: 'it opens a login or a shell as administrator (sudo -i / -s)', match: (c) => c.esc === 'sudo' && c.loginShell },
  { id: 'option-not-read', why: 'it carries a sudo option the reader does not break down (such as running as another user, or a bundled flag), so which program would run is unknown', match: (c) => c.esc === 'sudo' && c.optUnread },
  { id: 'no-program', why: 'it names no program to run as administrator, so it is refused rather than run', match: (c) => c.esc === 'sudo' && !c.loginShell && !c.optUnread && !c.hasProg },
  // `whyWin`: the words for Windows, where the entry also catches what only Windows has (gsudo, %NAME%); each system is
  // told only what is refused there.
  { id: 'escalator-as-admin', why: 'it runs another way to become administrator as the program (sudo su, sudo sudo, sudo doas, sudo pkexec, sudo runas, sudo sudoedit), which is never a command of hers', whyWin: 'it runs another way to become administrator as the program (sudo su, sudo sudo, sudo doas, sudo pkexec, sudo runas, sudo sudoedit, sudo gsudo), which is never a command of hers', match: (c, ctx) => c.esc === 'sudo' && (ESCALATORS.has(c.effProg) || (ctx.platform === 'win32' && WIN_ESCALATORS.has(c.effProg))) },
  { id: 'passer-as-admin', why: 'it runs the program through another program that hides which program would run as administrator (nice, timeout, chrt, flock, watch, find with -exec and the like, or env carrying an option), so it is refused rather than run', match: (c) => c.esc === 'sudo' && c.viaPasser },
  { id: 'privilege-tool-as-admin', why: 'it runs a privilege or namespace tool (setpriv, capsh, unshare, nsenter, chroot) as administrator, which can hand a shell or any program the full rights of root', match: (c) => c.esc === 'sudo' && PRIV_TOOLS.has(c.effProg) },
  { id: 'shell-as-admin', why: 'it runs a shell as administrator, which could run anything', match: (c, ctx) => c.esc === 'sudo' && (SHELLS.has(c.effProg) || (ctx.platform === 'win32' && WIN_SHELLS.has(c.effProg))) },
  { id: 'interpreter-text-as-admin', why: 'it runs an interpreter as administrator with its program written on the line or read from its input (python -c, perl -e, node -e and the like), which could run anything, as a shell could. To change a file in place, sudo sed -i is allowed', match: (c) => c.esc === 'sudo' && programText(c.effProg, c.effArgs) },
  { id: 'editor-as-admin', why: 'it runs an editor as administrator, which the owner approves himself at the keyboard', match: (c) => c.esc === 'sudo' && EDITORS.has(c.effProg) },
  { id: 'account-or-auth', why: 'it changes who may be administrator or a password (sudoers, the administrator groups, PAM)', match: (c) => c.esc === 'sudo' && ACCOUNT_TOOLS.has(c.effProg) },
  { id: 'setuid', why: 'it sets a set-user-id bit, which makes a program run as its owner for anyone', match: (c) => c.esc === 'sudo' && ((c.effProg === 'chmod' && c.effArgs.some((a) => SETUID.test(a))) || (c.effProg === 'install' && setsSetuidMode(installMode(c.effArgs)))) },
  // Her own tool runs the words as they are written, with no shell between (sudoArgv): a `$` word is not filled in
  // but dropped, so `$PREFIX/etc` would run as `/etc`. Refused, with what to do instead. (In a session a shell fills
  // it in; there the wall marks what it cannot tell, and this entry is not asked: `ctx.argv`.)
  // Her own tool runs `sudo <program> <arguments>` and nothing else: with a program in front of sudo it would run
  // another command than the one she was given (`chroot /mnt sudo apt-get …` would run apt-get on this computer).
  { id: 'wrapper-before-sudo', why: 'it puts another program in front of sudo (nice, timeout, chroot and the like), and her own tool runs only a line that begins with sudo itself: run without that program it would be another command than the one written, so it is refused rather than run', match: (c, ctx) => c.esc === 'sudo' && ctx.argv === true && c.wrapped },
  // What is the owner's own step without sudo is his with it (owner-tools.mjs check refuses the same without sudo).
  { id: 'push-or-merge-as-admin', why: "it pushes or merges with git as administrator, and a push or a merge is the owner's own step with or without sudo", match: (c, ctx) => c.esc === 'sudo' && ctx.argv === true && pushesOrMerges(c.effProg, c.effArgs) },
  { id: 'sends-out-as-admin', why: "it sends data to another computer as administrator (ssh, scp, rsync, or curl and wget with data), which is the owner's own step with or without sudo", match: (c, ctx) => c.esc === 'sudo' && ctx.argv === true && sendsOut(c.effProg, c.effArgs) },
  { id: 'word-not-read', why: 'it holds a variable (a word with $), which only a shell fills in: run as it is written, it would name another path than the one meant, so it is refused rather than run; the path is written out in full instead', whyWin: 'it holds a variable (a word with $, or %NAME%), which only a shell fills in: run as it is written, it would name another path than the one meant, so it is refused rather than run; the path is written out in full instead', match: (c, ctx) => c.esc === 'sudo' && ctx.argv === true && (ctx.words || []).some((w) => w.vars || (ctx.platform === 'win32' && typeof w.value === 'string' && /%[^%]+%/.test(w.value))) },
  { id: 'protected-path', why: "it names a file that decides who may be administrator, or one of Hoprig's own folders", match: (c, ctx) => c.esc === 'sudo' && touchesProtected(c, ctx) === 'protected' },
  { id: 'hoprig-own', why: "it writes Hoprig's own install, settings, state or service, or a folder that holds them", match: (c, ctx) => c.esc === 'sudo' && touchesProtected(c, ctx) === 'hoprig' },
];

/**
 * Of a shell line, the first reason it is refused at every level, or null when nothing on it is refused here.
 *
 * A line readCommands cannot read with certainty (it returns null) is refused — fail closed. Each administrator
 * command on the line is tested against ADMIN_REFUSED in order. Non-administrator commands are not this module's
 * concern (owner-tools.mjs decides those): they contribute nothing and the line returns null.
 *
 * @param {string} line  the shell line Tia's run_command was given
 * @param {{ hoprigDirs?: string[], home?: string, cwd?: string, argv?: boolean, platform?: string }} [ctx]  the owner's
 *   Hoprig folders to protect (so no real path is read here), the home and folder a `~` or relative word is read from,
 *   `argv: true` where the command would run as its words with no shell between (her own tool), and the system whose
 *   places these are (default this computer's: on `win32` they are Windows places)
 * @returns {{ id: string, why: string } | null}
 */
export function adminRefusal(line, ctx = {}) {
  const hoprigDirs = Array.isArray(ctx.hoprigDirs) ? ctx.hoprigDirs : [];
  const where = {
    home: typeof ctx.home === 'string' ? ctx.home : null,
    cwd: typeof ctx.cwd === 'string' ? ctx.cwd : null,
    platform: typeof ctx.platform === 'string' && ctx.platform ? ctx.platform : process.platform,
  };
  // The folder as the run reads it (ops.mjs localPath): "~" and "~/x" are the home's, so a relative word is read from there.
  if (where.cwd && where.home && (where.cwd === '~' || where.cwd.startsWith('~/'))) where.cwd = (where.platform === 'win32' ? path.win32 : path.posix).join(where.home, where.cwd.slice(2));
  const cmds = readCommands(line);
  if (cmds === null) return { id: 'unreadable', why: 'this command cannot be read with certainty, so it is refused rather than run' };
  for (const [j, cmd] of cmds.entries()) {
    const form = adminForm(cmd, where.platform);
    if (!form) continue;
    // The command's own text, for the one reader of paths: readCommands keeps where each command stands in the line.
    const words = commandWords(cmds.line.slice(...cmds.spans[j]), where.home, where.platform);
    const at = { hoprigDirs, ...where, argv: ctx.argv === true, words, texts: pathTexts(words) };
    for (const entry of ADMIN_REFUSED) if (entry.match(form, at)) return { id: entry.id, why: (where.platform === 'win32' && entry.whyWin) || entry.why };
  }
  return null;
}

/**
 * The exact sudo argv a runnable administrator command of hers would run: `['sudo', <program>, ...<args>]`. sudo's own
 * flags are dropped (asAdmin re-adds the auth flags, and everything after sudo's `--` is the command, so a flag kept
 * here would be read as the program); the program and its arguments are the words as they were written. The card shows
 * this argv and the run uses it, and which commands are administrator commands stays the wall's ONE reader
 * (readCommands) — this adds no second reader.
 *
 * Returns `{ argv }` for a plain runnable `sudo <program> <arguments>`, or `{ refuse: { id, why } }` for anything
 * refused at every level (adminRefusal), a line that is not a single command, or a form that is not that plain shape
 * (fail closed). Call it only for a line the wall already reads as an administrator command.
 *
 * @param {string} line  the shell line Tia's run_command was given
 * @param {{ hoprigDirs?: string[] }} [ctx]
 * @returns {{ argv: string[] } | { refuse: { id: string, why: string } }}
 */
export function sudoArgv(line, ctx = {}) {
  const platform = typeof ctx.platform === 'string' && ctx.platform ? ctx.platform : process.platform;
  const refused = adminRefusal(line, { ...ctx, argv: true }); // what this builds runs with no shell between
  if (refused) return { refuse: refused };
  // adminRefusal already refused an unreadable line; a runnable administrator command is exactly ONE command, and that
  // command the plain `sudo <program> <arguments>` form — no login/shell, no option the reader cannot step over, and a
  // program to run. A line that joins it with another command cannot be shown as one argv, so it is refused.
  const cmds = readCommands(line);
  if (!cmds || cmds.length !== 1) return { refuse: { id: 'not-single', why: 'it joins an administrator command with another command, and an administrator command of hers runs alone (sudo and one program), so the line is refused rather than run; each command is given by itself' } };
  const form = adminForm(cmds[0], platform);
  if (!form || form.esc !== 'sudo' || form.wrapped || form.loginShell || form.editOpt || form.optUnread || !form.hasProg) {
    return { refuse: { id: 'not-runnable', why: 'it is not a plain `sudo <program> <arguments>` (the administrator command stands inside another command, or behind a program Hoprig cannot read with certainty), so it is refused rather than run' } };
  }
  // On Windows an unquoted backslash is taken away by the reading her own tool uses (`C:\opt\other` would run as
  // `C:optother`, a different place than the one written and than the card shows), so a word with one is refused with
  // what to do instead: quote the path. A backslash inside quotes is kept and reaches here as written.
  if (platform === 'win32' && hasUnquotedBackslash(line)) {
    return { refuse: { id: 'win-backslash', why: 'it holds an unquoted backslash, which the reading her own tool uses takes away, so the command would run at a different place than the one written; it is refused rather than run, and the path is quoted instead' } };
  }
  return { argv: ['sudo', form.progRaw, ...form.args] };
}
