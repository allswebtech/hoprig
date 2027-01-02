// Text to speech to a file, Hindi and English: the Kokoro 82M model (Apache-2.0) run by sherpa-onnx (Apache-2.0) in a
// child process (speak.mjs) that ends with the job. Add downloads the model (catalog.json) and this module's install()
// adds the engine with `npm ci --ignore-scripts` from the exact lock in deps/, into the tool's own folder.
//
// The engine is held at 1.13.8: sherpa-onnx 2.x dropped the espeak-ng phonemiser, and without it every Hindi word is
// skipped. espeak-ng is GPL-3.0; it comes inside that downloaded library and the model's archive, never in this repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmArgv } from '../../setup/system.mjs';
import { toolEnv } from '../job.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SPEAK = path.join(here, 'speak.mjs');
export const DEPS = path.join(here, 'deps');

export const MODEL = 'kokoro-int8-multi-lang-v1_0';
// The page offers the same (web/tools/tts.js; a test holds the two equal: src/ never imports web/).
export const VOICES = Object.freeze([
  { id: 'hi-alpha', name: 'Hindi, woman (Alpha)', sid: 31, lang: 'hi' },
  { id: 'hi-beta', name: 'Hindi, woman (Beta)', sid: 32, lang: 'hi' },
  { id: 'hi-omega', name: 'Hindi, man (Omega)', sid: 33, lang: 'hi' },
  { id: 'hi-psi', name: 'Hindi, man (Psi)', sid: 34, lang: 'hi' },
  { id: 'en-heart', name: 'English, woman (Heart)', sid: 3, lang: 'en-us' },
  { id: 'en-bella', name: 'English, woman (Bella)', sid: 2, lang: 'en-us' },
  { id: 'en-michael', name: 'English, man (Michael)', sid: 16, lang: 'en-us' },
  { id: 'en-fenrir', name: 'English, man (Fenrir)', sid: 14, lang: 'en-us' },
]);
export const SPEEDS = Object.freeze([{ value: 0.8, name: 'Slow' }, { value: 1, name: 'Normal' }, { value: 1.2, name: 'Fast' }, { value: 1.4, name: 'Faster' }]);
export const TEXT_MAX = 5000;
const PIECE_MAX = 200;
const OUT = 'speech.wav';
// Parts of the model's archive that neither Hindi nor American English reads.
const UNUSED = ['dict', 'lexicon-zh.txt', 'lexicon-gb-en.txt', 'date-zh.fst', 'number-zh.fst', 'phone-zh.fst'];

const refuse = (words) => Object.assign(new Error(words), { status: 400 });

export async function check({ options, input }) {
  if (input) throw refuse('Text to speech takes typed text, not a file.');
  const text = typeof options.text === 'string' ? options.text.trim() : '';
  if (!/[\p{L}\p{N}]/u.test(text)) throw refuse('Type some text first.');
  if (text.length > TEXT_MAX) throw refuse(`The text is too long: ${TEXT_MAX} characters at most.`);
  const voice = VOICES.find((v) => v.id === options.voice);
  if (!voice) throw refuse('Choose one of the voices.');
  if (voice.lang !== 'hi' && /\p{Script=Devanagari}/u.test(text)) throw refuse('Choose a Hindi voice for Hindi text.');
  const speed = options.speed === undefined ? 1 : options.speed;
  if (!SPEEDS.some((s) => s.value === speed)) throw refuse('Choose one of the speeds.');
  return { text, voice: voice.id, speed };
}

/** The text in pieces of at most `max` characters, cut at a sentence end, else at a comma or space: the model reads a
 * limited length at once, and each piece is a step of the progress shown. */
export function pieces(text, max = PIECE_MAX) {
  const out = [];
  for (const sentence of text.split(/(?<=[.!?।॥…])\s+|\n+/u)) {
    let rest = sentence.trim();
    while (rest.length > max) {
      const head = rest.slice(0, max + 1);
      let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': ')) + 1;
      if (cut < max / 2) cut = head.lastIndexOf(' ');
      if (cut <= 0) cut = /[\uD800-\uDBFF]/.test(rest[max - 1]) ? max - 1 : max;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (/[\p{L}\p{N}]/u.test(rest)) out.push(rest);
  }
  return out;
}

export async function run({ options, toolDir, outDir, exec, progress }) {
  const voice = VOICES.find((v) => v.id === options.voice);
  const job = { model: MODEL, pieces: pieces(options.text), sid: voice.sid, lang: voice.lang, speed: options.speed };
  progress('Loading the voice');
  await exec([process.execPath, SPEAK, toolDir, path.join(outDir, OUT)], {
    input: JSON.stringify(job),
    onLine: (line) => {
      const at = /^piece (\d+) (\d+)$/.exec(line);
      if (at) progress(`${Math.floor((at[1] / at[2]) * 100)}%`);
    },
  });
  return { files: [OUT] };
}

/** The engine, into the tool's folder: npm's own folders point into a throwaway one and no secret is in its environment. */
export async function install({ dir, exec }) {
  for (const name of UNUSED) fs.rmSync(path.join(dir, MODEL, name), { recursive: true, force: true });
  for (const name of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(DEPS, name), path.join(dir, name));
  const scratch = fs.mkdtempSync(path.join(dir, '.npm-'));
  try {
    const env = { ...toolEnv(), HOME: scratch, USERPROFILE: scratch, XDG_CONFIG_HOME: path.join(scratch, 'config'), XDG_CACHE_HOME: path.join(scratch, 'cache'), npm_config_cache: path.join(scratch, 'cache') };
    await exec(npmArgv(['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--omit=dev', '--loglevel=error'], process.platform, env), { cwd: dir, env });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  // Loading it now says at Add, not at the first job, that it does not run on this computer.
  await exec([process.execPath, SPEAK, dir]);
}
