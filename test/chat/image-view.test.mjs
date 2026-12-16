// A picture named in the chat opens in a popup inside Hoprig (web/chat/imageview.js): a Markdown image, a link or a
// `path` to a picture file, a picture path in a tool card, a picture sent with a message. A file of the computer is
// shown through Files' own route (/api/files/raw: signed in, inside the reach, never as a page); a picture on the
// internet stays a link, as the page's policy shows no picture of another site.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.requestAnimationFrame ||= () => 0;

const V = await import('../../web/chat/imageview.js');
const { mdView } = await import('../../web/mdtext.js');
const { messageFiles } = await import('../../web/chat/attach.js');
const { rePaths, toolCard } = await import('../../web/chat/tools.js');

const sheet = () => document.body.children.find((c) => c.tag === 'dialog');
const title = () => texts(byClass(sheet(), 'sheet-title')[0]).join('');
const pics = () => byClass(sheet(), 'chat-imgview-img');
const press = (label) => {
  const b = [...byClass(sheet(), 'btn')].find((x) => texts(x).join('').trim() === label || x.attrs['aria-label'] === label);
  assert.ok(b, `no button ${label}`);
  b.listeners.click({ preventDefault() {} });
};
const settle = () => new Promise((r) => setTimeout(r, 0));

test('what is a picture: a file of png, jpeg, gif or webp, absolute or in the folder; not an address, a word, a way up, or another kind', () => {
  assert.deepEqual(V.imagePath('shots/cart.png', '/p'), { abs: '/p/shots/cart.png', name: 'cart.png' });
  assert.deepEqual(V.imagePath('./a.JPG', '/p/'), { abs: '/p/a.JPG', name: 'a.JPG' });
  assert.deepEqual(V.imagePath('/tmp/shot.webp', '/p'), { abs: '/tmp/shot.webp', name: 'shot.webp' });
  assert.deepEqual(V.imagePath('file:///p/my%20shot.gif', '/p'), { abs: '/p/my shot.gif', name: 'my shot.gif' });
  assert.equal(V.imagePath('C:\\work\\shot.png', '').abs, 'C:\\work\\shot.png');
  for (const no of ['https://example.com/a.png', 'data:image/png;base64,AAAA', 'src/app.js', 'a.svg', 'logo.png.bak', '../up/a.png',
    'shots/../../x.png', '~/a.png', 'npm test', '', 'a.png\nb']) assert.equal(V.imagePath(no, '/p'), null, no);
  assert.equal(V.imagePath('shots/cart.png', ''), null, 'a relative path with no folder known');
});

test('a file is asked of Files own route, as a picture, on the page computer', () => {
  assert.equal(V.imageSrc('/p/shots/cart.png'), '/api/files/raw?path=%2Fp%2Fshots%2Fcart.png');
});

test('a reply: a Markdown image, a link to a picture, a `path` and a bare path become picture buttons; an internet picture stays a link', () => {
  const cwd = '/p';
  const onImage = (src, alt) => V.imageButton(src, { cwd, alt });
  const onCode = (t) => V.imageButton(t, { cwd });
  const v = mdView('Before: ![The cart page](shots/cart.png), see [the home](shots/home.png), `shots/menu.jpg` and shots/footer.webp.\n'
    + 'Logo: ![logo](https://example.com/logo.png) and [docs](https://example.com/docs) and `src/app.js`.', { rich: true, onImage, onCode });
  const b = byClass(v, 'chat-imgbtn');
  assert.deepEqual(b.map((x) => x.dataset.imgpath), ['/p/shots/cart.png', '/p/shots/home.png', '/p/shots/menu.jpg', '/p/shots/footer.webp']);
  assert.deepEqual(b.map((x) => texts(x).join('')), ['The cart page', 'the home', 'shots/menu.jpg', 'shots/footer.webp']);
  const a = v.querySelectorAll('a');
  assert.deepEqual(a.map((x) => x.attrs.href), ['https://example.com/logo.png', 'https://example.com/docs']);
  assert.equal(texts(a[0]).join(''), 'logo', 'an internet picture: a link with its words');
  const all = texts(v).join('');
  assert.ok(!all.includes('!'), `no stray exclamation mark: ${all}`);
  assert.ok(all.endsWith('`src/app.js`.') || all.includes('src/app.js'), 'other code stays code');
  assert.ok(all.includes('shots/footer.webp.'), 'the full stop after a bare path is text');
});

