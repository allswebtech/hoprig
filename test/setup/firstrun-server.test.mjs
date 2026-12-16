// The end of a first run on a server (the install line typed over ssh): the one-time link is for the person's own
// computer, at the port of the ssh forward the lines above it name, and the dashboard keeps running after the person
// logs out (lingering goes on where sudo asks no password; else one line names the command).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sealedPath } from '../seal.mjs';
import { fakeBin, recorder, scratch } from './helpers.mjs';

const s = scratch();
test.after(s.cleanup);

const FR = await import('../../src/setup/firstrun.mjs');
const { firstRunLinger } = await import('../../src/setup/linger.mjs');
const { serverWays, localPortFor } = await import('../../src/setup/server.mjs');
const { makeUi } = await import('../../src/setup/ui.mjs');

const uiOf = () => {
  const out = recorder();
  const ui = FR.quietUi(makeUi({ interactive: false, write: out.write, askLine: async (q) => { throw new Error(`unexpected question: ${q}`); } }));
  return { ui, out };
};

test('on a server the one-time link is printed at the forward\'s port, and lingering is seen to', async () => {
  const { ui, out } = uiOf();
  let lingered = 0;
  const h = {
    link: async (base) => ({ url: `${base}/login#link=TOKEN` }),
    forward: (port) => `ssh -N -L ${localPortFor(port)}:127.0.0.1:${port} alex@<the address you use for ssh>`,
    ways: serverWays,
    linger: async () => { lingered++; },
  };
  await FR.openFirstRun(ui, { server: {} }, { platform: 'linux', env: {} }, h);
  const text = out.text;
  assert.ok(text.includes('ssh -N -L 17433:127.0.0.1:7433'), text);
  assert.ok(text.includes('After that forward, open this link on your own computer (it works once, for 15 minutes):\n  http://localhost:17433/login#link=TOKEN'), text);
  assert.doesNotMatch(text, /127\.0\.0\.1:7433\/login/, 'the server\'s own address opens nothing on the person\'s computer');
  assert.equal(lingered, 1);
});

const unix = process.platform !== 'win32';

/** Fake loginctl and sudo: lingering is the word in `state`; sudo -n works only while `ok` exists. */
function lingerSys(name, { linger = 'no', passwordless = true, root = false } = {}) {
  const dir = path.join(s.tmp, name);
  const state = path.join(dir, 'linger');
  const ok = path.join(dir, 'ok');
  const log = path.join(dir, 'sudo.log');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(state, `${linger}\n`);
  if (passwordless) fs.writeFileSync(ok, '');
  const bin = fakeBin(path.join(dir, 'bin'), {
    loginctl: `[ "$1" = show-user ] && echo "Linger=$(cat '${state}')"`,
    sudo: `[ "$1" = -n ] || exit 9\n[ -f '${ok}' ] || { echo 'sudo: a password is required' >&2; exit 1; }\nshift\necho "$*" >> '${log}'\necho yes > '${state}'`,
  });
  const env = { PATH: sealedPath(`${bin}${path.delimiter}${process.env.PATH}`) };
  return { sys: { platform: 'linux', user: 'alex', root, env, has: (c) => ['loginctl', 'sudo'].includes(c) }, log };
}
const ran = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim() : '');

test('sudo that asks no password: lingering goes on, with one tick and no question', { skip: !unix }, async () => {
  const { ui, out } = uiOf();
  const { sys, log } = lingerSys('free');
  assert.equal(await firstRunLinger(ui, sys), 'yes');
  assert.equal(ran(log), 'loginctl enable-linger alex');
  assert.match(out.text, /The dashboard keeps running after you log out/);
});

test('sudo that wants a password: nothing is asked, one line names the command', { skip: !unix }, async () => {
  const { ui, out } = uiOf();
  const { sys, log } = lingerSys('pw', { passwordless: false });
  assert.equal(await firstRunLinger(ui, sys), 'no');
  assert.equal(ran(log), '');
  assert.match(out.text, /The dashboard stops when you log out of this server\. To keep it running, type once: sudo loginctl enable-linger alex/);
});

test('lingering already on, or root: nothing runs and nothing is said', { skip: !unix }, async () => {
  for (const [name, o] of [['on', { linger: 'yes' }], ['root', { root: true }]]) {
    const { ui, out } = uiOf();
    const { sys, log } = lingerSys(name, o);
    assert.equal(await firstRunLinger(ui, sys), null, name);
    assert.equal(ran(log), '', name);
    assert.equal(out.text.trim(), '', name);
  }
});
