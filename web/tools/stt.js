// Speech to text: speak, or choose a recording, and get the words. All of it happens in this browser (stt-worker.js);
// the computer only serves the model files, and no audio is sent to it.
import { btn, copyText, fill, h, link, prefs, toast } from '../lib.js';
import { store } from '../store.js';
import { VOICE_WORDS } from '../voice.js';
import { DeviceRecognition, deviceCan, engineCan, giveWorker, takeWorker, toolFiles } from './stt-mic.js';

const LANGS = [['auto', 'Hindi or English'], ['hi', 'Hindi'], ['en', 'English']];
export const MAX_FILE_MB = 200;
export const DEMO_WORDS = 'The demo downloads no speech model. On your computer the words appear here.';

/** The sound of an audio or video file as 16 kHz mono samples, decoded by the browser. */
async function decode(file) {
  const context = new AudioContext();
  let sound;
  try {
    sound = await context.decodeAudioData(await file.arrayBuffer());
  } finally {
    context.close().catch(() => {});
  }
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * 16000)), 16000);
  const source = offline.createBufferSource();
  source.buffer = sound;
  source.connect(offline.destination);
  source.start();
  return (await offline.startRendering()).getChannelData(0).slice();
}

export function render({ box, tool }) {
  if (!engineCan()) {
    fill(box, h('p.hint', 'This browser cannot run speech recognition. A current Chrome, Edge, Firefox or Safari can.'));
    return () => {};
  }
  const files = toolFiles(tool.installed?.version || '');
  let mic = null;
  let worker = null;
  let before = ''; // the text that stood in the box when recording began
  const lang = h('select.field', { 'aria-label': 'Language', onchange: (e) => prefs.set('stt.lang', e.target.value) }, LANGS.map(([v, label]) => h('option', { value: v }, label)));
  lang.value = LANGS.some(([v]) => v === prefs.get('stt.lang', 'auto')) ? prefs.get('stt.lang', 'auto') : 'auto';
  const text = h('textarea.field', { rows: 10, 'aria-label': 'Words', placeholder: 'The words appear here' });
  const said = h('p.hint', { role: 'status' });
  const picker = h('input', { type: 'file', accept: 'audio/*,video/*', hidden: true, onchange: () => {
    const file = picker.files[0];
    picker.value = '';
    if (file) transcribe(file);
  } });
  const buttons = h('div.savebar.start');
  const put = (words) => {
    text.value = [before.trim(), words].filter(Boolean).join('\n');
    text.scrollTop = text.scrollHeight;
  };

  function paint() {
    const busy = Boolean(mic || worker);
    lang.disabled = busy;
    text.readOnly = Boolean(mic); // the words are still being written into it
    fill(buttons,
      mic ? btn('primary', { icon: 'stop', label: 'Stop', onclick: () => {
        fill(said, 'Finishing…');
        mic.stop();
      } }) : btn('primary', { icon: 'mic', label: 'Record', disabled: busy, onclick: record }),
      worker ? btn('secondary', { icon: 'stop', label: 'Stop', onclick: () => {
        drop();
        fill(said, 'Stopped.');
      } }) : btn('secondary', { icon: 'upload', label: 'Choose a file', disabled: busy, onclick: () => picker.click() }),
      btn('ghost', { icon: 'copy', label: 'Copy', onclick: async () => {
        if (!text.value) return text.focus();
        toast((await copyText(text.value)) ? 'Copied.' : 'Select the text and copy it.');
      } }));
  }

  function record() {
    if (store.data?.demo) return fill(said, DEMO_WORDS);
    if (window.isSecureContext === false) return fill(said, VOICE_WORDS.insecure);
    if (!deviceCan()) return fill(said, 'This browser cannot listen here. Choose a file instead.');
    before = text.value;
    mic = new DeviceRecognition({ files });
    mic.lang = lang.value;
    mic.onresult = (e) => put(e.results[0][0].transcript);
    mic.onerror = (e) => e.error !== 'aborted' && fill(said, VOICE_WORDS[e.error] || VOICE_WORDS.other);
    mic.onend = () => {
      mic = null;
      if (said.textContent === 'Listening…' || said.textContent === 'Finishing…') fill(said);
      paint();
    };
    fill(said, 'Listening…');
    mic.start();
    paint();
  }

  /** Give up on a file: its worker is terminated. */
  function drop() {
    worker?.terminate();
    worker = null;
    paint();
  }

  async function transcribe(file) {
    if (mic || worker) return;
    if (store.data?.demo) return fill(said, DEMO_WORDS);
    if (file.size > MAX_FILE_MB * 1048576) return fill(said, `That file is larger than ${MAX_FILE_MB} MB.`);
    before = text.value;
    const mine = takeWorker(files);
    worker = mine;
    paint();
    fill(said, `Reading ${file.name}…`);
    mine.onerror = () => {
      fill(said, 'Speech recognition could not start in this browser.');
      drop();
    };
    mine.onmessage = ({ data }) => {
      if (data.type === 'loading') fill(said, 'Loading the speech model…');
      else if (data.type === 'ready') fill(said, 'Working…');
      else if (data.type === 'progress') fill(said, `Working… ${Math.floor(data.done * 100)}%`);
      else if (data.type === 'done') {
        put(data.text);
        fill(said, data.text ? 'Done.' : 'No speech was heard in that file.');
        worker = null;
        giveWorker(mine);
        paint();
      } else if (data.type === 'error') {
        fill(said, data.message);
        drop();
      }
    };
    let pcm;
    try {
      pcm = await decode(file);
    } catch {
      if (worker !== mine) return;
      fill(said, 'This browser cannot read the sound in that file. Try an mp3, m4a, wav or ogg file.');
      return drop();
    }
    if (worker === mine) mine.postMessage({ type: 'file', pcm, lang: lang.value }, [pcm.buffer]);
  }

  const panel = h('div.tl-drop',
    h('div.fieldrow', h('span.field-label', 'Language'), lang),
    text, buttons, said, picker,
    h('p.hint', 'Your audio stays on this device. You can also drop a recording here. ', h('a', { href: link('#/settings/new-sessions?show=voice-typing') }, 'Use it for the microphone button too')));
  panel.addEventListener('dragover', (e) => e.preventDefault());
  panel.addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) transcribe(file);
  });
  // The microphone is never left open on a page that is out of sight.
  const hidden = () => document.visibilityState === 'hidden' && mic?.stop();
  document.addEventListener('visibilitychange', hidden);
  paint();
  fill(box, panel);
  return () => {
    document.removeEventListener('visibilitychange', hidden);
    mic?.abort();
    worker?.terminate();
    worker = null;
  };
}
