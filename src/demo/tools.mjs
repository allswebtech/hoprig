// The demo's Add on the Tools page: it marks the tool as added and downloads nothing.
import fs from 'node:fs';
import path from 'node:path';
import { filesFor, toolDir } from '../tools/store.mjs';

export async function demoAddTool(tool, { onProgress = () => {} }) {
  const bytes = filesFor(tool).reduce((n, f) => n + f.size, 0);
  const done = { version: tool.version, bytes };
  onProgress(bytes, bytes);
  fs.mkdirSync(toolDir(tool.id), { recursive: true });
  fs.writeFileSync(path.join(toolDir(tool.id), 'installed.json'), `${JSON.stringify(done)}\n`);
  return done;
}

// "Download and convert media" in the demo: no address is asked and no program started; the result is a small text file.
const demoMedia = {
  check: ({ options }) => options,
  run: async ({ outDir }) => {
    fs.writeFileSync(path.join(outDir, 'demo.txt'), 'A demo result: nothing was downloaded or converted.\n');
    return { files: ['demo.txt'] };
  },
};

// "Text to speech" in the demo: the text is checked as always, then a second of silence stands in for the voice.
const demoSpeech = async () => {
  const { check } = await import('../tools/tts/index.mjs');
  return {
    check,
    run: async ({ outDir }) => {
      const samples = 8000;
      const wav = Buffer.alloc(44 + samples * 2);
      wav.write('RIFF', 0);
      wav.writeUInt32LE(36 + samples * 2, 4);
      wav.write('WAVEfmt ', 8);
      [16, 0x00010001, samples, samples * 2, 0x00100002].forEach((n, i) => wav.writeUInt32LE(n, 16 + i * 4));
      wav.write('data', 36);
      wav.writeUInt32LE(samples * 2, 40);
      fs.writeFileSync(path.join(outDir, 'speech.wav'), wav);
      return { files: ['speech.wav'] };
    },
  };
};

export const demoLoadTool = async (tool) => {
  if (tool.id === 'media') return demoMedia;
  if (tool.id === 'tts') return demoSpeech();
  return import(new URL(`../tools/${tool.module}`, import.meta.url).href);
};
