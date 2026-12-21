// HG6, L11: set up on a computer that runs SixPanel, Hoprig says once that this computer is a hosting server, so the
// code is written on another computer and the panel linked there; on any other computer it says nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hostingline-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const { HOSTING_SERVER_LINE, hostingServerLine } = await import('../../src/setup/firstrun.mjs');
const setupSource = fs.readFileSync(new URL('../../src/setup/setup.mjs', import.meta.url), 'utf8');

const uiOf = () => {
  const lines = [];
  return { lines, line: (status, text) => lines.push([status, text]) };
};
const whichOf = (has) => (cmd) => (has && cmd === 'sixpanel' ? path.join(tmp, 'bin', 'sixpanel') : null);

test('where SixPanel runs: the line once, as information; the next set-up says nothing', async () => {
  const state = path.join(tmp, 'state-a');
  const ui = uiOf();
  assert.equal(await hostingServerLine(ui, { which: whichOf(true), stateDir: state, env: {}, platform: 'linux' }), true);
  assert.deepEqual(ui.lines, [['info', HOSTING_SERVER_LINE]]);
  assert.equal(HOSTING_SERVER_LINE, 'This computer is a hosting server: code on another computer and link this panel.');
  const again = uiOf();
  assert.equal(await hostingServerLine(again, { which: whichOf(true), stateDir: state, env: {}, platform: 'linux' }), false);
  assert.deepEqual(again.lines, []);
});

test('a computer without SixPanel: nothing said, nothing written', async () => {
  const state = path.join(tmp, 'state-b');
  const ui = uiOf();
  assert.equal(await hostingServerLine(ui, { which: whichOf(false), stateDir: state, env: {}, platform: 'linux' }), false);
  assert.deepEqual(ui.lines, []);
  assert.equal(fs.existsSync(state), false);
});

test('the set-up asks it after its own steps, on a computer that codes (not on a main computer only)', () => {
  assert.match(setupSource, /if \(doBase && !hub\) await hostingServerLine\(ui, \{ env: sys\.env, platform: sys\.platform \}\);/);
});
