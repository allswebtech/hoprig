// Recognition in the browser, off the page's thread: tinyasr's WebAssembly and the models of the added tool, fetched
// from this dashboard and kept only as long as this worker lives. The audio stays here.
//   in:  { type: 'files', files: { name: address } } · { type: 'live', lang } · { type: 'audio', pcm } · { type: 'stop' }
//        · { type: 'file', pcm, lang }
//   out: { type: 'loading' } · { type: 'ready' } · { type: 'text', text } · { type: 'progress', done }
//        · { type: 'done', text, lang } · { type: 'error', message }
import { createEngine, createLive, createTranscript, MODELS, pickLang, RATE, wasmName, wordsText } from '../../src/tools/stt/engine.mjs';

let files = {};
let engine = null;
let live = null;
let turn = Promise.resolve();

/** The bytes of one of the tool's files; a .gz one unpacked. */
async function get(name) {
  // Only this dashboard's own files: the addresses came in a message.
  const at = new URL(files[name], self.location.href);
  if (at.origin !== self.location.origin) throw new Error('not a file of this dashboard');
  const r = await fetch(at);
  if (!r.ok) throw new Error('The speech files could not be loaded. Remove Speech to text on the Tools page and add it again.');
  const body = name.endsWith('.gz') ? new Response(r.body.pipeThrough(new DecompressionStream('gzip'))) : r;
  return new Uint8Array(await body.arrayBuffer());
}

async function ready() {
  engine ||= await createEngine({ wasm: await get(wasmName()), vad: await get('silero_vad.onnx.gz') });
  return engine;
}

async function load(lang) {
  await ready();
  if (engine.has(lang)) return;
  postMessage({ type: 'loading' });
  engine.load(lang, await get(MODELS[lang]));
  postMessage({ type: 'ready' });
}

async function detect(pcm) {
  await ready();
  return engine.detect(pcm, engine.canDetect() ? null : await get('tinylid.bin.gz'));
}

async function handle(m) {
  if (m.type === 'files') files = m.files;
  else if (m.type === 'live') {
    const transcript = createTranscript();
    let chosen = null;
    let said = '';
    const run = createLive({
      lang: m.lang,
      detect,
      async start(lang) {
        await load(lang);
        chosen = lang;
        return engine.session(lang, lang);
      },
    });
    // The chosen language's model comes at once, so the first words do not wait for it.
    if (m.lang !== 'auto') await load(m.lang);
    live = {
      async push(pcm) {
        const text = transcript.add(await run.push(pcm));
        if (text === said) return;
        said = text;
        postMessage({ type: 'text', text });
      },
      async stop() {
        const text = transcript.add(await run.finish());
        postMessage({ type: 'done', text, lang: chosen });
      },
    };
  } else if (m.type === 'audio') await live?.push(m.pcm);
  else if (m.type === 'stop') {
    const was = live;
    live = null;
    // Always answered, also when the start failed: whoever waits keeps or ends the worker by this.
    if (was) await was.stop();
    else postMessage({ type: 'done', text: '', lang: null });
  } else if (m.type === 'file') {
    let lang = m.lang;
    if (lang === 'auto') {
      const heard = await detect(m.pcm.subarray(0, 60 * RATE));
      if (!heard) return postMessage({ type: 'done', text: '', lang: null }); // no speech
      lang = pickLang(heard);
    }
    await load(lang);
    const words = engine.transcribe(lang, lang, m.pcm, { onProgress: (done) => postMessage({ type: 'progress', done }) });
    postMessage({ type: 'done', text: wordsText(words), lang });
  }
}

self.onmessage = ({ data }) => {
  turn = turn.then(() => handle(data)).catch((e) => postMessage({ type: 'error', message: String(e?.message || e) }));
};
