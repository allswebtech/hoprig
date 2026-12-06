// The rows of `hoprig check` that only read the change: leftovers, secrets, copies, dependencies. Each fails on a made
// change and passes on a clean one. Text that looks like a fault is built from two parts here, so that no line of this
// file is one itself.
import assert from 'node:assert/strict';
import test from 'node:test';

const { parseDiff, leftovers, secrets, copies, dependencies } = await import('../../src/check/diffrows.mjs');

const MARK = 'TO' + 'DO';
const LOG = 'console' + '.log';
const DBG = 'debug' + 'ger';
const ONLY = '.on' + 'ly(';
const PW = 'hunter2' + 'hunter2';

/** A unified diff (no context) that adds `lines` to `file` from line `from`. */
const diffOf = (file, lines, from = 1) =>
  `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -0,0 +${from},${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;

test('parseDiff reads the added lines with their numbers and leaves the rest', () => {
  const text = diffOf('a.js', ['one', 'two'], 5) + `diff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n@@ -3,1 +3,0 @@\n-gone\n`;
  const p = parseDiff(text);
  assert.deepEqual(p, [{ file: 'a.js', lines: [{ n: 5, text: 'one' }, { n: 6, text: 'two' }] }]);
});

test('parseDiff: an added line that begins with "++ " is a line of its own file, never a new file', () => {
  // In a hunk, git writes the added line "++ package-lock.json" as "+++ package-lock.json": taken for a file's header,
  // it moved every line after it to a lock file, which the secrets row does not read, and to a document.
  const key = 'sk-' + 'q9w8e7r6t5y4u3i2o1p0';
  for (const head of ['++ package-lock.json', '++ notes.md']) {
    const p = parseDiff(diffOf('src/a.js', [head, `const k = "${key}";`, DBG + ';']));
    assert.deepEqual(p.map((f) => f.file), ['src/a.js'], head);
    assert.deepEqual(secrets(p).map((x) => `${x.file}:${x.line}`), ['src/a.js:2'], head);
    assert.deepEqual(leftovers(p).map((x) => `${x.file}:${x.line}`), ['src/a.js:3'], head);
  }
});

test('parseDiff: a file whose name has a space is named without the tab git writes after it', () => {
  // git ends the ---/+++ line of such a name with a tab: kept, the name had no ending, so a script's debugger line was
  // not seen and a document's lines were read as code.
  const spaced = (file, lines) => `diff --git a/${file} b/${file}\n--- a/${file}\t\n+++ b/${file}\t\n@@ -1,0 +2,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;
  const p = parseDiff(spaced('src/a b.js', [DBG + ';']));
  assert.deepEqual(p.map((f) => f.file), ['src/a b.js']);
  assert.deepEqual(leftovers(p).map((x) => `${x.file}:${x.line}`), ['src/a b.js:2']);
  assert.deepEqual(leftovers(parseDiff(spaced('my notes.md', [`${LOG}(1)`]))), [], 'a debug line in a document is only text');
});

test('parseDiff: a name git quotes (not ASCII) is the real name, so a block is never a copy of itself', () => {
  // git writes café.js as "b/caf\303\251.js"; the project's files are listed by their real names (change.mjs).
  const b = block('zeta');
  const quoted = `diff --git "a/caf\\303\\251.js" "b/caf\\303\\251.js"\n--- "a/caf\\303\\251.js"\n+++ "b/caf\\303\\251.js"\n@@ -0,0 +1,${b.length} @@\n${b.map((l) => `+${l}`).join('\n')}\n`;
  const p = parseDiff(quoted);
  assert.deepEqual(p.map((f) => f.file), ['café.js']);
  assert.deepEqual(copies(p, [{ file: 'café.js', text: b.join('\n') }]), [], 'its own place is not a copy');
});

test('leftovers: to-do marks, debug lines, a focused or skipped test fail, with the place', () => {
  const p = parseDiff(diffOf('src/a.js', ['const a = 1;', `// ${MARK} later`, `${LOG}(a);`, DBG + ';', `it${ONLY}'x', () => {});`, 'it.' + "skip('y', () => {});"]));
  const r = leftovers(p);
  assert.deepEqual(r.map((x) => `${x.file}:${x.line}`), ['src/a.js:2', 'src/a.js:3', 'src/a.js:4', 'src/a.js:5', 'src/a.js:6']);
  assert.ok(r.every((x) => typeof x.what === 'string' && x.what.length > 0));
});

test('leftovers: a clean change passes; the check marker lets one intended line through; print( only where it is a debug line', () => {
  assert.deepEqual(leftovers(parseDiff(diffOf('src/a.js', ['export const a = 1;', 'function b() { return a; }']))), []);
  assert.deepEqual(leftovers(parseDiff(diffOf('bin/cli.js', [`${LOG}('usage'); // hoprig-check-ok`]))), []);
  assert.equal(leftovers(parseDiff(diffOf('tool.py', ['print(x)']))).length, 1, 'print( in Python is a debug line');
  assert.equal(leftovers(parseDiff(diffOf('app.js', ['const printer = fingerprint(x);']))).length, 0, 'a word that ends in print is not');
  assert.equal(leftovers(parseDiff(diffOf('notes.md', [`${LOG}(1)`]))).length, 0, 'a debug line in a document is only text');
  assert.equal(leftovers(parseDiff(diffOf('notes.md', [`${MARK}: write this`]))).length, 1, 'a to-do mark in a document is still one');
});

