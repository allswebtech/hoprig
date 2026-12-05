// C4 of "say how to work, in the chat": the chat page draws the door's events (web/chat/timeline.js) without a
// browser: one quiet line with Undo, a card that asks first (Change it / Do not change), the words after it, and a
// notice that carries a link of the page itself.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

async function timeline() {
  globalThis.window = globalThis.window || { addEventListener() {} };
  globalThis.requestAnimationFrame ||= () => 0;
  const { createTimeline } = await import('../../web/chat/timeline.js');
  const scroll = document.createElement('div');
  Object.assign(scroll, { scrollHeight: 0, scrollTop: 0, clientHeight: 0 });
  const tl = createTimeline({ scroll, A: '/api/chats/c-1', cwd: () => '/p', canRewind: () => false, who: () => 'Claude' });
  document.body.append(tl.el);
  return tl;
}
async function pressed(button, answer = { ok: true }) {
  const before = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (u, init = {}) => (sent.push([String(u), init.body]), { ok: true, status: 200, json: async () => answer });
  try {
    button.listeners.click({ preventDefault() {} });
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    globalThis.fetch = before;
  }
  return sent;
}
const buttonOf = (el, words) => el.querySelectorAll('button').find((b) => texts(b).join('') === words);

test('C4: a change is one quiet line with Undo; Undo puts it back and the line says so', async () => {
  const tl = await timeline();
  try {
    tl.apply({ reset: true, events: [{ kind: 'user', text: 'run on Gate', i: 0 }, { kind: 'setup-line', id: 's_0123456789', text: 'Changed for this chat: provider Gate.', undo: true, i: 1 }], next: 2 });
    const line = byClass(tl.el, 'chat-setup-line')[0];
    assert.ok(line.classList.contains('chat-note'), 'the note style of the page, no new one');
    assert.match(texts(line).join(''), /^Changed for this chat: provider Gate\./);
    const undo = buttonOf(line, 'Undo');
    assert.ok(undo, 'its one button');
    const sent = await pressed(undo, { ok: true, text: 'Put back.' });
    assert.deepEqual(sent, [['/api/chats/c-1'.replace('/api/chats/', '/api/chat-setup/') + '/undo', JSON.stringify({ line: 's_0123456789' })]]);
    tl.apply({ events: [{ kind: 'setup-line', id: 's_0123456789', done: true, text: 'Put back.', undo: false, i: 2 }], next: 3 });
    assert.equal(buttonOf(line, 'Undo'), undefined, 'the button goes');
    assert.match(texts(line).join(''), /Put back\./);
  } finally {
    tl.el.remove();
  }
});

test('C4: a line whose change waits or cannot be put back has no button', async () => {
  const tl = await timeline();
  try {
    tl.apply({ reset: true, events: [{ kind: 'setup-line', id: 's_0123456789', text: 'Changed for this chat: Lead model on. It starts with the next reply.', undo: false, i: 0 }], next: 1 });
    const line = byClass(tl.el, 'chat-setup-line')[0];
    assert.equal(line.querySelectorAll('button').length, 0);
  } finally {
    tl.el.remove();
  }
});

test('C4: a change that asks first is a card with Change it and Do not change; the answer replaces its buttons', async () => {
  const tl = await timeline();
  try {
    tl.apply({ reset: true, events: [{ kind: 'setup-ask', id: 'a_0123456789', head: 'Change the set-up?', lines: ['Changed for this chat: provider Kimi.'], why: ['Kimi is billed by use: every request there is paid per token.'], i: 0 }], next: 1 });
    const card = byClass(tl.el, 'chat-ask-setup')[0];
    assert.ok(card.classList.contains('chat-ask'), 'the part card style, no new one');
    const all = texts(card).join('|');
    assert.match(all, /Change the set-up\?/);
    assert.match(all, /provider Kimi/);
    assert.match(all, /Kimi is billed by use: every request there is paid per token\./);
    const yes = buttonOf(card, 'Change it');
    assert.ok(buttonOf(card, 'Do not change'));
    const sent = await pressed(yes, { ok: true, changed: true });
    assert.deepEqual(sent, [['/api/chat-setup/a_0123456789/answer', JSON.stringify({ allow: true })]]);
    tl.apply({ events: [{ kind: 'setup-ask-closed', id: 'a_0123456789', outcome: 'yes', text: 'Changed.', i: 1 }], next: 2 });
    assert.equal(card.querySelectorAll('button').length, 0);
    assert.match(texts(card.querySelector('.chat-ask-status')).join(''), /^Changed\.$/);
  } finally {
    tl.el.remove();
  }
});

