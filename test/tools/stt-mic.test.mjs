// The microphone on this device (web/tools/stt-mic.js) and the setting that picks it (web/voice.js), without a browser:
// the microphone, the audio graph and the worker are stand-ins.
import assert from 'node:assert/strict';
import test from 'node:test';

const { FakeElement } = await import('../chat/fakedom.mjs');
const stored = new Map();
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };
globalThis.location = { hash: '', href: 'http://localhost/', pathname: '/', protocol: 'http:', hostname: 'localhost', host: 'localhost', origin: 'http://localhost', search: '' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

let tracksStopped = 0;
const workers = [];
class FakeWorker {
  constructor() {
    this.sent = [];
    this.terminated = false;
    workers.push(this);
  }
  postMessage(m) {
    this.sent.push(m.type);
  }
  terminate() {
    this.terminated = true;
  }
  say(data) {
    this.onmessage?.({ data });
  }
}
globalThis.Worker = FakeWorker;
globalThis.DecompressionStream = class {};
globalThis.AudioContext = class {
  audioWorklet = { addModule: async () => {} };
  createMediaStreamSource() {
    return { connect() {} };
  }
  async resume() {}
  async close() {}
};
globalThis.AudioWorkletNode = class {
  port = {};
};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'en-US', mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => tracksStopped++ }] }) } } });

const M = await import('../../web/tools/stt-mic.js');
const until = async (fn) => {
  for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(fn(), 'it did not happen');
};
function recognition() {
  const r = new M.DeviceRecognition({ files: {} });
  const log = { text: [], errors: [], ended: 0 };
  r.onresult = (e) => log.text.push(e.results[0][0].transcript);
  r.onerror = (e) => log.errors.push(e.error);
  r.onend = () => log.ended++;
  return { r, log };
}

test('the voice language becomes the engine\'s: Hindi, English, else both', () => {
  assert.deepEqual(['hi-IN', 'en-US', '', 'fr-FR'].map(M.deviceLang), ['hi', 'en', 'auto', 'auto']);
});

test('words come as they are heard, Stop closes the microphone and waits for the last ones, the worker is kept', async () => {
  const { r, log } = recognition();
  r.start();
  await until(() => workers[0]?.sent.includes('live'));
  const w = workers[0];
  w.say({ type: 'text', text: 'namaste' });
  const stopped = tracksStopped;
  r.stop();
  assert.equal(tracksStopped, stopped + 1);
  assert.equal(log.ended, 0);
  w.say({ type: 'done', text: 'Namaste.' });
  assert.deepEqual(log, { text: ['namaste', 'Namaste.'], errors: [], ended: 1 });
  assert.equal(w.terminated, false);

  const again = recognition();
  again.r.start();
  await until(() => w.sent.filter((t) => t === 'live').length === 2);
  assert.equal(workers.length, 1, 'the next use takes the same worker');
  again.r.abort();
  assert.deepEqual(again.log.errors, ['aborted']);
  assert.equal(w.sent.at(-1), 'stop');
  w.say({ type: 'done', text: 'late' });
  assert.deepEqual(again.log.text, [], 'nothing after an abort');
  assert.equal(w.terminated, false);
});

test('a refused microphone is said with the browser\'s own code', async () => {
  const was = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); };
  const { r, log } = recognition();
  r.start();
  await until(() => log.ended);
  navigator.mediaDevices.getUserMedia = was;
  assert.deepEqual(log.errors, ['not-allowed']);
});

test('"On this device" gives a microphone to a browser with no recognition of its own', async () => {
  const { micButton, voiceEngine } = await import('../../web/voice.js');
  const input = new FakeElement('textarea');
  input.value = '';
  assert.equal(voiceEngine(), 'browser');
  const m = micButton(input);
  assert.equal(m.state(), 'unsupported');
  const { prefs } = await import('../../web/lib.js');
  prefs.set('voice.engine', 'device');
  assert.equal(voiceEngine(), 'device');
  assert.equal(micButton(input).state(), 'idle');
  // Over plain http the browser hides the microphone: the button names the address, not the browser.
  const media = navigator.mediaDevices;
  navigator.mediaDevices = undefined;
  window.isSecureContext = false;
  assert.equal(micButton(input).state(), 'insecure');
  window.isSecureContext = true;
  navigator.mediaDevices = media;
});
