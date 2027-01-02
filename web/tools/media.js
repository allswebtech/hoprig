// Download media and convert it (src/tools/media). The job goes on when this screen is left; coming back shows it.
import { btn, bytes, fill, h } from '../lib.js';
import { followJob, resultUrl, startJob, stopJob, uploadInput } from './run.js';

let last = null; // the newest job of this page, until the page is reloaded

const select = (label, options) => h('select.field', { 'aria-label': label }, options.map(([value, text]) => h('option', { value }, text)));
const labelled = (text, el) => h('label.fieldrow', h('span.field-label', text), el);

export function render({ box, tool, isAlive }) {
  let mode = 'download';
  let busy = false;
  let shown = true;
  const alive = () => shown && isAlive();

  const address = h('input.field', { type: 'url', 'aria-label': 'Address', placeholder: 'https://…', autocapitalize: 'off', spellcheck: 'false' });
  const what = select('Get', [['video-1080', 'Video, up to 1080p'], ['video-720', 'Video, up to 720p'], ['video-480', 'Video, up to 480p'], ['audio-mp3', 'Audio only, MP3'], ['audio-m4a', 'Audio only, M4A']]);
  const file = h('input.field', { type: 'file', accept: 'video/*,audio/*,.mkv,.gif', 'aria-label': 'File' });
  const to = select('Convert to', [['mp4', 'MP4 video'], ['mp3', 'MP3 audio'], ['m4a', 'M4A audio'], ['wav', 'WAV audio']]);
  const quality = select('Quality', [['balanced', 'Balanced'], ['small', 'Smallest file'], ['best', 'Best quality']]);

  const form = h('div');
  const said = h('div.tl-said', { role: 'status' });
  const act = h('div.savebar.start');
  const tabs = h('div.segmented', { role: 'tablist', 'aria-label': 'What to do' });

  function paintForm() {
    fill(tabs, [['download', 'Download'], ['convert', 'Convert a file']].map(([id, text]) =>
      h('button.seg', { type: 'button', role: 'tab', 'aria-selected': String(mode === id), onclick: () => { mode = id; paintForm(); } }, text)));
    fill(form, mode === 'download'
      ? [labelled('Address of the page with the video or audio', address), labelled('Get', what), h('p.hint', 'Download only what you have the right to.')]
      : [labelled('File (up to 500 MB)', file), labelled('Convert to', to), labelled('Quality', quality)]);
    paintAct();
  }

  function paintAct() {
    fill(act, busy
      ? btn('secondary', { icon: 'stop', label: 'Stop', disabled: !last, onclick: () => stopJob(last).catch(say) })
      : btn('primary', { icon: mode === 'download' ? 'download' : 'refresh', label: mode === 'download' ? 'Download' : 'Convert', onclick: start }));
  }

  const say = (e) => fill(said, h('p.form-error', String(e.message || e)));

  function paintJob(j) {
    if (j.state === 'waiting') return fill(said, h('p.hint', 'Waiting for another job to finish…'));
    if (j.state === 'running') return fill(said, h('p.hint', j.progress || 'Starting…'));
    if (j.state === 'failed') return say(j.error);
    if (j.state === 'stopped') return fill(said, h('p.hint', 'Stopped.'));
    fill(said,
      h('div.rows', j.result.files.map((f) => h('div.row.static.tl-row',
        h('span.row-main', h('span.row-title', f.name), h('span.row-sub', bytes(f.size))),
        h('span.tl-acts', h('a.btn.small.primary', { href: resultUrl(j.id, f.name), download: f.name }, 'Save'))))),
      h('p.hint', 'Kept on this computer for 24 hours.'));
  }

  async function follow() {
    busy = true;
    paintAct();
    try {
      await followJob(last, { onState: paintJob, isAlive: alive });
    } catch (e) {
      if (alive()) say(e);
      last = null;
    }
    busy = false;
    paintAct();
  }

  async function start() {
    const download = mode === 'download';
    if (download && !address.value.trim()) return address.focus();
    const chosen = file.files?.[0];
    if (!download && !chosen) return file.focus();
    last = null;
    busy = true;
    paintAct();
    try {
      let upload;
      let options;
      if (download) {
        const [kind, value] = what.value.split('-');
        options = { mode, url: address.value.trim(), kind, ...(kind === 'video' ? { height: value } : { to: value }) };
      } else {
        options = { mode, to: to.value, quality: quality.value };
        fill(said, h('p.hint', 'Sending the file…'));
        upload = await uploadInput(tool.id, chosen, (part) => fill(said, h('p.hint', `Sending the file… ${Math.floor(part * 100)}%`)));
        if (!alive()) return;
      }
      last = (await startJob(tool.id, options, upload)).id;
    } catch (e) {
      busy = false;
      paintAct();
      return say(e);
    }
    return follow();
  }

  address.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !busy) start(); });
  paintForm();
  fill(box, tabs, form, act, said);
  if (last) follow();
  return () => { shown = false; };
}
