// The chat on a phone (CHATDESK2-3): the closed rules a finger and an eye need, as the page's style files say them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const css = (f) => fs.readFileSync(new URL(`../../web/chat/${f}`, import.meta.url), 'utf8');
const block = (src, head) => {
  const i = src.indexOf(head);
  assert.ok(i >= 0, head);
  let depth = 0;
  for (let j = src.indexOf('{', i); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(i, j + 1);
  }
  return '';
};

test('CHATDESK2-3: on a phone the controls stand 8 px apart, the Output buttons are a finger high, no text under the small size', () => {
  const chat = css('chat.css');
  const phone = block(chat, '/* ---------- phones ---------- */\n@media (max-width: 599px)');
  assert.match(phone, /\.chat-dock > \.chat-col \{ gap: 8px; \}/, 'the to-do row, the tasks line and the box: 8 px apart');
  assert.doesNotMatch(phone, /\.chat-dock > \.chat-col \{ gap: 4px; \}/);
  assert.match(phone, /\.chat-bar \{ gap: 8px; \}/, 'the title bar\'s buttons: 8 px apart');
  assert.match(phone, /\.chat-box-row \{ gap: 8px; padding: 0 6px 4px; \}/, 'the plus, the pill, the microphone and Send: 8 px apart');
  // As specific as page-session.css's .chat-composer textarea.msg (36 px), which a bare textarea.chat-input loses to.
  assert.match(phone, /\.chat-composer textarea\.chat-input \{ min-height: 44px; \}/, 'the message field: a finger high');
  assert.match(chat, /\.chat-set-list \{ gap: 6px; \}/, 'This session: its rows as far apart as in every other sheet');
  const side = css('sidebar.css');
  assert.match(side, /\.chat-side-over-head \{[^}]*padding: 0 0 8px;/, 'Home and Close: 8 px above New');
  for (const c of ['.chat-side-meta', '.chat-side-folder', '.chat-side-gneeds']) {
    const r = side.match(new RegExp(`\\${c} \\{([^}]*)\\}`));
    assert.ok(r && !/11px/.test(r[1]) && /font-size: var\(--fs-xs\)/.test(r[1]), `${c}: the page's small size`);
  }
  assert.match(css('chat-cards.css'), /\.cd-gap \{[^}]*font-size: var\(--fs-xs\)/, 'the diff\'s "Line 3"');
  assert.match(css('chat-cards.css'), /@media \(pointer: coarse\) \{ \.chat-pathbtn \{ padding-block: 15px; margin-block: -15px; \} \}/, 'a file named in a step: a finger high, the line as before');
  const coarse = block(css('tasks.css'), '/* A finger: every control here 44 px high');
  assert.match(coarse, /\.chat-tv \.chat-task-links \.btn\.small \{ min-height: 44px; \}/, 'Output and Show in the chat');
});
