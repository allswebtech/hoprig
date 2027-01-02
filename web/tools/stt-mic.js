// Recognition on this device: the same shape as the browser's SpeechRecognition (start, stop, abort, onresult, onerror,
// onend), so the microphone button (web/voice.js) drives either one. The engine is the added tool "Speech to text" and
// runs in a worker (stt-worker.js), kept a minute after its last use so that the next sentence starts at once.
import { api, url } from '../lib.js';

export const KEEP_WARM_MS = 60_000;
const FILES = ['tinyasr.wasm', 'tinyasr-relaxed.wasm', 'silero_vad.onnx.gz', 'tinylid.bin.gz', 'hi-mr-ur.tzf.gz', 'en-ru-uk.tzf.gz'];

/** Whether this browser can recognise a recording itself. */
export const engineCan = () => typeof WebAssembly === 'object' && typeof Worker === 'function' && typeof DecompressionStream === 'function';
/** Whether it can also listen: a browser has neither of these two over plain http. */
export const deviceCan = () => engineCan() && typeof AudioWorkletNode === 'function' && Boolean(navigator.mediaDevices?.getUserMedia);

/** The language for the engine from the voice typing setting: "hi-IN" → "hi", anything else but English → "auto". */
export const deviceLang = (code) => {
  const base = String(code || '').toLowerCase().split('-')[0];
  return base === 'hi' || base === 'en' ? base : 'auto';
};

/** The tool's files as addresses. `here`: of the computer this page comes from, not of the one on the screen. */
export function toolFiles(version, { here = false } = {}) {
  return Object.fromEntries(FILES.map((n) => [n, new URL(url(`${here ? '~' : ''}/api/tools/stt/files/${n}?v=${encodeURIComponent(version)}`), location.href).href]));
}

/** The installed version of the tool on the computer this page comes from, or null. */
export async function hereVersion() {
  const { tools } = await api('~/api/tools');
  return tools.find((t) => t.id === 'stt')?.installed?.version || null;
}

let warm = null; // { worker, timer }
export function takeWorker(files) {
  let worker = warm?.worker;
  if (warm) clearTimeout(warm.timer);
  warm = null;
  worker ||= new Worker(new URL('./stt-worker.js', import.meta.url), { type: 'module' });
  worker.postMessage({ type: 'files', files });
  return worker;
}
/** A worker that finished its work; one that did not is terminated by its user instead. */
export function giveWorker(worker) {
  worker.onmessage = null;
  worker.onerror = null;
  if (warm) return worker.terminate();
  warm = { worker, timer: setTimeout(() => {
    warm = null;
    worker.terminate();
  }, KEEP_WARM_MS) };
}

// The recognition's error codes, as VOICE_WORDS has them.
const micError = (e) => (e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'not-allowed' : e?.name === 'NotFoundError' || e?.name === 'NotReadableError' ? 'audio-capture' : 'other');

export class DeviceRecognition {
  lang = '';
  onresult = null;
  onerror = null;
  onend = null;
  /** `files`: the addresses of the tool's files; without them, this computer's added tool is looked up. */
  constructor({ files = null } = {}) {
    this.files = files;
    this.worker = null;
    this.mic = null;
    this.over = false;
    this.stopping = false;
  }

  start() {
    this.run().catch((e) => this.fail(micError(e)));
  }

  async run() {
    // The microphone first: the browser asks for it only close to the press.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const context = new AudioContext();
    this.mic = { stream, context };
    if (this.over || this.stopping) return this.end();
    let { files } = this;
    if (!files) {
      const version = await hereVersion();
      if (!version) return this.fail('device-missing');
      files = toolFiles(version, { here: true });
    }
    await context.audioWorklet.addModule(new URL('./stt-worklet.js', import.meta.url));
    if (this.over || this.stopping) return this.end();
    this.worker = takeWorker(files);
    this.worker.onmessage = ({ data }) => this.heard(data);
    this.worker.onerror = () => this.fail('other');
    this.worker.postMessage({ type: 'live', lang: deviceLang(this.lang) });
    const node = new AudioWorkletNode(context, 'stt-pcm');
    node.port.onmessage = ({ data }) => this.worker?.postMessage({ type: 'audio', pcm: data }, [data.buffer]);
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
  }

  heard(m) {
    if (m.type === 'text') this.result(m.text);
    else if (m.type === 'done') {
      if (m.text) this.result(m.text);
      else this.onerror?.({ error: 'no-speech' });
      giveWorker(this.worker);
      this.worker = null;
      this.end();
    } else if (m.type === 'error') this.fail('other');
  }

  result(text) {
    this.onresult?.({ results: [[{ transcript: text }]] });
  }

  closeMic() {
    if (!this.mic) return;
    for (const t of this.mic.stream.getTracks()) t.stop();
    this.mic.context.close().catch(() => {});
    this.mic = null;
  }

  /** Stop listening; the words still being worked out come before onend. */
  stop() {
    if (this.over || this.stopping) return;
    this.stopping = true;
    this.closeMic();
    if (this.worker) this.worker.postMessage({ type: 'stop' });
    else this.end();
  }

  /** Let it go: nothing more is heard. The worker, with its model, is kept for the next use once it has finished. */
  abort() {
    if (this.over) return;
    const { worker } = this;
    if (worker) {
      this.worker = null;
      worker.onmessage = ({ data }) => {
        if (data.type === 'done') giveWorker(worker);
        else if (data.type === 'error') worker.terminate();
      };
      if (!this.stopping) worker.postMessage({ type: 'stop' });
    }
    this.onerror?.({ error: 'aborted' });
    this.end();
  }

  fail(error) {
    if (this.over) return;
    this.onerror?.({ error });
    this.end();
  }

  end() {
    this.closeMic(); // also one that was granted after the end
    if (this.over) return;
    this.over = true;
    this.worker?.terminate();
    this.worker = null;
    this.onend?.();
  }
}
