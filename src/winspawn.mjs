// Starting a program on Windows. Node can start an .exe directly, but a program that npm installed is a
// ".cmd" shim, and those only run through cmd.exe, which has its own quoting rules. This file finds what a bare
// name such as "claude" stands for and builds the command for both cases. Pure functions, so they are tested on
// any system; the result is only used when process.platform is "win32".
import fs from 'node:fs';
import path from 'node:path';

/**
 * The file a command name stands for, searched the way Windows does: as given when it has a folder, else in each
 * PATH folder with each PATHEXT extension. Returns null when nothing is found.
 */
export function resolveWindowsBin(bin, env = process.env, exists = fs.existsSync) {
  const exts = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const hasExt = exts.some((e) => bin.toLowerCase().endsWith(e.toLowerCase()));
  const names = hasExt ? [bin] : exts.map((e) => bin + e.toLowerCase());
  if (/[\\/]/.test(bin)) return names.find((n) => exists(n)) || null;
  const dirs = (env.Path || env.PATH || '').split(';').filter(Boolean);
  for (const dir of dirs) {
    for (const n of names) {
      const full = path.win32.join(dir, n);
      if (exists(full)) return full;
    }
  }
  return null;
}

/** An argument for a cmd.exe line: every line break (CR LF, CR, LF) one space. */
export const oneLine = (arg) => String(arg).replace(/\r\n|[\r\n]/g, ' ');

// The characters cmd.exe treats specially outside quotes.
const META = /([()\][%!^"`<>&|;, *?])/g;

/** One argument, quoted for the program (MSVC rules) and then escaped for cmd.exe. */
export function cmdArgument(arg, doubleEscape) {
  let a = String(arg);
  a = a.replace(/(\\*)"/g, '$1$1\\"'); // backslashes before a quote are doubled, the quote escaped
  a = a.replace(/(\\*)$/, '$1$1'); // trailing backslashes are doubled: a closing quote follows
  a = `"${a}"`;
  a = a.replace(META, '^$1');
  // A .cmd shim passes its arguments through cmd.exe a second time.
  if (doubleEscape) a = a.replace(META, '^$1');
  return a;
}

/**
 * How to start `file` with `args`: { command, args, options } for child_process.spawn. An .exe (or .com) starts
 * directly. A .cmd or .bat goes through cmd.exe with every argument escaped, so text such as a prompt with
 * quotes, "&" or "%" arrives unchanged and cannot run anything. cmd.exe ends its command at a line break, and no
 * escape keeps one inside a cmd.exe line: there, the line breaks of an argument (a first message of several lines)
 * become one space each, and the rest arrives as it was.
 */
export function windowsSpawnPlan(file, args, env = process.env) {
  if (!/\.(cmd|bat)$/i.test(file)) return { command: file, args, options: {} };
  const line = [file.replace(META, '^$1'), ...args.map((a) => cmdArgument(oneLine(a), true))].join(' ');
  return {
    command: env.ComSpec || env.COMSPEC || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    options: { windowsVerbatimArguments: true },
  };
}

// cross-spawn's own test for an npm shim it escapes twice (it knows such a file passes its arguments on).
const NPM_BIN_SHIM = /node_modules[\\/].bin[\\/][^\\/]+\.cmd$/i;
// What cmd.exe acts on outside quotes; the double quote is followed instead of escaped.
const SHIM_META = /[()\][%!^`<>&|;, *?]/;

/**
 * The arguments to hand Claude Code for a stdio connector that is a .cmd or .bat (npx.cmd), so the program gets
 * `args` exactly and nothing in them is read as a command. Claude Code starts such a file through cross-spawn: each
 * argument quoted (MSVC rules) and the line caret-escaped once, which cmd.exe /c takes off. The .cmd then passes the
 * arguments on with %*, and cmd.exe reads that text once more, following its quotes: a double quote in an argument
 * (written there as \") turns that reading's quoting around, so after it a bare "&" would end the line. Here each
 * character that this second reading sees outside quotes gets one caret, which that reading takes off again. A file
 * cross-spawn escapes twice itself (node_modules\.bin\*.cmd) gets the arguments as they are. No escape keeps a line
 * break inside a cmd.exe line, and cross-spawn doubles only the last of two or more backslashes right before a double
 * quote or at the end of an argument (its regex is lazy), so the program would read that quote as a closing one and
 * merge the argument with the next: such arguments get null (the connector is left out).
 */
export function cmdShimArgs(file, args) {
  const all = args.map(String);
  if (all.some((a) => /[\r\n]/.test(a) || /\\{2,}("|$)/.test(a))) return null;
  if (NPM_BIN_SHIM.test(file)) return all;
  let inside = false; // the second reading's quoting, carried across the arguments
  return all.map((a) => {
    inside = !inside; // the quote cross-spawn opens the argument with
    let out = '';
    for (const ch of a) {
      if (ch === '"') inside = !inside;
      else if (!inside && SHIM_META.test(ch)) out += '^';
      out += ch;
    }
    inside = !inside; // and the one it closes it with
    return out;
  });
}
