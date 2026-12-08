// A chat's coding tool starts in a scope of that chat's own when the dashboard uses scopes (server/service/scopes.mjs),
// and exactly as before when it does not. Stand-ins: the probe answers from a fake systemd-run, the start is a fake
// child; nothing real is started.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { probeScopes, resetScopes } from '../../src/server/service/scopes.mjs';

const box = sandbox('scopestart');
test.after(() => box.cleanup());
test.afterEach(() => resetScopes());
const { claude } = await import('../../src/chat/engines/claude.mjs');

const ID = '0f1e2d3c-4b5a-4968-8776-655443322110';
const BASE = '/user.slice/user-1000.slice/user@1000.service';

function start(scope) {
  const seen = [];
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 4242, kill() {} });
  child.stdio = [child.stdin, child.stdout, child.stderr, new PassThrough(), new PassThrough()];
  claude.open({
    cwd: box.root, env: {}, sessionId: '7e570000-0000-4000-8000-0000000c0002', version: '2.1.337', mode: 'default', scope,
    command: { command: '/opt/stand-in/claude', args: ['--x'] }, spawnImpl: (cmd, args) => { seen.push([cmd, args]); return child; }, emit: () => {},
  });
  child.emit('exit', 0);
  child.emit('close', 0);
  return seen[0];
}

test('a chat start: in its own scope when scopes are used, unchanged otherwise', async () => {
  const [plain, plainArgs] = start(ID);
  assert.equal(plain, '/opt/stand-in/claude');
  const ok = await probeScopes({
    platform: 'linux', env: { HOPRIG_CHILD_OOM_SCORE: '200' }, total: 16 * 1024 ** 3, find: (c) => `/usr/bin/${c}`, exists: () => true, log: () => {},
    readFile: (f) => (f === '/proc/self/cgroup' ? `0::${BASE}/app.slice/hoprig.service\n` : null), readDir: () => [],
    run: async (cmd, args) => {
      if (cmd.endsWith('systemctl')) return { ok: true, stdout: '' };
      const unit = args.find((a) => a.startsWith('--unit=')).slice(7);
      return { ok: true, stdout: `$HOPRIG_PROBE\n0::${BASE}/hoprig.slice/hoprig-chats.slice/${unit}.scope\n` };
    },
  });
  assert.equal(ok, true);
  const [cmd, args] = start(ID);
  assert.equal(cmd, '/usr/bin/systemd-run');
  assert.match(args.find((a) => a.startsWith('--unit=')), new RegExp(`^--unit=hoprig-chat-${ID}-`));
  assert.deepEqual(args.slice(args.indexOf('--') + 4), [plain, ...plainArgs], 'the same program and words inside the scope, after the gate');
  // A start of no chat (no id given): as before.
  assert.equal(start(undefined)[0], '/opt/stand-in/claude');
});
