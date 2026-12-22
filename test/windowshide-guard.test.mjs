// On Windows a console program (powershell, cmd, schtasks, git, npm, node, …) started by the dashboard or a command
// gets a console window of its own unless the start says windowsHide: true (CREATE_NO_WINDOW when no stdio is
// inherited, the window hidden otherwise). The dashboard runs hidden as a Scheduled Task, so a start without it flashes
// a console window on the desktop at every call. Every start of a program under src/ goes through node:child_process,
// and every call of it there says windowsHide: true, or is named here with why it keeps a window on purpose. A function
// of node:child_process that is handed on (a default of an option, promisify) is named here too, with where its call
// is: a new call or a new hand-on anywhere fails this test until it hides its window or is named.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FNS = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']);
const SPEC = String.raw`['"](?:node:)?child_process['"]`;

/** `s` as a regular expression that matches it as plain text. */
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text with comment lines and trailing ` // ` comments blanked (the line count stays). */
const codeOf = (text) => text.split('\n').map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l.replace(/\s\/\/\s.*$/, ''))).join('\n');

/** The text between the parenthesis at `at` and its closing one (strings skipped), or null past 6000 characters. */
function argsAt(code, at) {
  let depth = 0;
  for (let i = at; i < code.length && i < at + 6000; i++) {
    const c = code[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < code.length && code[i] !== c; i++) if (code[i] === '\\') i++;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return code.slice(at + 1, i);
  }
  return null;
}

/**
 * The uses of node:child_process in a module's text: { calls: [{ line, fn, hidden }], passed: [line], unread }.
 * A call is a call of a function of it (a named import, also renamed; a namespace or default import; a destructured or
 * plain require or dynamic import); `hidden` when its arguments say windowsHide: true. `passed`: a function of it named
 * without a call (handed on). `unread`: a mention of the module this reader does not understand (it must be none).
 */
