// Starting a program on Windows. Node can start an .exe directly, but a program that npm installed is a
// ".cmd" shim, and those only run through cmd.exe, which has its own quoting rules. This file finds what a bare
// name such as "claude" stands for and builds the command for both cases. Pure functions, so they are tested on
// any system; the result is only used when process.platform is "win32".
import fs from 'node:fs';
import path from 'node:path';

/**
 * The file a command name stands for, searched the way Windows does: as given when it has a folder, else in each
 * PATH folder with each PATHEXT extension. With `cwd` (the folder the program starts in), a relative path is taken
 * from there and a bare name is looked for there first, as Claude Code's own start does (cross-spawn's `which`).
 * Returns null when nothing is found.
 */
export function resolveWindowsBin(bin, env = process.env, exists = fs.existsSync, cwd = null) {
  const exts = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const hasExt = exts.some((e) => bin.toLowerCase().endsWith(e.toLowerCase()));
  const names = hasExt ? [bin] : exts.map((e) => bin + e.toLowerCase());
  if (/[\\/]/.test(bin)) {
    const at = (n) => (cwd && !path.win32.isAbsolute(n) ? path.win32.resolve(cwd, n) : n);
    return names.map(at).find((n) => exists(n)) || null;
  }
  const dirs = [...(cwd ? [cwd] : []), ...(env.Path || env.PATH || '').split(';').filter(Boolean)];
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

/** The longest line cmd.exe takes (Microsoft: "The command line is too long" past 8,191 characters). */
export const CMD_LINE_MAX = 8191;

/** Whether a start plan of windowsSpawnPlan is a cmd.exe line longer than cmd.exe takes. */
export const overCmdLine = (plan) => !!(plan && plan.options && plan.options.windowsVerbatimArguments) && [plan.command, ...plan.args].join(' ').length > CMD_LINE_MAX;

/**
 * How to start `file` with `args`: { command, args, options } for child_process.spawn. An .exe (or .com) starts
 * directly. A .cmd or .bat goes through cmd.exe with every argument escaped, so text such as a prompt with
 * quotes, "&" or "%" arrives unchanged and cannot run anything. cmd.exe ends its command at a line break, and no
 * escape keeps one inside a cmd.exe line: there, the line breaks of an argument (a first message of several lines)
 * become one space each, and the rest arrives as it was. cmd.exe also ends a command word at a '/' (`ipconfig/all`),
 * so a path written with '/' (`C:/tools/npx.cmd`) has each '/' as '\', the same path to Windows, as cross-spawn does.
 * `doubleEscape`: the file hands its arguments to a program with %* (npm's claude.cmd, npx.cmd), which cmd.exe reads
 * a second time; false for a batch file that reads its own parameters (%1, %~1), which get one reading only.
 */
export function windowsSpawnPlan(file, args, env = process.env, doubleEscape = true) {
  if (!/\.(cmd|bat)$/i.test(file)) return { command: file, args, options: {} };
  const line = [file.replace(/\//g, '\\').replace(META, '^$1'), ...args.map((a) => cmdArgument(oneLine(a), doubleEscape))].join(' ');
  return {
    command: env.ComSpec || env.COMSPEC || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    options: { windowsVerbatimArguments: true },
  };
}
