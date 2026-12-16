// The editor page's ways of showing a file that is not text to edit, without a browser: which files open as a picture
// or a PDF by their name (the server's look at the bytes decides the rest), the raw route's address, a Markdown file's
// pictures and links kept inside the opened folder, the Open box's words, and the weight rule: viewers.js (the
// picture, PDF and preview views) is loaded only when such a file is opened, and nothing new is added to the page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');

class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, children: [], attrs: {} });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener() {}
  append(...n) {
    this.children.push(...n);
  }
}
globalThis.Node ??= FakeNode;
globalThis.document ??= {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => t,
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
};

const { shownAs, MARKDOWN_NAME } = await import('../../web/editor/tabs.js');
const { inFolder, rawUrl } = await import('../../web/editor/viewers.js');
const { asTyped, whyText } = await import('../../web/editor/openbox.js');

test('a picture or a PDF opens by its name without being read as text; everything else is read first', () => {
  for (const f of ['a.png', 'b/c.JPG', 'd.jpeg', 'e.gif', 'f.webp', 'g.bmp', 'h.avif', 'favicon.ico']) assert.equal(shownAs(f), 'image', f);
  assert.equal(shownAs('docs/guide.PDF'), 'pdf');
  for (const f of ['logo.svg', 'notes.md', 'x.png.txt', 'archive.zip', 'Makefile', 'a.pdf.bak']) assert.equal(shownAs(f), null, f);
  for (const f of ['README.md', 'a/b.markdown', 'c.MD']) assert.ok(MARKDOWN_NAME.test(f), f);
});

test('the raw route: the opened folder and the path inside it, shown in place or as a download', () => {
  assert.equal(rawUrl(null, '/home/a/shop', 'img/logo.png'), '/api/code/raw?root=%2Fhome%2Fa%2Fshop&path=img%2Flogo.png');
  assert.equal(rawUrl(null, '/srv/x', 'a b.pdf', true), '/api/code/raw?root=%2Fsrv%2Fx&path=a+b.pdf&download=1');
  assert.equal(rawUrl('office', '/srv/x', 'a.png'), '/m/office/api/code/raw?root=%2Fsrv%2Fx&path=a.png', 'another computer through the hub');
});

test('a Markdown file\'s pictures and links stay inside the opened folder', () => {
  assert.equal(inFolder('docs', 'img/a.png'), 'docs/img/a.png');
  assert.equal(inFolder('docs', '../logo.png'), 'logo.png');
  assert.equal(inFolder('docs', './a.md#part'), 'docs/a.md');
  assert.equal(inFolder('', '../../etc/passwd'), null, 'never above the opened folder');
  assert.equal(inFolder('docs', '../../x.png'), null);
  assert.equal(inFolder('', ''), null);
});

test('the Open box: a folder typed with its separator (~ for the home folder), the server\'s refusal as a sentence', () => {
  assert.equal(asTyped('/home/a/notes', '/home/a'), '~/notes/');
  assert.equal(asTyped('/srv/www', '/home/a'), '/srv/www/');
  assert.equal(asTyped('/', '/home/a'), '/');
  assert.equal(asTyped('C:\\work', ''), 'C:\\work\\');
  assert.equal(whyText({ status: 404, message: 'there is no such file or folder' }), 'There is no such file or folder.');
  assert.equal(whyText({ status: 403, message: 'that folder is private: the dashboard never opens it' }), 'That folder is private: the dashboard never opens it.');
});

test('weight: viewers.js is loaded only when a picture, a PDF or a preview is shown; no library is added', () => {
  const editorFiles = fs.readdirSync(path.join(WEB, 'editor')).filter((f) => f.endsWith('.js'));
  for (const f of editorFiles) {
    const src = fs.readFileSync(path.join(WEB, 'editor', f), 'utf8');
    assert.doesNotMatch(src, /^import[^;]*['"]\.\/viewers\.js['"]/m, `${f} imports viewers.js at load`);
  }
  assert.match(fs.readFileSync(path.join(WEB, 'editor', 'tabs.js'), 'utf8'), /import\('\.\/viewers\.js'\)/);
  // Everything viewers.js imports is the page's own (no package, nothing from node_modules).
  const imports = [...fs.readFileSync(path.join(WEB, 'editor', 'viewers.js'), 'utf8').matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['../icons.js', '../lib.js', '../mdtext.js', './tabs.js']);
});
