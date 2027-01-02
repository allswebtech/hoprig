// Tools, Text to speech (src/tools/tts): what it takes, how a text is cut, the job's child against a stand-in engine, and
// what Add runs. The real model is not here: Hindi was proven by hand on the real engine.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('tools-tts');
const T = await import('../../src/tools/tts/index.mjs');
const J = await import('../../src/tools/job.mjs');
const S = await import('../../src/tools/store.mjs');
test.after(() => box.cleanup());

/** A tool folder whose sherpa-onnx-node answers one sample per character and writes what it was asked beside the wave. */
function standIn(name, source) {
  const dir = path.join(box.root, name);
  fs.mkdirSync(path.join(dir, 'node_modules', 'sherpa-onnx-node'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'sherpa-onnx-node', 'index.js'), source);
  return dir;
}
const ENGINE = `
const fs = require('fs');
const asked = [];
exports.OfflineTts = class { constructor(c) { this.sampleRate = 24000; asked.push(c.model.kokoro.lang); } generate(o) { asked.push(o); return { samples: new Float32Array(o.text.length), sampleRate: 24000 }; } };
exports.writeWave = (file, w) => fs.writeFileSync(file, JSON.stringify({ asked, samples: w.samples.length, rate: w.sampleRate }));
`;
const ask = (options, input = null) => T.check({ options, input });

test('the text, the voice and the speed are closed lists and bounded', async () => {
  assert.deepEqual(await ask({ text: '  नमस्ते  ', voice: 'hi-alpha' }), { text: 'नमस्ते', voice: 'hi-alpha', speed: 1 });
  assert.equal((await ask({ text: 'Hello', voice: 'en-heart', speed: 1.2 })).speed, 1.2);
  for (const bad of [{ voice: 'hi-alpha' }, { text: ' ... ', voice: 'hi-alpha' }, { text: 'x'.repeat(T.TEXT_MAX + 1), voice: 'hi-alpha' },
    { text: 'Hi', voice: 'nobody' }, { text: 'Hi', voice: 'en-heart', speed: 9 }, { text: 'Hi', voice: 'en-heart', speed: '1' }, { text: 'नमस्ते', voice: 'en-heart' }]) {
    await assert.rejects(ask(bad), { status: 400 }, JSON.stringify(bad).slice(0, 60));
  }
  await assert.rejects(ask({ text: 'Hi', voice: 'en-heart' }, '/some/file'), { status: 400 });
});

