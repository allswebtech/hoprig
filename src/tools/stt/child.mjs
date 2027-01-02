// Speech to text of one recording, in its own process (the model's memory ends with it). Started by index.mjs:
//   node child.mjs <tool folder> <16 kHz mono 16-bit audio file> <auto|hi|en>   → { text, lang } on stdout
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createEngine, MODELS, pickLang, RATE, wasmName, wordsText } from './engine.mjs';

const [dir, audio, asked] = process.argv.slice(2);
const read = (name) => fs.readFileSync(path.join(dir, name));
const unpacked = (name) => zlib.gunzipSync(read(name));

const raw = fs.readFileSync(audio);
const pcm = new Float32Array(raw.length >> 1);
for (let i = 0; i < pcm.length; i++) pcm[i] = raw.readInt16LE(i * 2) / 32768;

const engine = await createEngine({ wasm: read(wasmName()), vad: unpacked('silero_vad.onnx.gz') });
// The detector hears the first half minute of speech; a minute of the recording is enough for that.
let lang = asked;
if (asked === 'auto') {
  const heard = engine.detect(pcm.subarray(0, 60 * RATE), unpacked('tinylid.bin.gz'));
  lang = heard && pickLang(heard); // null: no speech
}
let text = '';
if (lang) {
  engine.load(lang, unpacked(MODELS[lang]));
  text = wordsText(engine.transcribe(lang, lang, pcm));
}
process.stdout.write(JSON.stringify({ text, lang: lang || null }));
