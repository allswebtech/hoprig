// The arguments of a .cmd connector (src/winspawn.mjs cmdShimArgs). Claude Code starts a .cmd through cross-spawn
// (each argument quoted, the line caret-escaped once; crossSpawnArgument below is a copy of its escaping), and the
// .cmd reads its %* once more. The two cmd.exe readings and the program's own (MSVC) reading are played here, so this
// proves on every system that every accepted argument arrives exactly and nothing reaches cmd.exe as a command.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cmdShimArgs } from '../../src/winspawn.mjs';

// A copy, for this test only, of the argument escaping of the npm package cross-spawn (lib/util/escape.js), as built
// into Claude Code, which starts stdio connectors through it. Its backslash regexes are lazy: only the last backslash
// of a run before a double quote, or at the end, is doubled. That is why cmdShimArgs refuses such runs of two or more.
const CS_META = /([()\][%!^"`<>&|;, *?])/g;
function crossSpawnArgument(arg, doubleEscapeMetaChars) {
  arg = `${arg}`;
  arg = arg.replace(/(?=(\\+?)?)\1"/g, '$1$1\\"');
  arg = arg.replace(/(?=(\\+?)?)\1$/, '$1$1');
  arg = `"${arg}"`;
  arg = arg.replace(CS_META, '^$1');
  if (doubleEscapeMetaChars) arg = arg.replace(CS_META, '^$1');
  return arg;
}

// One cmd.exe reading: carets off outside quotes; a bare & | < > there would end or redirect the command.
function cmdRead(line) {
  let out = '';
  let inside = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inside = !inside;
    else if (!inside && ch === '^') {
      out += line[++i];
      continue;
    } else if (!inside && /[&|<>]/.test(ch)) throw new Error(`breaks out at ${i}: ${line}`);
    out += ch;
  }
  return out;
}

// The program's reading of its command line (MSVC rules, as Node and most programs read it).
function msvcSplit(line) {
  const out = [];
  let i = 0;
  while (i < line.length) {
    while (line[i] === ' ' || line[i] === '\t') i++;
    if (i >= line.length) break;
    let a = '';
    let q = false;
    for (; i < line.length; i++) {
      const ch = line[i];
      if (!q && (ch === ' ' || ch === '\t')) break;
      if (ch === '\\') {
        let n = 0;
        while (line[i] === '\\') n++, i++;
        if (line[i] === '"') {
          a += '\\'.repeat(n >> 1);
          if (n % 2) a += '"';
          else q = !q;
        } else {
          a += '\\'.repeat(n);
          i--;
        }
      } else if (ch === '"') q = !q;
      else a += ch;
    }
    out.push(a);
  }
  return out;
}

// What the program gets: cross-spawn's line, cmd.exe /c, then the .cmd's %* read once more.
const arrives = (args, file = 'C:\\tools\\npx.cmd', twice = false) =>
  msvcSplit(cmdRead(cmdRead(cmdShimArgs(file, args).map((a) => crossSpawnArgument(a, twice)).join(' '))));

const hard = ['&', '|', '<', '>', '^', '%', '!', '(', ')', 'two words', 'tail\\', '', '"', 'x&y', '%PATH%', 'c^d', 'a|b', '<in>',
  '(p)', 'bang!', 'semi;comma,', 'star*?', 'back`tick', 'q"uote & calc', '"&"', '\\"&', 'a\\"b|c', 'one\\', '""&&""', '"', 'end"'];

test('every hard argument alone arrives exactly and runs nothing', () => {
  for (const a of hard) assert.deepEqual(arrives([a]), [a], JSON.stringify(a));
});

test('all of them in one line, in both orders: the quoting of one argument carries to the next', () => {
  assert.deepEqual(arrives(hard), hard);
  assert.deepEqual(arrives([...hard].reverse()), [...hard].reverse());
  assert.deepEqual(arrives(['--header', '{"Authorization":"Bearer a&b"}', 'x&y']), ['--header', '{"Authorization":"Bearer a&b"}', 'x&y']);
});

test('arguments without a double quote are handed on as they are, as before', () => {
  const plain = ['-y', 'two words', '100%', 'x&y', 'tail\\'];
  assert.deepEqual(cmdShimArgs('C:\\tools\\npx.cmd', plain), plain);
  assert.deepEqual(cmdShimArgs('C:\\tools\\npx.cmd', ['q"&']), ['q"^&'], 'the & the second reading sees outside quotes gets its caret');
});

test('an npm .bin shim, which cross-spawn escapes twice itself, gets the arguments as they are', () => {
  const file = 'C:\\p\\node_modules\\.bin\\tool.cmd';
  assert.deepEqual(cmdShimArgs(file, ['q"&']), ['q"&']);
  assert.deepEqual(arrives(hard, file, true), hard);
});

test('a line break cannot be carried through cmd.exe: null, the connector is left out', () => {
  assert.equal(cmdShimArgs('C:\\tools\\npx.cmd', ['a\nb']), null);
  assert.equal(cmdShimArgs('C:\\tools\\npx.cmd', ['ok', 'a\r']), null);
});

// What cross-spawn cannot deliver exactly: two or more backslashes right before a double quote, or at the end.
const refused = ['a\\\\"b', 'x\\\\\\"&', '\\\\"', 'tail\\\\', 'end\\\\\\', '{"p":"C:\\\\"}'];
const bad = (a) => /[\r\n]/.test(a) || /\\{2,}("|$)/.test(a);

test('two or more backslashes before a double quote or at the end: null, the connector is left out', () => {
  for (const a of refused) {
    assert.equal(cmdShimArgs('C:\\tools\\npx.cmd', ['ok', a]), null, JSON.stringify(a));
    assert.equal(cmdShimArgs('C:\\p\\node_modules\\.bin\\tool.cmd', [a]), null, JSON.stringify(a));
  }
  // Handed on as they are (the npm .bin case), each of them really does not arrive: the refusal is not wider than needed.
  for (const a of refused) {
    const line = [a, 'next'].map((x) => crossSpawnArgument(x, true)).join(' ');
    assert.notDeepEqual(msvcSplit(cmdRead(cmdRead(line))), [a, 'next'], JSON.stringify(a));
  }
  // One backslash is doubled right by cross-spawn, so it is kept.
  assert.deepEqual(arrives(['a\\"b', 'tail\\', 'a\\\\b']), ['a\\"b', 'tail\\', 'a\\\\b']);
});

test('random argument lists: null exactly for the shapes above, every other list arrives exactly', () => {
  let seed = 12345;
  const rnd = (n) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
  const chars = ['a', 'b', ' ', '"', '"', '\\', '\\', '&', '|', '<', '>', '^', '%', '!', '(', ')', ';', ',', '*', '?', '`', '=', '\t'];
  const files = [['C:\\tools\\npx.cmd', false], ['C:\\p\\node_modules\\.bin\\tool.cmd', true]];
  let accepted = 0;
  for (let k = 0; k < 4000; k++) {
    const args = Array.from({ length: 1 + rnd(4) }, () => Array.from({ length: rnd(9) }, () => chars[rnd(chars.length)]).join(''));
    const [file, twice] = files[k % 2];
    const r = cmdShimArgs(file, args);
    assert.equal(r === null, args.some(bad), JSON.stringify(args));
    if (r === null) continue;
    accepted++;
    assert.deepEqual(arrives(args, file, twice), args, JSON.stringify(args));
  }
  assert.ok(accepted > 1000, `accepted ${accepted}`);
});

test('Windows: a real .cmd started as Claude Code starts it prints the arguments exactly', { skip: process.platform !== 'win32' && 'needs cmd.exe' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-cmdshim-'));
  try {
    fs.writeFileSync(path.join(dir, 'print.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)))\n');
    const file = path.join(dir, 'print args.cmd');
    fs.writeFileSync(file, `@"${process.execPath}" "%~dp0print.js" %*\r\n`);
    const args = hard;
    // cross-spawn: the file caret-escaped, each argument crossSpawnArgument(a, false), all through cmd.exe /d /s /c.
    const line = [file.replace(CS_META, '^$1'), ...cmdShimArgs(file, args).map((a) => crossSpawnArgument(a, false))].join(' ');
    const was = process.env.HOPRIG_SEAL_REAL; // seal: kept, to be put back after this one start
    process.env.HOPRIG_SEAL_REAL = [was, 'cmd'].filter(Boolean).join(','); // seal: only the real cmd.exe reads the line twice as a .cmd start does; it runs the test's own .cmd and Node only
    let r;
    try {
      r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { windowsVerbatimArguments: true, encoding: 'utf8', cwd: dir });
    } finally {
      if (was === undefined) delete process.env.HOPRIG_SEAL_REAL; // seal: the system cmd for this one start only
      else process.env.HOPRIG_SEAL_REAL = was; // seal: the value before this start
    }
    assert.equal(r.status, 0, `${r.error ? r.error.code : ''} ${r.stderr}`);
    assert.deepEqual(JSON.parse(r.stdout), args);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
