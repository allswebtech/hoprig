// The page's part of `code` in a terminal (web/termopen.js): the binary frame read, the editor's address made from
// it (the shown file at its line, the other files as tabs before it), each folder opened in the editor app, and the
// editor's reading of those tabs back. A frame that is no such message opens nothing.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = globalThis.window || { addEventListener() {} };
const T = await import('../../web/termopen.js');
const bytes = (o) => new TextEncoder().encode(JSON.stringify(o)).buffer;

test('a binary frame with opens is read; anything else is not', () => {
  assert.deepEqual(T.openMessage(bytes({ t: 'open', opens: [{ dir: '/p', file: 'src/a.js', line: 3 }] })), [{ dir: '/p', file: 'src/a.js', line: 3 }]);
  for (const no of [bytes({ t: 'other' }), bytes({ t: 'open', opens: [{ dir: 'relative' }] }), bytes({ t: 'open', opens: [{ dir: '/p', file: '/abs' }] }), new Uint8Array([1, 2, 3]).buffer]) assert.equal(T.openMessage(no), null);
});

test('the editor address: folder, file, line and column; the other files as also=<line>:<column>:<path>', () => {
  const h = T.editorHash({ dir: '/p', file: 'src/b.js', line: 4, col: 2, also: [{ file: 'src/a.js', line: 3, col: 0 }, { file: 'x y.md', line: 0, col: 0 }] });
  const q = new URLSearchParams(h.slice('#/code?'.length));
  assert.ok(h.startsWith('#/code?'));
  assert.deepEqual([q.get('dir'), q.get('file'), q.get('line'), q.get('col')], ['/p', 'src/b.js', '4', '2']);
  assert.deepEqual(q.getAll('also').map(T.alsoOf), [{ file: 'src/a.js', line: 3, col: 0 }, { file: 'x y.md', line: 0, col: 0 }]);
  assert.equal(T.editorHash({ dir: '/p' }), '#/code?dir=%2Fp', 'a folder alone');
  const many = T.editorHash({ dir: '/p', file: 'f.js', also: Array.from({ length: 40 }, (_, i) => ({ file: `${'d/'.repeat(20)}file-${i}.js` })) });
  assert.ok(many.length <= 2000, 'as many as the desktop takes from a window');
  assert.equal(T.alsoOf('3:0:/abs'), null);
});

test('each folder opens in the editor app', () => {
  const opened = [];
  T.openOpens([{ dir: '/p', file: 'a.js', line: 2 }, { dir: '/q' }], (app, hash) => opened.push([app, hash]));
  assert.deepEqual(opened, [['editor', '#/code?dir=%2Fp&file=a.js&line=2'], ['editor', '#/code?dir=%2Fq']]);
});