test('secrets: a key shape or a named literal fails by place and never prints the value', () => {
  const key = 'sk-' + 'q9w8e7r6t5y4u3i2o1p0';
  const p = parseDiff(diffOf('src/c.js', ['const ok = 1;', `const k = "${key}";`, `const password = "${PW}";`, 'const token = req.headers.authorization;']));
  const r = secrets(p);
  assert.deepEqual(r.map((x) => `${x.file}:${x.line}`), ['src/c.js:2', 'src/c.js:3'], 'a token read from a header is code, not a secret');
  assert.ok(!JSON.stringify(r).includes(key) && !JSON.stringify(r).includes(PW), 'no value in the answer');
});

test('secrets: placeholders and a clean change pass', () => {
  const p = parseDiff(diffOf('.env.example', ['API_KEY="your-key-here"', 'password = "${PASSWORD}"', 'secret: "<secret>"']));
  assert.deepEqual(secrets(p), []);
  assert.deepEqual(secrets(parseDiff(diffOf('a.js', ['const a = 1;']))), []);
});

const block = (tag, n = 9) => Array.from({ length: n }, (_, i) => `  const ${tag}${i} = compute(${tag}, ${i}) + offset;`);

test('copies: a block of eight lines that stands elsewhere fails with both places', () => {
  const same = block('alpha');
  const p = parseDiff(diffOf('src/new.js', same, 10));
  const r = copies(p, [{ file: 'src/old.js', text: ['x', ...same, 'y'].join('\n') }, { file: 'src/new.js', text: [...Array(9).fill('// pad'), ...same].join('\n') }]);
  assert.equal(r.length, 1, 'one block, one row');
  assert.equal(r[0].file, 'src/new.js');
  assert.equal(r[0].line, 10);
  assert.equal(r[0].also, 'src/old.js:2');
});

test('copies: short blocks, braces and imports, and a block that stands nowhere else pass', () => {
  const few = block('beta', 5);
  const p = parseDiff(diffOf('src/new.js', few));
  assert.deepEqual(copies(p, [{ file: 'src/old.js', text: few.join('\n') }]), [], 'five lines is under the limit');
  const imports = Array.from({ length: 10 }, (_, i) => `import { thing${i} } from './thing${i}.mjs';`);
  assert.deepEqual(copies(parseDiff(diffOf('src/n.mjs', imports)), [{ file: 'src/o.mjs', text: imports.join('\n') }]), [], 'imports are not copies');
  const own = block('gamma');
  assert.deepEqual(copies(parseDiff(diffOf('src/n.js', own)), [{ file: 'src/o.js', text: block('delta').join('\n') }]), []);
});

test('copies: a document is not read for copies', () => {
  const b = block('doc');
  assert.deepEqual(copies(parseDiff(diffOf('docs/a.md', b)), [{ file: 'docs/b.md', text: b.join('\n') }]), []);
});

test('copies: the same block added twice in the change is a copy; the block against itself is not', () => {
  const b = block('eps');
  const text = diffOf('a.js', b, 1) + diffOf('b.js', b, 1);
  const files = [{ file: 'a.js', text: b.join('\n') }, { file: 'b.js', text: b.join('\n') }];
  const r = copies(parseDiff(text), files);
  assert.equal(r.length, 2, 'each side names the other');
  assert.deepEqual(copies(parseDiff(diffOf('a.js', b, 1)), [{ file: 'a.js', text: b.join('\n') }]), [], 'its own place is not a copy');
});

test('dependencies: added and changed names from package.json and its lock file, nothing for other changes', () => {
  const before = { 'package.json': JSON.stringify({ dependencies: { a: '^1.0.0', b: '^2.0.0' } }) };
  const after = { 'package.json': JSON.stringify({ dependencies: { a: '^1.1.0', b: '^2.0.0', c: '^3.0.0' }, devDependencies: { d: '1.0.0' } }) };
  const r = dependencies({ files: ['package.json', 'src/x.js'], before: (f) => before[f] ?? null, after: (f) => after[f] ?? null, parsed: [] });
  assert.deepEqual(r.map((x) => `${x.name} ${x.from || '-'} ${x.to} ${x.file}`).sort(), ['a ^1.0.0 ^1.1.0 package.json', 'c - ^3.0.0 package.json', 'd - 1.0.0 package.json']);
  const lockBefore = JSON.stringify({ packages: { '': {}, 'node_modules/a': { version: '1.0.0' } } });
  const lockAfter = JSON.stringify({ packages: { '': {}, 'node_modules/a': { version: '1.0.0' }, 'node_modules/x/node_modules/e': { version: '2.0.0' } } });
  const l = dependencies({ files: ['package-lock.json'], before: () => lockBefore, after: () => lockAfter, parsed: [] });
  assert.deepEqual(l.map((x) => `${x.name} ${x.to}`), ['e 2.0.0']);
  assert.deepEqual(dependencies({ files: ['src/x.js'], before: () => null, after: () => null, parsed: [] }), []);
});

test('dependencies: a text manifest names the added lines that look like a dependency', () => {
  const p = parseDiff(diffOf('requirements.txt', ['# a comment', 'requests==2.31.0', 'flask>=2']));
  const r = dependencies({ files: ['requirements.txt'], before: () => null, after: () => null, parsed: p });
  assert.deepEqual(r.map((x) => `${x.name} ${x.to}`), ['requests ==2.31.0', 'flask >=2']);
});