export function childUses(text) {
  const code = codeOf(text);
  const lineAt = (i) => code.slice(0, i).split('\n').length;
  const names = new Map();
  const spaces = new Set();
  const skip = [];
  let read = 0;
  const take = (list) => {
    for (const part of list.split(',')) {
      const n = /^\s*([\w$]+)(?:\s*(?:\bas\b|:)\s*([\w$]+))?\s*$/.exec(part);
      if (n && FNS.has(n[1])) names.set(n[2] || n[1], n[1]);
    }
  };
  const forms = [
    [new RegExp(String.raw`import\s*\{([^}]*)\}\s*from\s*${SPEC}`, 'g'), take],
    [new RegExp(String.raw`import\s+(?:\*\s+as\s+)?([\w$]+)\s+from\s*${SPEC}`, 'g'), (n) => spaces.add(n)],
    [new RegExp(String.raw`(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:await\s+import|require)\s*\(\s*${SPEC}\s*\)`, 'g'), take],
    [new RegExp(String.raw`(?:const|let|var)\s+([\w$]+)\s*=\s*(?:await\s+import|require)\s*\(\s*${SPEC}\s*\)`, 'g'), (n) => spaces.add(n)],
  ];
  for (const [re, fn] of forms) {
    for (const m of code.matchAll(re)) {
      read++;
      fn(m[1]);
      skip.push([m.index, m.index + m[0].length]);
    }
  }
  const unread = [...code.matchAll(new RegExp(String.raw`(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)${SPEC}`, 'g'))].length - read;
  const inSkip = (i) => skip.some(([a, b]) => i >= a && i < b);
  const calls = [];
  const passed = [];
  const aliases = new Map();
  // A call: NAME( or (x || NAME)( ; else a hand-on. A hand-on that names a local of its own (a default `spawnImpl =
  // spawn`, `const spawn = deps.spawn || nodeSpawn`) is followed: every call of that local in the file is read as a call
  // (a local of the same name elsewhere in the file is read too, which can only ask for more).
  const call = (i, end, fn, alias) => {
    const rest = code.slice(end);
    const open = /^\s*\(/.exec(rest) || (/\|\|\s*$/.test(code.slice(Math.max(0, i - 40), i)) && /^\s*\)\s*\(/.exec(rest));
    if (open) {
      const args = argsAt(code, end + open[0].length - 1);
      calls.push({ line: lineAt(i), fn, hidden: args !== null && /\bwindowsHide\s*:\s*true\b/.test(args) });
      return;
    }
    if (alias) return;
    const before = code.slice(Math.max(0, i - 200), i);
    const a = /([\w$]+)\s*=\s*$/.exec(before) || /([\w$]+)\s*=\s*[^;=\n()]*\|\|\s*$/.exec(before);
    if (a && !names.has(a[1])) aliases.set(a[1], { fn, line: lineAt(i) });
    else passed.push(lineAt(i));
  };
  const refs = (name, self = '') => code.matchAll(new RegExp(String.raw`(?<![\w$.#'"\`])(?<!function\s+)${self}${escape(name)}(?![\w$:])`, 'g'));
  for (const [local, fn] of names) {
    for (const m of refs(local)) if (!inSkip(m.index)) call(m.index, m.index + m[0].length, fn, false);
  }
  for (const ns of spaces) {
    for (const m of code.matchAll(new RegExp(String.raw`(?<![\w$.#'"\`])${escape(ns)}\b(\s*\.\s*([\w$]+))?`, 'g'))) {
      if (inSkip(m.index)) continue;
      if (!m[2]) passed.push(lineAt(m.index));
      else if (FNS.has(m[2])) call(m.index, m.index + m[0].length, m[2], false);
    }
  }
  // A local that is never called here is handed on further: a hand-on of its own.
  for (const [local, { fn, line }] of aliases) {
    const before = calls.length;
    for (const m of refs(local, String.raw`(?:this\s*\.\s*)?`)) call(m.index, m.index + m[0].length, fn, true); // kept on the object too
    if (calls.length === before) passed.push(line);
  }
  return { calls: calls.sort((a, b) => a.line - b.line), passed: passed.sort((a, b) => a - b), unread };
}

// file → [how many calls keep their window, why]. A program in the person's own terminal (stdio inherited) shares that
// console and opens no window, and hidden it would hand its hidden show state on to a window it opens on purpose (the
// browser of a sign-in); an opener of the browser must show it.
const TERMINAL = 'runs in the person own terminal (stdio inherited): it shares that console and opens none';
const SHOWN = {
  'src/launch.mjs': [3, `Claude Code, the profile PRERUN and stty: ${TERMINAL}; Claude Code opens the browser of its sign-in`],
  'src/menu.mjs': [1, `claude setup-token: ${TERMINAL}; it opens the browser of its sign-in`],
  'src/codetools/terminal.mjs': [2, `Codex and OpenCode: ${TERMINAL}`],
  'src/editor/codecmd.mjs': [1, `the code command: ${TERMINAL}`],
  'src/setup/rootwork.mjs': [1, `the installer, which the person answers: ${TERMINAL}`],
  'src/workspace/grouptool.mjs': [1, `a tool of a group: ${TERMINAL}`],
  'src/openbrowser.mjs': [1, 'rundll32 url.dll,FileProtocolHandler opens the browser with its own show state: hidden, the browser would be hidden too'],
  'src/demo/index.mjs': [1, 'the demo opens the browser (cmd /c start, detached: no console of its own)'],
  'src/demo/signin.mjs': [1, 'the demo stand-in of a sign-in opens the browser named by BROWSER'],
};

// file → [how many functions of node:child_process are handed on, where they are called with windowsHide: true]
const PASSED = {};

function sources() {
  const out = [];
  for (const dir of ['src', 'bin']) {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || !/\.(mjs|cjs|js)$/.test(e.name)) continue;
      const full = path.join(e.parentPath ?? e.path, e.name);
      out.push([path.relative(ROOT, full).split(path.sep).join('/'), fs.readFileSync(full, 'utf8')]);
    }
  }
  return out;
}

test('every program started under src/ and bin/ hides its console window on Windows, or is named here with why', () => {
  const shown = {};
  const passed = {};
  const unread = [];
  let calls = 0;
  for (const [rel, text] of sources()) {
    const u = childUses(text);
    calls += u.calls.length;
    if (u.unread) unread.push(`${rel} (${u.unread})`);
    const open = u.calls.filter((c) => !c.hidden);
    if (open.length) shown[rel] = open.map((c) => `${c.fn} at line ${c.line}`);
    if (u.passed.length) passed[rel] = u.passed;
  }
  assert.ok(calls > 50, `only ${calls} calls found: the reader no longer sees them`);
  assert.deepEqual(unread, [], 'a use of node:child_process this test cannot read: import it by name (import { spawn } from ...)');
  const faults = [];
  for (const [rel, list] of Object.entries(shown)) {
    if (!SHOWN[rel]) faults.push(`${rel}: ${list.join(', ')} without windowsHide: true (add it to the options in the call, or name it in SHOWN with why)`);
    else if (list.length !== SHOWN[rel][0]) faults.push(`${rel}: ${list.length} calls keep their window (${list.join(', ')}), ${SHOWN[rel][0]} named (${SHOWN[rel][1]})`);
  }
  for (const rel of Object.keys(SHOWN)) if (!shown[rel]) faults.push(`${rel} keeps no window any more: take it off SHOWN`);
  for (const [rel, lines] of Object.entries(passed)) {
    if (!PASSED[rel]) faults.push(`${rel} hands a function of node:child_process on at line ${lines.join(', ')}: name it in PASSED with where it is called`);
    else if (lines.length !== PASSED[rel][0]) faults.push(`${rel}: ${lines.length} hand-ons (lines ${lines.join(', ')}), ${PASSED[rel][0]} named (${PASSED[rel][1]})`);
  }
  for (const rel of Object.keys(PASSED)) if (!passed[rel]) faults.push(`${rel} hands nothing on any more: take it off PASSED`);
  assert.deepEqual(faults, []);
});

