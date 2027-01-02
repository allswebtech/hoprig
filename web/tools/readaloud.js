// Read aloud: the browser's own speech (web/voice.js), with its voice language and its settings. Nothing is
// downloaded and nothing is sent to this computer.
import { btn, fill, h, link } from '../lib.js';
import { speech } from '../voice.js';

export function render({ box }) {
  const text = h('textarea.field', { rows: 8, 'aria-label': 'Text to read aloud', placeholder: 'Type or paste text' });
  const said = h('p.hint', { role: 'status' });
  const button = h('span');
  const paint = () => fill(button, speech.speaking()
    ? btn('secondary', { icon: 'stop', label: 'Stop', onclick: () => speech.stop() })
    : btn('primary', { icon: 'volume', label: 'Read aloud', onclick: () => {
      fill(said);
      if (!text.value.trim()) text.focus();
      else if (!speech.speak(text.value)) fill(said, 'This browser has no voice to read it with, or reading aloud is switched off. ', h('a', { href: link('#/settings/new-sessions?show=voice-typing') }, 'Voice settings'));
    } }));
  const off = speech.on(paint);
  paint();
  fill(box, text, h('div.savebar.start', button), said);
  return () => {
    off();
    speech.stop();
  };
}
