// The code editor's sentence about the page's colours names the Page colours control. The Code editor card is on
// Settings → Appearance itself, below that control, so the sentence says where it is on this page and links to no
// page (DESKTOP-18, test/editor/page.test.mjs). An address can still open the page at the control (?show=page-theme).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('the editor\'s colours sentence names Page colours, which is above it on the same page', () => {
  assert.match(read('web/editor/index.js'), /The colours follow the page\\'s light or dark theme \(Page colours, at the top of this page\)\./);
  const settings = read('web/settings.js');
  assert.match(settings, /render: \(\{ settings: s \}\) => \[lookPanel\(\), editorPanel\(\),/, 'Page colours comes first, the Code editor card right after it');
  assert.ok(settings.indexOf("group('Page colours'") < settings.indexOf("group('Terminal colours'"), 'Page colours is the first control of its card');
  assert.match(settings, /'Page colours': 'page-theme'/, 'the control has that id');
  assert.match(settings, /h\('div\.fieldrow', ids\[label\] \? \{ id: ids\[label\] \} : \{\}/);
});
