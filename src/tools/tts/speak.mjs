// The child of a Text to speech job: speak.mjs <tool folder> [<out.wav>], the job as JSON on stdin
// ({ model, pieces, sid, lang, speed }). It prints "piece <n> <of>" after each piece. Without <out.wav> it only loads the
// engine (Add's check that it runs here).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const [toolDir, out] = process.argv.slice(2);
const require = createRequire(path.join(toolDir, 'package.json'));
let sherpa;
try {
  sherpa = require('sherpa-onnx-node');
} catch {
  process.stderr.write('The speech engine does not load on this computer. Remove this tool and add it again.\n');
  process.exit(1);
}
if (!out) process.exit(0);

const { model, pieces, sid, lang, speed } = JSON.parse(fs.readFileSync(0, 'utf8'));
const dir = path.join(toolDir, model);
const tts = new sherpa.OfflineTts({
  model: {
    kokoro: {
      model: path.join(dir, 'model.int8.onnx'),
      voices: path.join(dir, 'voices.bin'),
      tokens: path.join(dir, 'tokens.txt'),
      dataDir: path.join(dir, 'espeak-ng-data'),
      lexicon: path.join(dir, 'lexicon-us-en.txt'),
      lang,
    },
    // Two threads were faster than four on a four-core computer, and leave it usable.
    numThreads: Math.min(2, os.availableParallelism()),
    provider: 'cpu',
  },
  maxNumSentences: 1,
});

const parts = [];
let rate = tts.sampleRate;
for (const [i, text] of pieces.entries()) {
  const audio = tts.generate({ text, sid, speed });
  parts.push(Float32Array.from(audio.samples));
  rate = audio.sampleRate;
  process.stdout.write(`piece ${i + 1} ${pieces.length}\n`);
}
const samples = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
parts.reduce((at, p) => {
  samples.set(p, at);
  return at + p.length;
}, 0);
if (!samples.length) {
  process.stderr.write('No sound came out of this text.\n');
  process.exit(1);
}
sherpa.writeWave(out, { samples, sampleRate: rate });