test('the page offers exactly the voices and speeds the server takes, and its length limit', () => {
  const page = fs.readFileSync(new URL('../../web/tools/tts.js', import.meta.url), 'utf8');
  for (const v of T.VOICES) assert.ok(page.includes(`['${v.id}', '${v.name}']`), v.id);
  assert.equal(page.match(/\['(hi|en)-[a-z]+', /g).length, T.VOICES.length);
  assert.ok(page.includes(`const SPEEDS = [${T.SPEEDS.map((s) => `[${s.value}, '${s.name}']`).join(', ')}];`));
  assert.ok(page.includes(`maxlength: ${T.TEXT_MAX}`));
});

test('a long text is cut at sentence ends, then commas and spaces, and no word is lost', () => {
  assert.deepEqual(T.pieces('एक। दो! Three? Four.\n\nFive ...'), ['एक।', 'दो!', 'Three?', 'Four.', 'Five ...']);
  const long = `${'alpha, beta gamma '.repeat(40)}`.trim();
  const cut = T.pieces(long, 50);
  assert.ok(cut.every((p) => p.length <= 50), 'each within the limit');
  assert.equal(cut.join(' '), long);
  assert.deepEqual(T.pieces('x'.repeat(25), 10), ['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)]);
  const pairs = T.pieces(`a${'😀'.repeat(8)}`, 10);
  assert.ok(pairs.every((p) => p.isWellFormed()), 'no pair is cut in two');
});

test('a job runs the engine in a child, says how far it is and gives one audio file', async () => {
  const toolDir = standIn('engine', ENGINE);
  const outDir = path.join(box.root, 'out');
  fs.mkdirSync(outDir);
  const seen = [];
  const out = await T.run({ options: await ask({ text: 'पहला। दूसरा।', voice: 'hi-omega', speed: 0.8 }), toolDir, outDir, exec: J.exec, progress: (p) => seen.push(p) });
  assert.deepEqual(out, { files: ['speech.wav'] });
  assert.deepEqual(seen, ['Loading the voice', '50%', '100%']);
  const made = JSON.parse(fs.readFileSync(path.join(outDir, 'speech.wav'), 'utf8'));
  assert.deepEqual(made.asked, ['hi', { text: 'पहला।', sid: 33, speed: 0.8 }, { text: 'दूसरा।', sid: 33, speed: 0.8 }]);
  assert.equal(made.samples, 'पहला।दूसरा।'.length);
});

test('an engine that does not load says so', async () => {
  const toolDir = standIn('broken', 'throw new Error("no such library");');
  await assert.rejects(J.exec([process.execPath, fileURLToPath(new URL('../../src/tools/tts/speak.mjs', import.meta.url)), toolDir]), /does not load on this computer/);
});

test('Add drops the unused parts, installs the engine from the lock without scripts or secrets, then loads it', async () => {
  const dir = path.join(box.root, 'add');
  fs.mkdirSync(path.join(dir, T.MODEL, 'dict'), { recursive: true });
  fs.writeFileSync(path.join(dir, T.MODEL, 'lexicon-zh.txt'), 'x');
  fs.writeFileSync(path.join(dir, T.MODEL, 'lexicon-us-en.txt'), 'x');
  process.env.ANTHROPIC_API_KEY = 'made-up';
  const ran = [];
  try {
    await T.install({ dir, exec: async (argv, o) => ran.push({ argv, o }) });
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
  assert.deepEqual(fs.readdirSync(path.join(dir, T.MODEL)), ['lexicon-us-en.txt']);
  assert.deepEqual(fs.readdirSync(dir).sort(), [T.MODEL, 'package-lock.json', 'package.json'].sort());
  assert.equal(ran.length, 2);
  assert.ok(ran[0].argv.includes('ci') && ran[0].argv.includes('--ignore-scripts'));
  assert.equal(ran[0].o.cwd, dir);
  assert.equal(ran[0].o.env.ANTHROPIC_API_KEY, undefined);
  assert.ok(ran[0].o.env.HOME.startsWith(dir), 'npm writes nothing into the home');
  assert.deepEqual(ran[1].argv.slice(2), [dir]);
});

test('the lock: the engine at 1.13.8 (2.x speaks no Hindi), every package from the registry with its integrity', () => {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(T.DEPS, f), 'utf8'));
  assert.deepEqual(read('package.json').dependencies, { 'sherpa-onnx-node': '1.13.8' });
  const entries = Object.entries(read('package-lock.json').packages).filter(([k]) => k);
  assert.ok(entries.length > 1);
  for (const [k, e] of entries) {
    assert.match(e.resolved, /^https:\/\/registry\.npmjs\.org\//, k);
    assert.match(e.integrity, /^sha512-/, k);
    assert.equal(e.license, 'Apache-2.0', k);
    assert.equal(e.version, '1.13.8', k);
  }
});

test('the catalog: a download for every computer with an engine, and a plain no for Windows on ARM', () => {
  const tool = S.readCatalog().find((t) => t.id === 'tts');
  for (const [platform, arch] of [['linux', 'x64'], ['linux', 'arm64'], ['darwin', 'x64'], ['darwin', 'arm64'], ['win32', 'x64']]) {
    assert.equal(S.filesFor(tool, { platform, arch }).length, 1, `${platform} ${arch}`);
  }
  assert.equal(S.canRun(tool, { platform: 'win32', arch: 'arm64', memory: 8e9 }).ok, false);
});
