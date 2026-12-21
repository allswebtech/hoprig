// The simulator's picture line (src/ios/simulator.mjs SHOT_LINE) in a real shell, as this Mac and a linked Mac run it:
// a stand-in `xcrun` that behaves like Xcode 27.1's (a file for any name, `-` too, its "Wrote screenshot" line on
// standard output), so the test proves the line itself: the picture's bytes alone on standard output, its folder gone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { lineOf, spawnRun } from '../../src/ios/macexec.mjs';
import { SCREEN, UDID } from './fakemac.mjs';

const S = await import('../../src/ios/simulator.mjs');
const skip = process.platform === 'win32' && 'the line runs on a Mac; Windows has no sh';

function stage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-shot-test-'));
  const bin = path.join(dir, 'bin');
  const tmp = path.join(dir, 'tmp');
  fs.mkdirSync(bin);
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(dir, 'screen.png'), SCREEN);
  fs.writeFileSync(path.join(bin, 'xcrun'), [
    '#!/bin/sh',
    '# xcrun simctl io <udid> screenshot --type=png <name>, as Xcode 27.1 does it',
    '[ "$1 $2 $4 $5" = "simctl io screenshot --type=png" ] || exit 64',
    '[ "$3" = "$WANT_UDID" ] || { echo "Invalid device: $3" >&2; exit 148; }',
    'echo "$6" >> "$SHOT_LOG"',
    '[ -z "$SLOW" ] || exec sleep "$SLOW"',
    'cp "$SHOT_SRC" "$6" || exit 1',
    'echo "Wrote screenshot to: $6"',
  ].join('\n'), { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, TMPDIR: tmp, SHOT_SRC: path.join(dir, 'screen.png'), SHOT_LOG: path.join(dir, 'log'), WANT_UDID: UDID };
  return { dir, tmp, env, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('the picture line gives the PNG alone on standard output and leaves no file, here and through a login shell', { skip }, async () => {
  const s = stage();
  try {
    const argv = ['sh', '-c', S.SHOT_LINE, 'sh', UDID];
    // Here: the words as an array. On a linked Mac: one line of a shell (macexec.mjs lineOf), as ssh hands it over.
    for (const [bin, args] of [[argv[0], argv.slice(1)], ['sh', ['-c', lineOf(argv)]]]) {
      const r = await spawnRun(bin, args, { env: s.env, cwd: s.dir, timeoutMs: 10_000 });
      assert.equal(r.ok, true, r.err);
      assert.ok(r.out.equals(SCREEN), 'only the picture on standard output');
      assert.match(r.err, /Wrote screenshot to: /, 'the tool own line goes to standard error');
    }
    const written = fs.readFileSync(path.join(s.dir, 'log'), 'utf8').trim().split('\n');
    assert.equal(written.length, 2);
    for (const f of written) {
      assert.ok(f.startsWith(s.tmp + path.sep), `in the temporary folder: ${f}`);
      assert.ok(!fs.existsSync(path.dirname(f)), `its folder is gone: ${f}`);
    }
    assert.deepEqual(fs.readdirSync(s.tmp), [], 'nothing left in the temporary folder');
    assert.ok(!fs.existsSync(path.join(s.dir, '-')), 'no file named -');
  } finally {
    s.done();
  }
});

test('a picture that fails: its exit and words come back, nothing on standard output, no file left', { skip }, async () => {
  const s = stage();
  try {
    const r = await spawnRun('sh', ['-c', S.SHOT_LINE, 'sh', '00000000-0000-4000-8000-000000000000'], { env: s.env, cwd: s.dir, timeoutMs: 10_000 });
    assert.equal(r.ok, false);
    assert.equal(r.code, 148);
    assert.equal(r.out.length, 0);
    assert.match(r.err, /Invalid device/);
    assert.deepEqual(fs.readdirSync(s.tmp), []);
  } finally {
    s.done();
  }
});

test('a picture past its time limit ends then, with the tool, and leaves no folder (a first boot on GitHub\'s Mac left them)', { skip }, async () => {
  const s = stage();
  try {
    const t = Date.now();
    const r = await spawnRun('sh', ['-c', S.SHOT_LINE, 'sh', UDID], { env: { ...s.env, SLOW: '30' }, cwd: s.dir, timeoutMs: 500 });
    assert.equal(r.timedOut, true);
    assert.ok(Date.now() - t < 2500, `ended at its limit, not when the tool would have: ${Date.now() - t} ms`);
    assert.deepEqual(fs.readdirSync(s.tmp), [], 'its folder is gone');
  } finally {
    s.done();
  }
});