test('a link with both options: a picture first, then a file link (onLink), then a web link', () => {
  const seen = [];
  const onLink = (href, t) => { seen.push(href); const b = document.createElement('button'); b.className = 'filebtn'; b.append(t); return b; };
  const v = mdView('[the cart](shots/cart.png), [cart.js:12](src/cart.js#L12), [docs](https://example.com/d) and [x](nowhere/).', {
    rich: true, onLink: (href, t) => (href.startsWith('src/') ? onLink(href, t) : null), onImage: (src, alt) => V.imageButton(src, { cwd: '/p', alt }) });
  assert.deepEqual(byClass(v, 'chat-imgbtn').map((x) => x.dataset.imgpath), ['/p/shots/cart.png'], 'the picture link is a picture');
  assert.deepEqual(byClass(v, 'filebtn').map((x) => texts(x).join('')), ['cart.js:12'], 'the file link is the editor button');
  assert.deepEqual(seen, ['src/cart.js#L12'], 'onLink is not asked for a picture');
  assert.deepEqual(v.querySelectorAll('a').map((x) => x.attrs.href), ['https://example.com/d']);
  assert.ok(texts(v).join('').includes('[x](nowhere/)'), 'neither: the text it was');
});

test('without the picture option a reply and a file view stay as they were', () => {
  const v = mdView('See ![x](https://example.com/a.png) and shots/a.png', { rich: true });
  assert.equal(byClass(v, 'chat-imgbtn').length, 0);
  assert.equal(texts(v).join('').startsWith('See !'), true, texts(v).join(''));
  const f = mdView('![x](shots/a.png)');
  assert.equal(texts(f).join(''), '![x](shots/a.png)');
});

test('a press opens the popup: the picture fitted, its name, Close, Open in new tab; Close ends it', async () => {
  const b = V.imageButton('shots/cart.png', { cwd: '/p', alt: 'The cart page' });
  const box = h('div.chat-item.chat-text', b);
  document.body.append(box);
  b.listeners.click({ preventDefault() {} });
  assert.equal(sheet().open, true);
  assert.equal(title(), 'The cart page');
  assert.match(texts(byClass(sheet(), 'sheet-sub')[0]).join(''), /shots\/cart\.png/);
  assert.equal(pics().length, 1);
  assert.equal(pics()[0].attrs.src, '/api/files/raw?path=%2Fp%2Fshots%2Fcart.png');
  assert.equal(pics()[0].attrs.alt, 'The cart page');
  const open = byClass(sheet(), 'btn').find((x) => texts(x).join('').includes('Open in new tab'));
  assert.equal(open.attrs.target, '_blank');
  assert.equal(byClass(sheet(), 'chat-imgview-nav').length, 0, 'one picture: no next and previous');
  press('Close');
  await settle();
  assert.equal(sheet().open, false);
  box.remove();
});

test('several pictures in one message: next and previous, round, by button and by arrow key', async () => {
  const one = V.imageButton('a.png', { cwd: '/p' });
  const two = V.imageButton('b.png', { cwd: '/p' });
  const three = V.imageButton('c.png', { cwd: '/p' });
  const box = h('div.chat-item.chat-text', one, ' and ', two, ' and ', three);
  document.body.append(box);
  two.listeners.click({ preventDefault() {} });
  assert.equal(title(), 'b.png');
  assert.match(texts(byClass(sheet(), 'chat-imgview-nav')[0]).join(''), /2 of 3/);
  press('Next picture');
  assert.equal(title(), 'c.png');
  press('Next picture');
  assert.equal(title(), 'a.png', 'after the last comes the first');
  const keys = byClass(sheet(), 'chat-imgview')[0];
  keys.listeners.keydown({ key: 'ArrowLeft', preventDefault() {} });
  assert.equal(title(), 'c.png');
  press('Previous picture');
  assert.equal(title(), 'b.png');
  sheet().close();
  await settle();
  box.remove();
});

