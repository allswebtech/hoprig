// The check of the staged gateway copy on the new computer (src/move/gw.mjs, check): a gateway program that is not
// installed there must end in one plain sentence, never in a crash of the dashboard (found by the replay with real
// computers: the child process emitted error with nothing listening, and the whole dashboard stopped).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

const { realGateway } = await import('../../src/move/gw.mjs');

const addon = { id: 'trouteai', command: () => ['/nonexistent/made-up-gateway', '--port', '1'], gateway: { port: () => 20017 }, stop: async () => {}, start: async () => {} };

function missingProgram() {
  return () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => child.emit('error', Object.assign(new Error('spawn made-up ENOENT'), { code: 'ENOENT' })));
    return child;
  };
}

test('a gateway program that cannot be started is a plain refusal, not an unhandled error', async () => {
  const gw = realGateway({ addon: () => addon, spawnImpl: missingProgram(), waitMs: 2000 });
  const r = await gw.check('/tmp/made-up-gateway-copy');
  assert.equal(r.ok, false);
  assert.match(r.reason, /not installed on this computer/);
  assert.match(r.reason, /set it up here/i);
});

test("on Windows a .cmd gateway program is started through cmd.exe with its verbatim option", async () => {
  const seen = [];
  const spawnImpl = (command, args, options) => (seen.push({ command, args, options }), missingProgram()());
  const cmdAddon = { ...addon, command: () => ["C:\\npm\\trouteai.cmd", "--port", "1"] };
  const gw = realGateway({ addon: () => cmdAddon, spawnImpl, waitMs: 2000, platform: "win32" });
  await gw.check("/tmp/made-up-gateway-copy");
  assert.equal(seen.length, 1);
  assert.match(seen[0].command, /cmd\.exe$/i);
  assert.deepEqual(seen[0].args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.equal(seen[0].options.windowsVerbatimArguments, true, "the plan options reach the start");
});

test('a gateway start that throws at once is a plain refusal, not a rejected promise', async () => {
  const spawnImpl = () => {
    throw Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' });
  };
  const gw = realGateway({ addon: () => addon, spawnImpl, waitMs: 2000 });
  const r = await gw.check('/tmp/made-up-gateway-copy');
  assert.equal(r.ok, false);
  assert.match(r.reason, /could not be started: spawn EINVAL/);
});
