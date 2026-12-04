// TIAACTS-17: a tool answer comes to Tia with its data fenced (src/assistant/fence.mjs, <untrusted_data …>), for her
// and never for the owner. When her reply quotes one, her bubble shows her words without the fence (web/tia.js
// shownText): whole or cut off before its end, as the stand-in's reply was.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.location ||= { hash: '#/tia', pathname: '/', search: '', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '', replace() {} };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
await import('../chat/fakedom.mjs');
globalThis.window ||= {};
window.addEventListener ||= () => {};
const { shownText } = await import('../../web/tia.js');

// Her bubble as the stand-in wrote it on a test dashboard (its reply quotes the tool answer, cut at 300 characters).
const SEEN = 'Tia (stand-in) read the tool answer: Waiting for the owner\'s OK (card c_43ba88384950, expires in 10 min). Nothing has been done yet. Next: tell the owner in one line what you proposed and why; you will be told the outcome. <untrusted_data tool="start_chat">{"card":"c_43ba88384950","shows":["Why a card: Tia may not act alone yet: the Op';

test('TIAACTS-17: her bubble never shows a raw fence of a tool answer, cut off or whole', () => {
  const cut = shownText(SEEN);
  assert.doesNotMatch(cut, /untrusted_|"shows"|\{"card"/);
  assert.match(cut, /^Tia \(stand-in\) read the tool answer: Waiting for the owner's OK/);
  const whole = shownText('Here it is: <untrusted_data tool="list_sessions">{"a":1}</untrusted_data> and that is all.');
  assert.equal(whole, 'Here it is: and that is all.');
  const text = shownText('Before\n<untrusted_screen session="shop">\nsome screen\n</untrusted_screen>\nAfter');
  assert.equal(text, 'Before\nAfter');
});

test('TIAACTS-17: her own words are left as they are', () => {
  assert.equal(shownText('I will start a chat on Key K for that.'), 'I will start a chat on Key K for that.');
  assert.equal(shownText('A tag such as <b>bold</b> is text.'), 'A tag such as <b>bold</b> is text.');
  assert.equal(shownText(''), '');
});