test('a reply drawn before the chat knows its folder: the relative picture is read against the folder when pressed', async () => {
  let folder = '';
  const b = V.imageButton('shots/cart.png', { cwd: () => folder });
  assert.ok(b, 'a button, though no folder is known yet');
  const box = h('div.chat-item.chat-text', b);
  document.body.append(box);
  b.listeners.click({ preventDefault() {} });
  assert.ok(!sheet() || !sheet().open, 'no folder: no popup with a wrong address');
  folder = '/p';
  b.listeners.click({ preventDefault() {} });
  assert.equal(pics()[0].attrs.src, '/api/files/raw?path=%2Fp%2Fshots%2Fcart.png');
  sheet().close();
  await settle();
  box.remove();
});

test('a picture that cannot be shown says so in the popup', () => {
  const b = V.imageButton('/p/gone.png', { cwd: '/p' });
  b.listeners.click({ preventDefault() {} });
  pics()[0].listeners.error();
  assert.match(texts(sheet()).join(''), /This picture could not be shown/);
  sheet().close();
});

test('a picture sent with a message opens in the popup on a plain click; a click with a key held opens the tab as before', () => {
  const files = messageFiles([{ type: 'image', name: '.uploads/pasted-101530.png' }, { type: 'file', name: 'notes.txt' }], '/api/chats/c1');
  const row = h('div.chat-item.chat-userrow', files);
  document.body.append(row);
  const a = byClass(files, 'chat-thumb-link')[0];
  let stopped = false;
  a.listeners.click({ preventDefault: () => (stopped = true), button: 0 });
  assert.equal(stopped, true);
  assert.equal(sheet().open, true);
  assert.match(pics()[0].attrs.src, /^\/api\/chats\/c1\/attachment\?name=/);
  sheet().close();
  stopped = false;
  a.listeners.click({ preventDefault: () => (stopped = true), button: 0, ctrlKey: true });
  assert.equal(stopped, false, 'a new tab, as the link always did');
  row.remove();
});

test('a tool card: a picture file is a picture button, another file stays the editor button', () => {
  const read = toolCard({ id: 'r', name: 'Read', toolKind: 'read', input: { file_path: '/p/shots/cart.png' } }, { cwd: '/p' });
  const b = byClass(read, 'chat-imgbtn');
  assert.equal(b.length, 1);
  assert.equal(b[0].dataset.imgpath, '/p/shots/cart.png');
  assert.equal(texts(b[0]).join(''), 'shots/cart.png');
  const early = toolCard({ id: 'r3', name: 'Read', toolKind: 'read', input: { file_path: '/p/shots/home.png' } }, { cwd: '' });
  const eb = byClass(early, 'chat-imgbtn')[0];
  assert.equal(texts(eb).join(''), '/p/shots/home.png', 'no folder yet: the whole path');
  rePaths(early, '/p'); // (the stand-in DOM does not select by data-: the words themselves are the path test's)
  assert.equal(byClass(eb, 'chat-p')[0].dataset.path, '/p/shots/home.png', 'its words are said again like any path (rePaths, data-path)');
  assert.equal(eb.picture.sub, 'shots/home.png', 'and the popup says it the same way');
  const js = toolCard({ id: 'r2', name: 'Read', toolKind: 'read', input: { file_path: '/p/src/a.js' } }, { cwd: '/p' });
  assert.equal(byClass(js, 'chat-imgbtn').length, 0);
  assert.equal(byClass(js, 'chat-pathbtn').length, 1);
});

function h(tag, ...kids) {
  const [t, ...cls] = tag.split('.');
  const el = document.createElement(t);
  el.className = cls.join(' ');
  for (const k of kids) el.append(k);
  return el;
}

test('the README says what the popup does, and the code holds it', async () => {
  const fs = await import('node:fs');
  const readme = fs.readFileSync(new URL('../../README.md', import.meta.url), 'utf8').replace(/\n\s*/g, ' ');
  assert.match(readme, /A picture \(a Markdown image, or a link or file name of a png, jpeg, gif or webp file, in the text or a tool card, and a picture sent with a message\) opens in a popup over the chat/);
  assert.match(readme, /\*\*Open in new tab\*\*; Escape, a tap outside or \*\*Close\*\* ends it/);
  assert.match(readme, /a picture on the internet stays a link/);
  const code = fs.readFileSync(new URL('../../web/chat/imageview.js', import.meta.url), 'utf8');
  assert.match(code, /'Open in new tab'/);
  assert.match(code, /\/api\/files\/raw/);
  assert.equal(String(V.PICTURE), '/\\.(png|jpe?g|gif|webp)$/i', 'the kinds the README names');
});
