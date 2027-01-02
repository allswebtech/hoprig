// Speech to text on this computer, for recordings that are here already (a voice note that came in). The Tools page
// and the microphone button do their own recognition in the browser (web/tools/stt*.js) and never come here.
// Call transcribeFile from the dashboard's process: it starts programs (ffmpeg, then child.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec as runProgram } from '../job.mjs';
import { installed, onPath, toolDir } from '../store.mjs';
import { MODELS, RATE } from './engine.mjs';

export const MAX_SECONDS = 3600;
const CHILD = fileURLToPath(new URL('./child.mjs', import.meta.url));
// Only audio and video files: a playlist format would let a file that came in name other files or addresses for ffmpeg
// to read.
const FORMATS = 'aac,aiff,amr,caf,flac,matroska,webm,mov,mp3,mpeg,ogg,wav';

let turn = Promise.resolve(); // one recording at a time: a model is some 150 MB of memory

async function transcribe(file, lang, { signal, exec }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-stt-'));
  try {
    const pcm = path.join(dir, 'audio.s16');
    await exec(['ffmpeg', '-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-format_whitelist', FORMATS, '-i', path.resolve(file),
      '-t', String(MAX_SECONDS), '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', pcm], { signal });
    const { stdout } = await exec([process.execPath, CHILD, toolDir('stt'), pcm, lang], { signal });
    return JSON.parse(stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The words of the audio or video file at `file` (its first hour). `lang`: "auto" (Hindi or English), "hi" or "en".
 * → { text, lang }; text is "" and lang null when no speech was heard. Throws (status 409) while the tool is not added
 * or ffmpeg is missing.
 */
export async function transcribeFile(file, lang = 'auto', { signal, exec = runProgram, has = onPath } = {}) {
  const refuse = (status, message) => Object.assign(new Error(message), { status });
  if (lang !== 'auto' && !Object.hasOwn(MODELS, lang)) throw refuse(400, 'Speech to text hears Hindi and English.');
  if (!installed('stt')) throw refuse(409, 'Add Speech to text on the Tools page first.');
  if (!has('ffmpeg')) throw refuse(409, 'Install ffmpeg on this computer first.');
  const mine = turn.then(() => transcribe(file, lang, { signal, exec }));
  turn = mine.catch(() => {});
  return mine;
}
