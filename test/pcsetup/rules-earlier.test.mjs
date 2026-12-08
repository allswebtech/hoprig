// The working rules: an unedited copy of a text an earlier Hoprig shipped is brought up to the current one, so
// computers set up at different versions have one text; an edited copy is never touched; doctor is quiet when the
// file is current and warns only while it is an earlier text.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-earlier-'));
Object.assign(process.env, { HOME: path.join(tmp, 'home'), USERPROFILE: path.join(tmp, 'home'), HOPRIG_CONFIG_DIR: path.join(tmp, 'cfg'), HOPRIG_STATE_DIR: path.join(tmp, 'state'), CLAUDE_CONFIG_DIR: path.join(tmp, 'claude') });
fs.mkdirSync(process.env.HOME, { recursive: true });
const R = await import('../../src/pcsetup/rules.mjs');
const { rulesCheck } = await import('../../src/pcsetup/status.mjs');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const FIX = new URL('./fixtures/working-rules/', import.meta.url);
const earlier = fs.readdirSync(FIX).sort().map((f) => fs.readFileSync(new URL(f, FIX), 'utf8'));
const current = fs.readFileSync(R.TEMPLATE, 'utf8');
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
let n = 0;
const place = (text) => {
  const base = path.join(tmp, `c${n++}`);
  const file = path.join(base, 'rules', R.RULES_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (text !== null) fs.writeFileSync(file, text);
  return { base, file };
};

test('every earlier shipped text is known, and the current one is not among them', () => {
  assert.equal(earlier.length, 5);
  assert.deepEqual(earlier.map(sha), [...R.EARLIER]);
  assert.ok(!R.EARLIER.includes(sha(current)), 'the current text is not an earlier one');
});

test('an unedited earlier text is brought up to the current one, and doctor warns until then', () => {
  for (const text of earlier) {
    const { base, file } = place(text);
    const st = R.rulesState({ base });
    assert.equal(st.edited, false, 'an earlier shipped text is not an edit');
    assert.equal(st.older, true);
    assert.equal(rulesCheck(st).status, 'warn');
    assert.equal(rulesCheck(st).action, 'rules');
    const r = R.addRules({ base });
    assert.match(r.said.join(' '), /up to date/);
    assert.equal(fs.readFileSync(file, 'utf8'), current);
    const after = R.rulesState({ base });
    assert.equal(after.older, false);
    assert.equal(rulesCheck(after).status, 'ok');
    assert.doesNotMatch(rulesCheck(after).detail, /edited/);
  }
});

test('an edited copy is kept as it is, and doctor stays ok', () => {
  for (const text of [`${earlier[0]}\n- my own line\n`, earlier[3].replace('# Working rules', '# My rules'), 'my own']) {
    const { base, file } = place(text);
    const st = R.rulesState({ base });
    assert.equal(st.edited, true);
    assert.equal(st.older, false);
    assert.equal(rulesCheck(st).status, 'ok');
    R.addRules({ base });
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  }
});

test('a current copy is left alone and doctor is quiet', () => {
  const { base, file } = place(current);
  const before = fs.statSync(file).mtimeMs;
  assert.match(R.addRules({ base }).said.join(' '), /already there/);
  assert.equal(fs.statSync(file).mtimeMs, before);
  assert.equal(rulesCheck(R.rulesState({ base })).status, 'ok');
});

test('remove takes an unedited earlier text away, and keeps an edited one', () => {
  const a = place(earlier[1]);
  R.removeRules({ base: a.base });
  assert.equal(fs.existsSync(a.file), false);
  const b = place(`${earlier[1]}x`);
  R.removeRules({ base: b.base });
  assert.equal(fs.readFileSync(b.file, 'utf8'), `${earlier[1]}x`);
});

test('an unedited earlier copy in the old place is not moved as if edited: the current text is written', () => {
  const { base, file } = place(null);
  const old = path.join(base, 'hoprig', 'working-rules.md');
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, earlier[0]);
  R.addRules({ base });
  assert.equal(fs.readFileSync(file, 'utf8'), current);
  assert.equal(fs.existsSync(old), false);
});

test('at a terminal, an unedited earlier text is offered as an update, and yes brings it up to the current text', async () => {
  const { runPcSetup } = await import('../../src/pcsetup/setup.mjs');
  const { makeUi } = await import('../../src/setup/ui.mjs');
  const { sysFacts } = await import('../../src/pcsetup/detect.mjs');
  const file = path.join(process.env.CLAUDE_CONFIG_DIR, 'rules', R.RULES_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sys = await sysFacts({ platform: 'linux', pm: 'apt', root: false, user: 'dev', arch: 'x64', tmp: '/tmp', home: process.env.HOME, has: () => true, exists: () => false,
    run: async (argv) => ({ ok: true, code: 0, stdout: `${argv[0]} 9.9.9`, stderr: '' }) });
  for (const answer of ['n', 'y']) {
    fs.writeFileSync(file, earlier[2]);
    const asked = [];
    const ui = makeUi({ interactive: true, write: () => {}, askLine: async (q) => { asked.push(q); return /working rules/.test(q) ? answer : 'n'; } });
    await runPcSetup({ ui, kits: [], sys, runner: async () => ({ ok: true, code: 0, output: '' }) });
    const q = asked.filter((x) => /working rules/.test(x));
    assert.equal(q.length, 1, asked.join(' | '));
    assert.match(q[0], /earlier Hoprig text you have not edited\. Bring them up to the current text\?/);
    assert.doesNotMatch(q[0], /good set/);
    assert.equal(fs.readFileSync(file, 'utf8'), answer === 'y' ? current : earlier[2]);
  }
});
