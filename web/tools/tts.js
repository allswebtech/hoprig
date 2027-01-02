// Text to speech: type, choose a voice, get an audio file made on this computer (src/tools/tts).
import { btn, fill, h, toast } from '../lib.js';
import { followJob, resultUrl, startJob, stopJob } from './run.js';

const VOICES = [
  ['hi-alpha', 'Hindi, woman (Alpha)'],
  ['hi-beta', 'Hindi, woman (Beta)'],
  ['hi-omega', 'Hindi, man (Omega)'],
  ['hi-psi', 'Hindi, man (Psi)'],
  ['en-heart', 'English, woman (Heart)'],
  ['en-bella', 'English, woman (Bella)'],
  ['en-michael', 'English, man (Michael)'],
  ['en-fenrir', 'English, man (Fenrir)'],
];
const SPEEDS = [[0.8, 'Slow'], [1, 'Normal'], [1.2, 'Fast'], [1.4, 'Faster']];

// The last job of each computer's page: its audio is still there when the screen is opened again.
const last = new Map();

export function render({ box, isAlive }) {
  const place = location.pathname + location.hash;
  let alive = true;
  const here = () => alive && isAlive();
  const text = h('textarea.field', { rows: 8, maxlength: 5000, 'aria-label': 'Text to speak', placeholder: 'Type or paste Hindi or English text' });
  const voice = h('select.field', { 'aria-label': 'Voice' }, VOICES.map(([value, name]) => h('option', { value }, name)));
  const speed = h('select.field', { 'aria-label': 'Speed' }, SPEEDS.map(([value, name]) => h('option', { value: String(value) }, name)));
  speed.value = '1';
  const said = h('p.hint', { role: 'status' });
  const acts = h('span');
  const result = h('div.tl-result');

  const idle = () => fill(acts, btn('primary', { icon: 'volume', label: 'Make audio', onclick: make }));

  async function follow(id) {
    fill(acts, btn('secondary', { icon: 'stop', label: 'Stop', onclick: () => stopJob(id).catch((e) => toast(e, { kind: 'error' })) }));
    fill(result);
    try {
      const job = await followJob(id, {
        isAlive: here,
        onState: (j) => fill(said, j.state === 'waiting' ? 'Waiting for another job to end…' : j.state === 'running' ? `Making the audio… ${j.progress || ''}` : ''),
      });
      if (!job) return;
      if (job.state === 'failed') fill(said, h('span.form-error', job.error || 'It did not work.'));
      else if (job.state === 'done') {
        const name = job.result.files[0].name;
        fill(result,
          h('audio', { controls: true, preload: 'auto', src: resultUrl(id, name), 'aria-label': 'The audio' }),
          h('a.btn.secondary', { href: resultUrl(id, name), download: name }, 'Download'));
      }
    } catch (e) {
      // A job the computer no longer knows (it restarted): nothing to show of it.
      last.delete(place);
      if (here()) fill(said, h('span.form-error', String(e.message || e)));
    }
    if (here()) idle();
  }

  async function make(e) {
    if (!text.value.trim()) return text.focus();
    e.currentTarget.disabled = true;
    try {
      const job = await startJob('tts', { text: text.value, voice: voice.value, speed: Number(speed.value) });
      last.set(place, job.id);
      await follow(job.id);
    } catch (err) {
      fill(said, h('span.form-error', String(err.message || err)));
      idle();
    }
  }

  idle();
  fill(box,
    text,
    h('div.tl-opts', voice, speed),
    h('p.hint', 'Write Hindi in Devanagari; English words in it are fine. The audio is made on this computer, and a long text can take some minutes.'),
    h('div.savebar.start', acts),
    said,
    result);
  if (last.has(place)) follow(last.get(place));
  return () => {
    alive = false;
  };
}
