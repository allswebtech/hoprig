// CHATPLUS-2: search over the conversations. A field at the top of the session list (web/chat/sidebar.js) keeps the
// sessions whose name holds what is typed, with no request; Enter or a pause asks GET /api/chats/search
// (src/chat/search.mjs) for the conversations whose words hold it: read on demand from the open chats, bounded.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { texts } from './fakedom.mjs';

const S = await import('../../src/chat/search.mjs');
const chat = (id, title, at, events, cwd = '/w/shop') => ({ id, cwd, statusAt: at, currentTitle: () => title, events });

test('CHATPLUS-2 search: every word must be in one message; the newest such message of a chat, with its line marked', () => {
  assert.equal(S.searchWords(' a '), null, 'one letter is no search');
  assert.deepEqual(S.searchWords('Cart  Total'), ['cart', 'total']);
  const chats = [
    chat('a', 'Shop page', 100, [
      { kind: 'user', text: 'make the cart total round', messageId: 'm1', at: 10 },
      { kind: 'text', text: 'Done: the cart total is rounded now.', at: 11 },
      { kind: 'user', text: 'thanks\n\n<hoprig-note>You put cart.js back. total</hoprig-note>', messageId: 'm2', at: 12 },
    ]),
    chat('b', 'Other', 200, [{ kind: 'user', text: 'nothing here about carts', messageId: 'm3', at: 20 }], '/w/blog'),
    chat('c', 'Agent', 300, [{ kind: 'text', text: 'cart total', agent: 'tool1', at: 30 }]),
  ];
  const r = S.searchChats(chats, S.searchWords('cart total'));
  assert.equal(r.cut, false);
  assert.equal(r.searched, 3);
  assert.deepEqual(r.hits, [{ chat: 'a', title: 'Shop page', project: 'shop', at: 11, who: 'tool', messageId: 'm1', line: { before: 'Done: the ', match: 'cart', after: ' total is rounded now.' } }],
    'Hoprig\'s note is not searched, a helper\'s own steps are not, a chat without every word is not');
});

test('CHATPLUS-2 search: a letter that is longer in lower case before the word does not move its mark', () => {
  // 'İ' is two letters in lower case ('i' and a dot): the place found in the lower-case line is not its place in the line.
  const chats = [chat('a', 'Trip', 1, [{ kind: 'text', text: 'İzmir and İstanbul: the cart total', at: 1 }])];
  assert.deepEqual(S.searchChats(chats, S.searchWords('cart')).hits[0].line, { before: 'İzmir and İstanbul: the ', match: 'cart', after: ' total' });
  assert.deepEqual(S.searchChats(chats, S.searchWords('İstanbul')).hits[0].line, { before: 'İzmir and ', match: 'İstanbul', after: ': the cart total' });
});

test('CHATPLUS-2 bound: at most HITS_MAX chats, newest first, and the answer says it was cut', () => {
  const many = Array.from({ length: S.HITS_MAX + 5 }, (_, i) => chat(`c${i}`, `Chat ${i}`, i, [{ kind: 'user', text: 'the word here', messageId: `m${i}`, at: i }]));
  const r = S.searchChats(many, S.searchWords('word'));
  assert.equal(r.hits.length, S.HITS_MAX);
  assert.equal(r.cut, true);
  assert.equal(r.hits[0].chat, `c${S.HITS_MAX + 4}`, 'newest first');
});

test('CHATPLUS-2 route: GET /api/chats/search answers from the open chats and refuses a search of one letter', async () => {
  const src = fs.readFileSync(new URL('../../src/chat/feature.mjs', import.meta.url), 'utf8');
  assert.match(src, /\['GET', \/\^\\\/api\\\/chats\\\/search\$\/, async \(req, m, q\) => \{\n      load\(\);\n      const words = searchWords\(q\.get\('q'\)\);\n      if \(!words\) throw bad\('give 2 to 200 letters to search for'\);\n      return searchChats\(chats\.values\(\), words\);/);
  const acts = JSON.parse(fs.readFileSync(new URL('../../src/assistant/acts.json', import.meta.url), 'utf8'));
  assert.ok(acts.rows.some((r) => r.source === 'GET /api/chats/search' && r.facts.reads === true), 'a row of the acts file: a read');
});

test('CHATPLUS-2 list: names filter as you type with no request; Enter asks for the words and draws each hit with its line', async () => {
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.location = { hash: '', search: '', pathname: '/' };
  const asked = [];
  globalThis.fetch = async (u) => {
    asked.push(String(u));
    return { ok: true, status: 200, json: async () => ({ hits: [{ chat: '11111111-1111-4111-8111-111111111111', title: 'Shop page', project: 'shop', at: Date.now(), who: 'you', messageId: 'm1', line: { before: 'make the ', match: 'cart', after: ' total round' } }], cut: false, searched: 2 }) };
  };
  const S2 = await import('../../web/chat/sidebar.js');
  const sessions = [
    { name: 'chat:a', kind: 'chat', chatId: 'a', display: 'Shop page and cart', cwd: '/w/shop', short: '~/w/shop', status: 'waiting', statusAt: Date.now() - 1000 },
    { name: 'chat:b', kind: 'chat', chatId: 'b', display: 'Blog post', cwd: '/w/blog', short: '~/w/blog', status: 'waiting', statusAt: Date.now() - 2000 },
  ];
  const store = { all: [{ machine: null, machineLabel: 'W', status: 'online', sessions }], multi: false, subscribe: (f) => (f(), () => {}) };
  const side = S2.createSidebar({ store, current: null, newSession() {} });
  const box = side.el.querySelector('input.chat-side-find');
  assert.ok(box, 'a search field at the top of the list');
  assert.equal(box.getAttribute('placeholder'), 'Search sessions');
  assert.ok(side.el.querySelector('button.chat-side-findbtn'), 'the search sign that opens it on a phone');
  const names = () => side.el.querySelectorAll('.chat-side-list .chat-side-name').map((n) => texts(n).join(''));
  assert.deepEqual(names(), ['Shop page and cart', 'Blog post']);
  box.value = 'cart';
  box.listeners.input({});
  assert.deepEqual(names(), ['Shop page and cart'], 'by name, as you type');
  assert.deepEqual(asked, [], 'no request while typing');
  box.listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(asked, ['/api/chats/search?q=cart']);
  const hit = side.el.querySelector('a.chat-side-hit');
  assert.ok(hit, 'a hit');
  assert.equal(hit.getAttribute('href'), '#/chat/11111111-1111-4111-8111-111111111111?at=m1', 'opens the chat at that message');
  assert.equal(texts(hit.querySelector('.chat-side-hit-line')).join(''), 'You: make the cart total round');
  assert.equal(texts(hit.querySelector('mark')).join(''), 'cart', 'the words marked');
  assert.match(texts(hit.querySelector('.chat-side-folder')).join(''), /^shop · /, 'the project and when');
  // The field emptied: every session again, the hits gone.
  box.value = '';
  box.listeners.input({});
  assert.deepEqual(names(), ['Shop page and cart', 'Blog post']);
});

test('CHATPLUS-2 page: a hit opens the chat at its message when the page holds it', () => {
  const page = fs.readFileSync(new URL('../../web/chat/page.js', import.meta.url), 'utf8');
  assert.match(page, /let at = ctx\.query && typeof ctx\.query\.get === 'function' \? ctx\.query\.get\('at'\) : null;/);
  assert.match(page, /if \(at && r\.reset\) \{\n        const row = \[\.\.\.scroll\.querySelectorAll\('\.chat-userrow'\)\]\.find\(\(e\) => e\.dataset\.message === at\);/);
});
