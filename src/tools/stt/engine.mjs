// tinyasr (speech to text, WebAssembly) called from JavaScript: the one glue used by the browser's worker
// (web/tools/stt-worker.js, which gets this file under its own address, server/static.mjs FILE_MOUNTS) and by this
// computer's child process (child.mjs). No DOM and no Node here.
// The calls follow include/tinyasr.h, include/tinylid.h and the worker in web/index.html of
// https://github.com/dkaraush/tinyasr (Apache-2.0, see NOTICE); changed for Hoprig: one module, one thread.
// Audio is always mono, 16 kHz, Float32 in [-1, 1].

export const RATE = 16000;
const CHUNK = 5 * RATE;

/** The languages offered, each with the speech model that hears it (a catalog file name). */
export const MODELS = Object.freeze({ hi: 'hi-mr-ur.tzf.gz', en: 'en-ru-uk.tzf.gz' });
const CANDIDATES = Object.keys(MODELS).join(',');

// A module of 35 bytes that uses one relaxed SIMD instruction: whether this engine can take the faster build.
const RELAXED_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]);
export const wasmName = () => (WebAssembly.validate(RELAXED_PROBE) ? 'tinyasr-relaxed.wasm' : 'tinyasr.wasm');

/** `wasm`: the bytes of wasmName(); `vad`: the unpacked silero_vad.onnx. → the engine. */
export async function createEngine({ wasm, vad }) {
  const { instance } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } });
  const x = instance.exports;
  // A new view each time: the memory grows, and an old view is then detached.
  const mem = () => new Uint8Array(x.memory.buffer);
  const models = new Map(); // key → tinyasr_models pointer
  let lid = 0;

  const str = (p) => {
    if (!p) return '';
    const m = mem();
    let e = p;
    while (m[e]) e++;
    return new TextDecoder().decode(m.slice(p, e));
  };
  /** Copy `bytes` into the module for one call. */
  function withBytes(bytes, f) {
    const p = x.tinyasr_alloc(bytes.length);
    mem().set(bytes, p);
    try {
      return f(p, bytes.length);
    } finally {
      x.tinyasr_dealloc(p, bytes.length);
    }
  }
  const withText = (s, f) => withBytes(new TextEncoder().encode(`${s}\0`), f);
  const withPcm = (a, f) => withBytes(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), (p) => f(p, a.length));
  /** `make(errPtr, errLen)` → a pointer, or 0 with the reason written to errPtr. */
  function created(make) {
    const err = x.tinyasr_alloc(512);
    mem()[err] = 0;
    const p = make(err, 512);
    const why = str(err);
    x.tinyasr_dealloc(err, 512);
    if (!p) throw new Error(why || 'The speech model could not be started.');
    return p;
  }

  return {
    has: (key) => models.has(key),
    /** `bytes`: an unpacked .tzf speech model, kept under `key`. */
    load(key, bytes) {
      if (models.has(key)) return;
      models.set(key, withBytes(bytes, (a, n) => withBytes(vad, (v, vn) => created((err, len) => x.tinyasr_load(a, n, v, vn, err, len)))));
    },
    /** Whether detect() has its model already. */
    canDetect: () => lid !== 0,
    /** Hindi or English: { lang, p }, or null with no speech. `model`: the unpacked tinylid.bin, needed once. */
    detect(pcm, model) {
      if (!lid) {
        lid = withBytes(model, (p, n) => x.tinylid_load(p, n));
        if (!lid) throw new Error('The language detector could not be loaded.');
        withBytes(vad, (p, n) => x.tinylid_set_vad(lid, p, n));
      }
      const out = x.tinyasr_alloc(32);
      const prob = x.tinyasr_alloc(4);
      try {
        const got = withText(CANDIDATES, (c) => withPcm(pcm, (a, n) => x.tinylid_detect(lid, a, n, c, out, 32, prob)));
        return got === 1 ? { lang: str(out), p: new Float32Array(x.memory.buffer, prob, 1)[0] } : null;
      } finally {
        x.tinyasr_dealloc(out, 32);
        x.tinyasr_dealloc(prob, 4);
      }
    },
    /** A whole recording with model `key`: → its words [{ text, start, end, join? }]. `onProgress(0..1)`. */
    transcribe(key, lang, pcm, { beam = 0, onProgress = () => {} } = {}) {
      const f = withText(lang, (l) => created((err, len) => x.tinyasr_file_new(models.get(key), l, beam, err, len)));
      const words = [];
      const total = pcm.length / RATE;
      const drain = () => {
        for (let r; (r = x.tinyasr_file_next(f));) {
          words.push(...JSON.parse(str(r)));
          onProgress(total > 0 ? Math.min(1, x.tinyasr_file_position(f) / total) : 1);
        }
      };
      try {
        for (let off = 0; off < pcm.length; off += CHUNK) {
          withPcm(pcm.subarray(off, off + CHUNK), (p, n) => x.tinyasr_file_push(f, p, n));
          drain();
        }
        x.tinyasr_file_finish(f);
        drain();
        return words;
      } finally {
        x.tinyasr_file_free(f);
      }
    },
    /**
     * Live speech with model `key`. → { push(pcm), finish() }, each giving tinyasr's events (commit, partial, replace,
     * eou). finish() ends the session.
     */
    session(key, lang) {
      // beam 1 (greedy) and low_cpu 1 (fewer passes over the same audio): one thread has to keep up with the speaker.
      let s = withText(lang, (l) => created((err, len) => x.tinyasr_session_new(models.get(key), l, x.tinyasr_clock(), 1, 1, err, len)));
      return {
        push: (pcm) => (s ? JSON.parse(str(withPcm(pcm, (p, n) => x.tinyasr_session_push(s, p, n)))) : []),
        finish() {
          if (!s) return [];
          const events = JSON.parse(str(x.tinyasr_session_finish(s)));
          x.tinyasr_session_free(s);
          s = 0;
          return events;
        },
      };
    },
  };
}

