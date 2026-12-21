// Running a program on a Mac (src/ios/macexec.mjs): the ssh words for a linked Mac (BatchMode, the login shell, each
// word quoted, the folder under his home), the output as bytes, a time limit, and the answer test. ssh is a stand-in of
// the test's own (a spawn that records what it was given and answers like node does), nothing reaches a computer.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';

const X = await import('../../src/ios/macexec.mjs');

/** A spawn that records its call and answers with `out` (bytes), `err` and `code`. */
function fakeSpawn(answer = {}) {
  const calls = [];
  const spawnImpl = (bin, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    const input = [];
    child.stdin.on('data', (c) => input.push(c));
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('close', null)); };
    calls.push({ bin, args, opts, input });
    if (!answer.hang) {
      setImmediate(() => {
        if (answer.out) child.stdout.write(answer.out);
        if (answer.err) child.stderr.write(answer.err);
        child.stdout.end();
        child.stderr.end();
        setImmediate(() => child.emit('close', answer.code ?? 0));
      });
    }
    return child;
  };
  return { calls, spawnImpl };
}

test('a linked Mac: BatchMode ssh, the login shell, quoted words, the folder under his home', async () => {
  const f = fakeSpawn({ out: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff]) });
  const mac = X.sshMac({ name: 'macbook', label: 'MacBook', via: 'ssh', target: 'me@mac.local' }, { spawnImpl: f.spawnImpl });
  const r = await mac.run(['xcrun', 'simctl', 'io', 'AB-12', 'screenshot', '-'], { cwd: '.cache/hoprig-ios/app one' });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.out], [0x89, 0x50, 0x4e, 0x47, 0xff], 'bytes as they came');
  const { bin, args } = f.calls[0];
  assert.equal(bin, 'ssh');
  assert.deepEqual(args.slice(0, 2), ['-o', 'BatchMode=yes']);
  assert.deepEqual(args.slice(-3), ['--', 'me@mac.local', `$SHELL -lic 'cd '\\''.cache/hoprig-ios/app one'\\'' && xcrun simctl io AB-12 screenshot -'`]);
  // A word with a quote or a space cannot leave its place.
  assert.equal(X.lineOf(['idb', 'ui', 'text', 'it\'s $(rm -rf ~)']), `idb ui text 'it'\\''s $(rm -rf ~)'`);
});

test('the input goes to the program; the job-control lines of a login shell are left out', async () => {
  const f = fakeSpawn({ err: 'zsh: no job control in this shell\nreal trouble\n', code: 1 });
  const mac = X.sshMac({ name: 'm', label: 'M', via: 'ssh', target: 'me@m' }, { spawnImpl: f.spawnImpl });
  const lines = [];
  const r = await mac.run(['cat'], { input: Buffer.from('bundle'), onLine: (l) => lines.push(l) });
  assert.equal(r.ok, false);
  assert.equal(r.code, 1);
  assert.equal(r.err, 'real trouble');
  assert.deepEqual(lines, ['real trouble']);
  assert.equal(Buffer.concat(f.calls[0].input).toString(), 'bundle');
});

test('a time limit ends the program and says so', async () => {
  const f = fakeSpawn({ hang: true });
  const r = await X.localMac({ spawnImpl: f.spawnImpl }).run(['xcodebuild', 'archive'], { timeoutMs: 20 });
  assert.equal(r.timedOut, true);
  assert.equal(r.ok, false);
});

test('this Mac: the program by its name, the dashboard\'s secrets out of its environment', async () => {
  const f = fakeSpawn({ out: Buffer.from('Xcode 27.2\n') });
  const env = { PATH: '/usr/bin', HOME: '/home/x', ANTHROPIC_API_KEY: 'sk-' + 'made-up' }; // seal: a made-up spawn reads it, no program starts
  const r = await X.localMac({ spawnImpl: f.spawnImpl, env }).run(['xcodebuild', '-version']);
  assert.equal(r.out.toString(), 'Xcode 27.2\n');
  assert.equal(f.calls[0].bin, 'xcodebuild');
  assert.deepEqual(f.calls[0].args, ['-version']);
  assert.equal(f.calls[0].opts.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(f.calls[0].opts.env.PATH, '/usr/bin');
});

test('does it answer: ssh with a 5 s connect time and the command true', async () => {
  const f = fakeSpawn({ code: 0 });
  assert.equal(await X.sshMac({ name: 'm', via: 'ssh', target: 'me@m' }, { spawnImpl: f.spawnImpl }).reach(), true);
  assert.ok(f.calls[0].args.includes('ConnectTimeout=5'));
  assert.deepEqual(f.calls[0].args.slice(-2), ['me@m', 'true']);
  const down = fakeSpawn({ code: 255 });
  assert.equal(await X.sshMac({ name: 'm', via: 'ssh', target: 'me@m' }, { spawnImpl: down.spawnImpl }).reach(), false);
});
