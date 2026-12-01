// The server's code (src/, bin/) loads without the page files (web/): a copy of the app from bin, src and
// package.json only must start (test/setup/unbuilt.test.mjs runs one). So no file under src/ or bin/ imports a path
// under web/. Words the server and a page share live in src/ as a pure module the dashboard serves under its own URL.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FILE_MOUNTS, resolveStatic } from '../src/server/static.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web') + path.sep;

/** The code files under `dir` (never a folder named no-ai, never node_modules). */
function codeFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'no-ai' || e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...codeFiles(full));
    else if (/\.(m|c)?js$/.test(e.name)) out.push(full);
  }
  return out;
}

// A module named in quotes by a static import or export, a bare import, a dynamic import() or a require().
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g;

test('no file of src/ or bin/ imports a file of web/', () => {
  const files = [...codeFiles(path.join(ROOT, 'src')), ...codeFiles(path.join(ROOT, 'bin'))];
  assert.ok(files.length > 100, `the walk found the code (${files.length} files)`);
  const bad = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(SPECIFIER)) {
      const spec = m[2];
      if (!spec.startsWith('.')) continue;
      if (path.resolve(path.dirname(file), spec).startsWith(WEB)) bad.push(`${path.relative(ROOT, file)}: ${spec}`);
    }
  }
  assert.deepEqual(bad, [], 'the server must load without web/');
});

test('the pattern sees each way of naming a module', () => {
  const names = (t) => [...t.matchAll(SPECIFIER)].map((m) => m[2]);
  assert.deepEqual(names("import { a } from '../../web/x.js';"), ['../../web/x.js']);
  assert.deepEqual(names('import "../web/y.js";'), ['../web/y.js']);
  assert.deepEqual(names("const m = await import('../web/z.js');"), ['../web/z.js']);
  assert.deepEqual(names("export * from '../web/w.js';"), ['../web/w.js']);
  assert.deepEqual(names("require('../web/v.js')"), ['../web/v.js']);
});

test('a shared module of src/ is served as exactly one file, never its folder', () => {
  for (const [url, file] of Object.entries(FILE_MOUNTS)) {
    assert.equal(resolveStatic(url), file, url);
    assert.ok(fs.statSync(file).isFile(), file);
    // pure: no import of its own, so a browser can load it alone
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /^\s*(import|export\s+\*|export\s+\{[^}]*\}\s+from)\b/m, `${url} imports nothing`);
  }
  for (const bad of ['/src/', '/src/preview/', '/src/preview/pages.mjs', '/src/server/static.mjs', '/src/preview/words.mjs/', '/src/preview/../preview/words.mjs', '/src/preview/%77ords.mjs/x']) {
    assert.equal(resolveStatic(bad), null, bad);
  }
});

test('the Preview sheet and the waiting page take the state words from the one module', async () => {
  const sheet = await import('../web/chat/previewwords.js');
  const one = await import('../src/preview/words.mjs');
  for (const name of ['AGAIN_WORDS', 'buildingWords', 'duration', 'stateWords']) assert.equal(sheet[name], one[name], name);
  const page = fs.readFileSync(path.join(ROOT, 'src', 'preview', 'pages.mjs'), 'utf8');
  assert.match(page, /from '\.\/words\.mjs'/);
});
