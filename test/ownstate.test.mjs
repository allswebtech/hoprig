// Which state folder a running Hoprig process serves (src/ownstate.mjs): the same rule as this process's own stateDir,
// applied to an environment read from the system. Stand-ins: a made-up /proc with one process's environ.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-ownstate-'));
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
fs.mkdirSync(process.env.HOPRIG_STATE_DIR, { recursive: true });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { stateDir, stateDirOf } = await import('../src/paths.mjs');
const O = await import('../src/ownstate.mjs');

test('stateDirOf is stateDir\'s rule: HOPRIG_STATE_DIR, else XDG_STATE_HOME, else HOME', () => {
  assert.equal(stateDirOf(process.env), stateDir());
  assert.equal(stateDirOf({ HOPRIG_STATE_DIR: '/s', XDG_STATE_HOME: '/x', HOME: '/h' }), '/s');
  if (process.platform !== 'win32') {
    assert.equal(stateDirOf({ XDG_STATE_HOME: '/x', HOME: '/h' }), path.join('/x', 'hoprig'));
    assert.equal(stateDirOf({ HOME: '/h' }), path.join('/h', '.local', 'state', 'hoprig'));
  }
});

test('processEnv and stateOfProcess read a process\'s environ; nothing on another system or for a pid that is not there', () => {
  const proc = path.join(tmp, 'proc');
  fs.mkdirSync(path.join(proc, '4242'), { recursive: true });
  fs.writeFileSync(path.join(proc, '4242', 'environ'), ['HOME=/made-up/someone', 'HOPRIG_STATE_DIR=/copies/state', 'EMPTY=', ''].join('\0'));
  assert.deepEqual(O.processEnv(4242, { proc, platform: 'linux' }), { HOME: '/made-up/someone', HOPRIG_STATE_DIR: '/copies/state', EMPTY: '' });
  assert.equal(O.stateOfProcess(4242, { proc, platform: 'linux' }), '/copies/state');
  assert.equal(O.processEnv(4242, { proc, platform: 'darwin' }), null);
  assert.equal(O.processEnv(4343, { proc, platform: 'linux' }), null);
});

test('otherState: null for this Hoprig\'s own folder (also by another spelling of it) or when it cannot be told; else the folder and whether it is gone', () => {
  const own = stateDir();
  assert.equal(O.otherState({ named: own }), null);
  assert.equal(O.otherState({ named: path.join(own, '..', path.basename(own)) }), null, 'the same folder');
  assert.equal(O.otherState({ pid: 1, stateOf: () => null }), null, 'not readable: as before');
  assert.equal(O.otherState({}), null);
  assert.deepEqual(O.otherState({ pid: 1, stateOf: () => tmp }), { state: tmp, gone: false });
  assert.deepEqual(O.otherState({ named: path.join(tmp, 'deleted') }), { state: path.join(tmp, 'deleted'), gone: true });
  assert.deepEqual(O.otherState({ named: tmp, pid: 1, stateOf: () => own }), { state: tmp, gone: false }, 'what it says itself wins');
  const looked = [];
  assert.deepEqual(O.otherState({ named: tmp, isGone: (p) => (looked.push(p), true) }), { state: tmp, gone: true }, 'the caller\'s look decides "gone"');
  assert.deepEqual(looked, [tmp]);
  assert.equal(O.otherState({ named: own, isGone: () => true }), null, 'never for its own folder');
});
