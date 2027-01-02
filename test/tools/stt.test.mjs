// Speech to text (src/tools/stt, web/tools/stt*.js): its catalog entry, how a live recognition chooses the language,
// transcribeFile's refusals and programs, and the two addresses the browser's worker needs. The model is not here: it
// is a download, and recognition itself was measured by hand (docs/TOOLS.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('stt');
test.after(() => box.cleanup());
const S = await import('../../src/tools/store.mjs');
const E = await import('../../src/tools/stt/engine.mjs');
const { transcribeFile } = await import('../../src/tools/stt/index.mjs');
const { mounts, resolveStatic, sendFile } = await import('../../src/server/static.mjs');
const { securityHeaders } = await import('../../src/server/security.mjs');

const tool = S.readCatalog().find((t) => t.id === 'stt');
const word = (text, extra = {}) => ({ text, start: 0, end: 1, ...extra });

test('the catalog pins one commit, serves every file to the page, and has each model a language needs', () => {
  for (const f of tool.files) {
    assert.match(f.url, /^https:\/\/raw\.githubusercontent\.com\/dkaraush\/tinyasr\/[0-9a-f]{40}\//);
    assert.equal(f.serve, true);
  }
  const names = tool.files.map((f) => f.name);
  for (const need of [...Object.values(E.MODELS), 'tinyasr.wasm', 'tinyasr-relaxed.wasm', 'silero_vad.onnx.gz', 'tinylid.bin.gz']) assert.ok(names.includes(need), need);
  const page = fs.readFileSync(new URL('../../web/tools/stt-mic.js', import.meta.url), 'utf8');
  for (const n of names) assert.ok(page.includes(`'${n}'`), `the page fetches ${n}`);
});

test('words become text, and the events of a live session one growing text', () => {
  assert.equal(E.wordsText([word('Hello,'), word('there.'), word('\n\n', { join: true }), word('Next')]), 'Hello, there.\n\nNext');
  const t = E.createTranscript();
  assert.equal(t.add([{ type: 'partial', open: [word('how')], tail: [word('are')] }]), 'how are');
  assert.equal(t.add([{ type: 'commit', words: [word('How'), word('are')] }, { type: 'partial', open: [], tail: [word('you')] }]), 'How are you');
  assert.equal(t.add([{ type: 'replace', words: [word('How'), word('are'), word('you?')] }]), 'How are you?');
  assert.equal(t.add([{ type: 'eou', p: 0.9 }]), 'How are you?');
});

const second = () => new Float32Array(E.RATE);
function live(lang, answers) {
  const log = { detect: 0, langs: [], got: 0 };
  const run = E.createLive({
    lang,
    async detect() {
      return answers[log.detect++] ?? null;
    },
    async start(chosen) {
      log.langs.push(chosen);
      return { push: (pcm) => { log.got += pcm.length / E.RATE; return []; }, finish: () => [{ type: 'commit', words: [word(chosen)] }] };
    },
  });
  return { run, log };
}
const feed = async (run, seconds) => {
  for (let i = 0; i < seconds; i++) await run.push(second());
};

test('a chosen language starts at once and is never asked about', async () => {
  const chosen = live('en', []);
  await feed(chosen.run, 2);
  await chosen.run.finish();
  assert.deepEqual(chosen.log, { detect: 0, langs: ['en'], got: 2 });
});

test('"auto": at 2 s only a very sure answer starts, and the session hears everything from the start', async () => {
  const sure = live('auto', [{ lang: 'en', p: 0.9 }]);
  await feed(sure.run, 1);
  assert.equal(sure.log.detect, 0, 'too little to tell');
  await feed(sure.run, 1);
  assert.deepEqual(sure.log, { detect: 1, langs: ['en'], got: 2 });
});

test('"auto": an unsure answer for English is Hindi at 5 s, and a sure one at the end redoes it', async () => {
  const unsure = live('auto', [{ lang: 'en', p: 0.5 }, { lang: 'en', p: 0.3 }, { lang: 'en', p: 0.9 }]);
  await feed(unsure.run, 4);
  assert.deepEqual(unsure.log, { detect: 1, langs: [], got: 0 }, 'asked once at 2 s, then not before 5 s');
  await feed(unsure.run, 2);
  assert.deepEqual(unsure.log, { detect: 2, langs: ['hi'], got: 6 });
  const t = E.createTranscript();
  t.add([{ type: 'commit', words: [word('wrong')] }]);
  assert.equal(t.add(await unsure.run.finish()), 'en', 'the words of the first session are gone');
  assert.deepEqual(unsure.log, { detect: 3, langs: ['hi', 'en'], got: 12 });
});

test('"auto": a short recording is still recognised, and nothing recorded starts nothing', async () => {
  const short = live('auto', [{ lang: 'en', p: 0.45 }]);
  await feed(short.run, 1);
  await short.run.finish();
  assert.deepEqual(short.log, { detect: 1, langs: ['en'], got: 1 });
  assert.equal(E.pickLang({ lang: 'en', p: 0.2 }), 'hi');
  assert.deepEqual(await live('auto', []).run.finish(), []);
});

test('transcribeFile refuses what it cannot do', async () => {
  await assert.rejects(transcribeFile('x.ogg', 'fr'), { status: 400 });
  fs.rmSync(S.toolDir('stt'), { recursive: true, force: true });
  await assert.rejects(transcribeFile('x.ogg'), /Add Speech to text/);
  fs.mkdirSync(S.toolDir('stt'), { recursive: true });
  fs.writeFileSync(`${S.toolDir('stt')}/installed.json`, '{"version":"1","bytes":1}');
  await assert.rejects(transcribeFile('x.ogg', 'auto', { has: () => false }), /Install ffmpeg/);
});

test('transcribeFile: ffmpeg reads only a local media file, the model runs in a child, one recording at a time', async () => {
  fs.mkdirSync(S.toolDir('stt'), { recursive: true });
  fs.writeFileSync(`${S.toolDir('stt')}/installed.json`, '{"version":"1","bytes":1}');
  const calls = [];
  const exec = async (argv) => {
    calls.push(argv);
    return { stdout: JSON.stringify({ text: 'namaste', lang: 'hi' }) };
  };
  const [a, b] = await Promise.all([transcribeFile('-odd name.ogg', 'hi', { exec, has: () => true }), transcribeFile('two.ogg', 'auto', { exec, has: () => true })]);
  assert.deepEqual([a, b], [{ text: 'namaste', lang: 'hi' }, { text: 'namaste', lang: 'hi' }]);
  assert.deepEqual(calls.map((c) => c[0] === 'ffmpeg'), [true, false, true, false], 'the second waits for the first');
  const [ffmpeg, child] = calls;
  assert.equal(ffmpeg[ffmpeg.indexOf('-protocol_whitelist') + 1], 'file');
  assert.doesNotMatch(ffmpeg[ffmpeg.indexOf('-format_whitelist') + 1], /hls|concat|dash/);
  assert.ok(ffmpeg[ffmpeg.indexOf('-i') + 1].endsWith('-odd name.ogg') && !ffmpeg[ffmpeg.indexOf('-i') + 1].startsWith('-'));
  assert.equal(child[0], process.execPath);
  assert.equal(child.at(-1), 'hi');
  assert.equal(fs.existsSync(ffmpeg.at(-1)), false, 'the decoded audio is deleted');
});

test('the worker gets the engine and its own policy that allows WebAssembly; the page\'s policy stays closed to it', async () => {
  const table = mounts();
  assert.ok(resolveStatic('/src/tools/stt/engine.mjs', table));
  assert.equal(resolveStatic('/src/tools/stt/index.mjs', table), null);
  const headersOf = async (url) => {
    let head;
    await sendFile({ headers: {} }, { writeHead: (s, h) => { head = h; }, end() {} }, resolveStatic(url, table));
    return head;
  };
  assert.match((await headersOf('/tools/stt-worker.js'))['Content-Security-Policy'], /script-src 'self' 'wasm-unsafe-eval';/);
  assert.equal((await headersOf('/tools/stt-mic.js'))['Content-Security-Policy'], undefined);
  assert.doesNotMatch(securityHeaders('pc')['Content-Security-Policy'], /wasm|unsafe-eval/);
});