test('the reader sees what it must: each form of a start, hidden or not, and nothing in a comment', () => {
  const one = (s) => childUses(s);
  const imp = "import { spawn, execFile as ef, spawnSync } from 'node:child_process';\n";
  assert.deepEqual(one(`${imp}spawn('powershell.exe', args, { stdio: 'pipe' });`).calls, [{ line: 2, fn: 'spawn', hidden: false }]);
  assert.deepEqual(one(`${imp}spawn('powershell.exe', args, {\n  windowsHide: true,\n});`).calls, [{ line: 2, fn: 'spawn', hidden: true }], 'options over lines');
  assert.deepEqual(one(`${imp}ef('git', ['log', ')'], { windowsHide: true }, cb);`).calls, [{ line: 2, fn: 'execFile', hidden: true }], 'renamed, a parenthesis in a string');
  assert.deepEqual(one(`${imp}spawnSync('git', a, { windowsHide: false });`).calls, [{ line: 2, fn: 'spawnSync', hidden: false }], 'false is not hidden');
  assert.deepEqual(one(`${imp}spawn(cmd, args, opts);`).calls[0].hidden, false, 'options in a variable are not read');
  assert.deepEqual(one(`${imp}export function go({ spawn: s = spawn } = {}) {\n  s('cmd.exe', a, {});\n}`), { calls: [{ line: 3, fn: 'spawn', hidden: false }], passed: [], unread: 0 }, 'a default is followed to its call');
  assert.deepEqual(one(`${imp}const run = o.spawn || spawn;\nrun('git', a, { windowsHide: true });`).calls, [{ line: 3, fn: 'spawn', hidden: true }], 'an or is followed');
  assert.deepEqual(one(`${imp}(o.spawnImpl || spawn)('git', a, { cwd });`).calls, [{ line: 2, fn: 'spawn', hidden: false }], 'called through an or');
  assert.deepEqual(one(`${imp}helper({ spawnImpl: spawn });`).passed, [2], 'handed to another module');
  assert.deepEqual(one(`${imp}class T {\n  constructor({ spawnImpl = spawn } = {}) { this.spawnImpl = spawnImpl; }\n  go() { this.spawnImpl('ssh', a, { env }); }\n}`).calls, [{ line: 4, fn: 'spawn', hidden: false }], 'kept on the object');
  assert.deepEqual(one(`${imp}export function go({ spawnImpl = spawn } = {}) {\n  return helper({ spawnImpl });\n}`).passed, [2], 'a local never called here');
  assert.deepEqual(one(`${imp}c.on('spawn', f); this.#spawn();`).calls, [], 'an event name, a private method');
  assert.deepEqual(one(`${imp}// spawn('cmd.exe') shows a window\n  x(); // then spawn(a)`).calls, [], 'comments');
  assert.deepEqual(one(`${imp}o.spawn(a, b); respawn(a);`).calls, [], 'another object, another name');
  assert.deepEqual(one("import cp from 'node:child_process';\ncp.execFileSync('reg', a);\nconst x = cp;").calls, [{ line: 2, fn: 'execFileSync', hidden: false }]);
  assert.deepEqual(one("import cp from 'node:child_process';\nconst x = cp;").passed, [2], 'the module handed on');
  assert.deepEqual(one("const { execSync } = require('child_process');\nexecSync('where git', { windowsHide: true });").calls, [{ line: 2, fn: 'execSync', hidden: true }]);
  assert.deepEqual(one("const { fork } = await import('node:child_process');\nfork(f);").calls, [{ line: 2, fn: 'fork', hidden: false }], 'a dynamic import');
  assert.equal(one("const cp = await import('node:child_process');\ncp.exec('dir');").calls[0].fn, 'exec');
  assert.equal(one("const s = (await import('node:child_process')).spawn;").unread, 1, 'a form it cannot read is said');
  assert.equal(one("diagnostics.subscribe('child_process', f);").unread, 0, 'the name of a channel is no import');
});