test('C4: a card replaced by a newer change says so; one not drawn is said as a note', async () => {
  const tl = await timeline();
  try {
    tl.apply({ reset: true, events: [{ kind: 'setup-ask', id: 'a_0123456789', head: 'Change the set-up?', lines: ['x'], why: ['y'], i: 0 }, { kind: 'setup-ask-closed', id: 'a_0123456789', outcome: 'replaced', text: 'Replaced by a newer change.', i: 1 }, { kind: 'setup-ask-closed', id: 'a_9999999999', outcome: 'no', text: 'Not changed.', i: 2 }], next: 3 });
    const card = byClass(tl.el, 'chat-ask-setup')[0];
    assert.match(texts(card.querySelector('.chat-ask-status')).join(''), /Replaced by a newer change\./);
    assert.match(texts(tl.el).join('|'), /Not changed\./);
  } finally {
    tl.el.remove();
  }
});

test('a conversation that starts over (a new numbering) draws its set-up lines and the answers of its cards again', async () => {
  const tl = await timeline();
  try {
    const line = { kind: 'setup-line', id: 's_0123456789', text: 'Changed for this chat: provider Gate.', undo: true };
    const first = [{ kind: 'user', text: 'run on Gate', i: 0 }, { ...line, i: 1 },
      { kind: 'setup-ask', id: 'a_0123456789', head: 'Change the set-up?', lines: ['x'], why: ['y'], i: 2 },
      { kind: 'part-ask', part: 'p_0123456789', label: 'Shop', partKind: 'code', i: 3 }];
    tl.apply({ reset: true, events: first, next: 4 });
    // The dashboard restarted, or the transcript was read again: the page gets the whole window anew.
    tl.apply({ reset: true, events: first.slice(0, 2), next: 2 });
    const lines = byClass(tl.el, 'chat-setup-line');
    assert.equal(lines.length, 1, 'the set-up line is drawn again');
    assert.match(texts(lines[0]).join(''), /^Changed for this chat: provider Gate\./);
    // A window that starts after the cards: their answers are said as notes, not written into cards no longer drawn.
    tl.apply({ reset: true, events: [{ kind: 'setup-ask-closed', id: 'a_0123456789', outcome: 'no', text: 'Not changed.', i: 4 }, { kind: 'part-ask-closed', part: 'p_0123456789', outcome: 'no', i: 5 }], next: 6 });
    const said = texts(tl.el).join('|');
    assert.match(said, /Not changed\./);
    assert.match(said, /You said no: the lead does this part itself\./);
  } finally {
    tl.el.remove();
  }
});

test('C4: a notice may carry a link of the page itself, drawn as a small button; any other address is left out', async () => {
  const tl = await timeline();
  try {
    tl.apply({ reset: true, events: [{ kind: 'notice', level: 'info', text: 'A skill was used.', link: { text: 'Open Skills', href: '#/skills' }, i: 0 }, { kind: 'notice', level: 'info', text: 'Elsewhere.', link: { text: 'Go', href: 'https://example.test/' }, i: 1 }], next: 2 });
    const notes = byClass(tl.el, 'chat-note');
    const own = notes.find((n) => texts(n).join('').startsWith('A skill was used.'));
    const a = own.querySelectorAll('a').find((x) => texts(x).join('') === 'Open Skills');
    assert.ok(a, 'the link is there');
    assert.equal(a.attrs.href ?? a.href, '#/skills');
    const other = notes.find((n) => texts(n).join('').startsWith('Elsewhere.'));
    assert.equal(other.querySelectorAll('a').length, 0, 'an address outside the page is never drawn');
  } finally {
    tl.el.remove();
  }
});

test('C4 (the line of lane skilluse): its skill-fits notice draws Review as the small button, also on another computer', async () => {
  const { machine } = await import('../../web/lib.js');
  const tl = await timeline();
  try {
    const ev = { kind: 'notice', level: 'info', topic: 'skill-fits', text: 'A skill fits this project.', link: { text: 'Review', href: '#/skills/suggested/shop' } };
    tl.apply({ reset: true, events: [{ ...ev, i: 0 }], next: 1 });
    const note = byClass(tl.el, 'chat-note').find((n) => texts(n).join('').startsWith('A skill fits'));
    const a = note.querySelectorAll('a').find((x) => texts(x).join('') === 'Review');
    assert.ok(a && a.className.split(' ').includes('chat-note-btn'), 'the small button of the other notices');
    assert.equal(a.attrs.href, '#/skills/suggested/shop');
  } finally {
    tl.el.remove();
  }
  machine.set('alpha');
  const far = await timeline();
  try {
    far.apply({ reset: true, events: [{ kind: 'notice', level: 'info', topic: 'skill-fits', text: 'A skill fits.', link: { text: 'Review', href: '#/skills/suggested/shop' }, i: 0 }], next: 1 });
    const a = byClass(far.el, 'chat-note-btn')[0];
    assert.equal(a.attrs.href, '#/m/alpha/skills/suggested/shop', 'the page of the computer whose chat this is');
  } finally {
    far.el.remove();
    machine.set(null);
  }
});