/** Words of tinyasr as one text: a space before each unless it joins the one before (also paragraph breaks). */
export const wordsText = (words) => words.reduce((out, w) => out + (out && !w.join && !out.endsWith('\n') ? ' ' : '') + w.text, '').trim();

/** tinyasr's live events as one growing text. add(events) → the text so far: final words, then the ones still open. */
export function createTranscript() {
  let words = [];
  let open = [];
  return {
    add(events) {
      for (const e of events) {
        if (e.type === 'commit') {
          words.push(...e.words);
          open = [];
        } else if (e.type === 'replace') {
          words = [...e.words];
          open = [];
        } else if (e.type === 'partial') open = [...(e.open || []), ...(e.tail || [])];
      }
      return wordsText([...words, ...open]);
    },
  };
}

// With "auto", the language is chosen from the first seconds: at 2 s when the detector is very sure, else at 5 s when it
// is fairly sure, else Hindi (its model hears mixed speech and passable English, the English one no Hindi at all). At the
// end the whole recording is heard once more, and a sure answer for the other language redoes it.
const SURE_AT = 2 * RATE;
const DECIDE_AT = 5 * RATE;
const REDO_MAX = 300 * RATE; // longer than this is not redone, and its audio not kept
const VERY_SURE = 0.75;
const SURE = 0.6;

/** The language to use for `heard` ({ lang, p } | null): below `least` it is no better than a guess, so Hindi. */
export const pickLang = (heard, least = 0.4) => (heard && heard.p >= least ? heard.lang : 'hi');

/**
 * A live recognition that takes audio before it knows the language or has the model. `detect(pcm)` → { lang, p } |
 * null; `start(lang)` → an engine session (its model loaded first). → { push(pcm), finish() }, each → events.
 * Calls must not overlap.
 */
export function createLive({ lang, detect, start }) {
  let session = null;
  let chosen = null;
  let held = []; // the audio so far: before the start, and with "auto" for the second look
  let size = 0;
  let asked = false;
  const joined = () => {
    const all = new Float32Array(size);
    let at = 0;
    for (const a of held) {
      all.set(a, at);
      at += a.length;
    }
    return all;
  };
  const keep = (pcm) => {
    size += pcm.length;
    if (size <= REDO_MAX) held.push(pcm.slice());
    else held = [];
  };
  async function open(next) {
    chosen = next;
    session = await start(next);
    const all = size <= REDO_MAX ? joined() : new Float32Array(0);
    if (lang !== 'auto') held = [];
    return all.length ? session.push(all) : [];
  }
  async function push(pcm) {
    if (lang !== 'auto') {
      if (session) return session.push(pcm);
      keep(pcm);
      return open(lang);
    }
    keep(pcm);
    if (session) return session.push(pcm);
    if (size < SURE_AT || (asked && size < DECIDE_AT)) return [];
    asked = true;
    const heard = await detect(joined());
    if (size >= DECIDE_AT) return open(pickLang(heard, SURE));
    return heard && heard.p >= VERY_SURE ? open(heard.lang) : [];
  }
  async function finish() {
    if (!size) return [];
    let events = [];
    if (lang === 'auto' && size <= REDO_MAX) {
      const heard = await detect(joined());
      const other = session && heard && heard.p >= SURE && heard.lang !== chosen;
      if (other) {
        session.finish();
        events = [{ type: 'replace', words: [] }, ...await open(heard.lang)];
      } else if (!session) events = await open(pickLang(heard));
    }
    return session ? [...events, ...session.finish()] : events;
  }
  return { push, finish };
}
