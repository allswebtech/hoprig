// A mail's HTML is a stranger's: what src/desk/mail/clean.mjs writes holds only its own short list of tags, no script,
// style, handler, picture or address but a link's http(s) or mailto one; and the reading of addresses, parts and headers.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanHtml, HTML_MAX, safeHref, textOfHtml } from '../../../src/desk/mail/clean.mjs';
import { addressList, addressOf, envelopeOf, headerMap, idOf, isBlocked, isBulk, partsOf, threadOf } from '../../../src/desk/mail/parse.mjs';

const ATTACKS = [
  '<script>alert(1)</script>', '<ScRiPt src=//evil.test/x.js></sCrIpT>', '<img src=x onerror=alert(1)>', '<svg><script>alert(1)</script></svg>',
  '<a href="javascript:alert(1)">x</a>', '<a href="JaVaScRiPt&colon;alert(1)">x</a>', '<a href="&#106;avascript:alert(1)">x</a>', '<a href="data:text/html,<script>">x</a>',
  '<div onclick="alert(1)" style="background:url(//evil.test)">x</div>', '<iframe src="//evil.test"></iframe>', '<form action="//evil.test"><input name=p></form>',
  '<meta http-equiv="refresh" content="0;url=//evil.test">', '<base href="//evil.test/">', '<link rel=stylesheet href=//evil.test>', '<object data=//evil.test></object>',
  '<!--><script>alert(1)</script>-->', '<<script>script>alert(1)<</script>/script>', '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
  '<style><p></style><script>alert(1)</script>', '<a title="x><script>alert(1)</script>">y</a>', '<p "><img src=//evil.test/p.gif>',
];
const ALLOWED = /^<(\/?(a|p|br|div|span|b|strong|i|em|u|s|ul|ol|li|blockquote|pre|code|h[1-6]|table|thead|tbody|tfoot|tr|td|th|hr|sub|sup|small|center)>|a href="(https?|mailto):[^"<>]*" title="[^"<>]*" target="_blank" rel="noopener noreferrer">|t[dh]( (col|row)span="\d{1,2}")+>)$/;

test('hostile HTML: only the allowed tags come out, no attribute that loads or runs anything', () => {
  for (const attack of ATTACKS) {
    const out = cleanHtml(attack);
    for (const tag of out.match(/<[^>]*>?/g) ?? []) assert.match(tag, ALLOWED, `${attack} -> ${out}`);
  }
});

test('text, links, cells and balance are kept', () => {
  assert.equal(cleanHtml('<p>A &amp; B &nbsp; 1 < 2</p>'), '<p>A &amp; B &nbsp; 1 &lt; 2</p>');
  assert.equal(cleanHtml('<b><i>x</b>y'), '<b><i>x</i></b>y');
  assert.match(cleanHtml('<a href="https://pay.evil.test/x">your bank</a>'), /your bank<\/a> <small>\[pay\.evil\.test\]<\/small>/);
  assert.equal(cleanHtml('<td colspan="2" onx=1>a</td>'), '<td colspan="2">a</td>');
  assert.equal(cleanHtml('<img src="//evil.test/p" alt="Logo">'), '<small>[image: Logo]</small>');
  assert.equal(safeHref(' file:///etc/passwd '), null);
  assert.equal(textOfHtml('<style>p{}</style><p>Hi &amp; bye</p><div>next<br>line</div>'), 'Hi & bye\n\nnext\nline');
});

test('a huge or broken input stays bounded and quick', () => {
  const t = Date.now();
  assert.ok(cleanHtml('<div>'.repeat(100_000)).length < 1000);
  assert.ok(cleanHtml('<p>x</p>'.repeat(200_000)).length <= HTML_MAX + 1000);
  cleanHtml(`<a ${'x '.repeat(200_000)}`);
  assert.ok(cleanHtml('"'.repeat(600_000)).length <= HTML_MAX);
  cleanHtml('<'.repeat(200_000));
  assert.ok(Date.now() - t < 5000);
});

test('addresses, ids, parts and headers', () => {
  assert.deepEqual(addressList('A@x.test, b@y.test'), ['a@x.test', 'b@y.test']);
  assert.equal(addressList('a@x.test, nope'), null);
  assert.equal(addressList('a@x.test\r\nBcc: z@z.test'), null);
  assert.equal(addressOf(threadOf('ravi@x.test')), 'ravi@x.test');
  assert.equal(addressOf(threadOf('रवि@x.test')), 'रवि@x.test');
  assert.equal(idOf('<abc@x.test>'), 'abc@x.test');
  assert.match(idOf('<has space@x>'), /^h:/);
  assert.equal(isBlocked(['@spam.test'], 'a@spam.test'), true);
  const h = headerMap('List-Id: <news.x.test>\r\nX-A: 1\r\n folded\r\n');
  assert.equal(isBulk(h, 'a@x.test'), true);
  assert.equal(isBulk(new Map(), 'no-reply@x.test'), true);
  assert.equal(isBulk(new Map([['auto-submitted', 'no']]), 'a@x.test'), false);
  const parts = partsOf({ type: 'multipart/mixed', childNodes: [{ type: 'multipart/alternative', childNodes: [{ part: '1.1', type: 'text/plain' }, { part: '1.2', type: 'text/html' }] }, { part: '2', type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: 'a.pdf' }, size: 9 }] });
  assert.deepEqual([parts.text, parts.html, parts.files.map((f) => f.name)], ['1.1', '1.2', ['a.pdf']]);
  const env = envelopeOf({ from: [{ address: 'Me@x.test' }], to: [{ address: 'ravi@y.test', name: 'Ravi' }], messageId: '<1@x>' }, new Set(['me@x.test']));
  assert.deepEqual([env.direction, env.peer.address], ['out', 'ravi@y.test']);
});
