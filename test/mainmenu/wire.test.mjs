// `hoprig` alone and a flag first go through the main menu; without a terminal the old line and exit code stay, with
// one more line that says where every command is listed; an unknown word is refused as before. The chosen words run
// through the same dispatch, the command line printed first; after a look the menu comes back, after a session it ends.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { probeEnv } from '../../tools/build-skill.mjs';
import { sealed } from '../seal.mjs';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mainmenu-wire-')));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
for (const [k, v] of Object.entries(probeEnv(home))) if (k !== 'PATH' && k !== 'NO_COLOR') process.env[k] = v;

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const BIN = path.join(ROOT, 'bin', 'hoprig.mjs');
const P = await import('../../src/profiles.mjs');
const { mainMenu } = await import('../../src/mainmenu/index.mjs');
const { projectDir } = await import('../../src/sessions.mjs');
fs.mkdirSync(path.join(home, 'profiles'), { recursive: true });
P.writeProfile('alpha', { label: 'Claude Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat01-made-up-alpha' } });
P.writeProfile('beta', { label: 'Claude Pro', env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-' + 'ant-oat01-made-up-beta' } });

const hop = (...args) => spawnSync(process.execPath, [BIN, ...args], { env: sealed({ ...probeEnv(home), PORT: '0' }), cwd: home, encoding: 'utf8', input: '' });
const OLD = 'hoprig: no terminal to show the menu in. Name the profile: hoprig <profile> [args]\n';

test('no terminal: the old line, one more, exit code 2 and nothing on the output; also with a flag first', () => {
  for (const args of [[], ['-c'], ['--model', 'x']]) {
    const r = hop(...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(r.stdout, '', args.join(' '));
    assert.equal(r.stderr, `${OLD}hoprig: every command is listed by: hoprig help\n`, args.join(' '));
  }
});

test('an unknown word: the old line, then the top help, on the error output, exit code 2; a provider name starts it', () => {
  const r = hop('nosuchword');
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.ok(r.stderr.startsWith('hoprig: "nosuchword" is neither a command nor a profile.\n\nHoprig — '), r.stderr.slice(0, 200));
  assert.equal(r.stderr.slice(r.stderr.indexOf('\n\n') + 2), hop('help').stdout);
});

test('the menu runs only for these two forms, loaded late; the dashboard launch file is read once', () => {
  const src = fs.readFileSync(BIN, 'utf8');
  assert.doesNotMatch(src, /^import .*mainmenu/m, 'no static import of the menu');
  assert.equal([...src.matchAll(/import\('\.\.\/src\/mainmenu\//g)].length, 1, 'one dynamic import, in startFromMenu');
  assert.match(src, /async function main\(words\) \{\n {2}if \(words === undefined\) \{\n {4}applyLaunch\(\);/, 'applyLaunch only on the first call');
});

/** Lines into the menu one by one (the plain form: no terminal), what `run` was handed, and what was printed. */
async function menu(lines, codes = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  let out = '';
  output.on('data', (b) => { out += b; });
  const ran = [];
  const run = async (argv) => {
    ran.push(argv.join(' '));
    output.write(`(${argv[0]} ran)\n`);
    return codes[argv[0]] ?? 0;
  };
  const done = mainMenu(undefined, run, { input, output, env: { TERM: 'dumb' } });
  let settled = false;
  done.then(() => { settled = true; });
  for (const l of lines) {
    await new Promise((r) => setTimeout(r, 30));
    if (settled) break;
    input.write(`${l}\n`);
  }
  const code = await Promise.race([done, new Promise((r) => setTimeout(() => r('still waiting'), 3000))]);
  return { code, ran, out };
}

test('a look comes back to the menu below its output; a session ends it with its exit code; leaving is 0', async () => {
  let m = await menu(['h', 'p', '2', 'q']);
  assert.deepEqual([m.code, m.ran], [0, ['doctor', 'profiles usage']]);
  assert.match(m.out, /The same from the command line:\n {2}hoprig doctor\n\(doctor ran\)\n\nHoprig · /, 'the line, the output, the menu again');
  m = await menu(['2c'], { beta: 7 });
  assert.deepEqual([m.code, m.ran], [7, ['beta']], 'no earlier session here: a new one');
  assert.match(m.out, /There is no earlier session in this folder; starting a new one\.\nThe same from the command line:\n {2}hoprig beta\n/);
  const dir = projectDir(process.cwd());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '11111111-2222-4333-8444-555555555555.jsonl'), '{}\n');
  m = await menu(['2c'], { beta: 7 });
  assert.deepEqual([m.code, m.ran], [7, ['beta -c']], 'the session\'s code is the menu\'s');
  assert.match(m.out, /The same from the command line:\n {2}hoprig beta -c\n/);
  m = await menu(['']);
  assert.deepEqual(m.ran, ['alpha'], 'Enter alone: the provider Enter takes');
  // No provider of OpenCode and no service here: More has six rows, Every command is the sixth.
  m = await menu(['m', '6']);
  assert.deepEqual([m.code, m.ran], [0, ['help']], 'Every command ends the menu');
  m = await menu(['q']);
  assert.deepEqual([m.code, m.ran], [0, []]);
  assert.doesNotMatch(m.out, /sk-ant|made-up/, 'no key on the screen');
});
