// The microphone's sound as 16 kHz mono pieces of 40 ms, for the recognizer (stt-mic.js). The resampling is that of
// web/index.html of https://github.com/dkaraush/tinyasr (Apache-2.0, see NOTICE).
/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class SttPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.at = 0; // where the next output sample lies in this block
    this.prev = 0; // the last input sample of the block before
    this.tail = 0; // the same after the smoothing
    this.out = [];
  }

  process(inputs) {
    const c = inputs[0][0];
    if (!c) return true;
    const { ratio } = this;
    const n = c.length;
    const x = new Float32Array(n);
    // Going down by two or more: each sample is first averaged with its neighbours, against aliasing.
    for (let j = 0; j < n; j++) x[j] = ratio >= 2 ? ((j > 0 ? c[j - 1] : this.prev) + c[j] + (j + 1 < n ? c[j + 1] : c[j])) / 3 : c[j];
    let t = this.at;
    while (t < n - 1) {
      const k = Math.floor(t);
      const a = k < 0 ? this.tail : x[k];
      this.out.push(a + (x[k + 1] - a) * (t - k));
      t += ratio;
    }
    this.at = t - n;
    this.prev = c[n - 1];
    this.tail = x[n - 1];
    if (this.out.length >= 640) {
      const piece = Float32Array.from(this.out);
      this.out = [];
      this.port.postMessage(piece, [piece.buffer]);
    }
    return true;
  }
}
registerProcessor('stt-pcm', SttPcm);
