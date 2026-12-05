// DOMPurify and the code editor. monaco-editor 0.58.0 asks npm for dompurify 3.4.17, which npm audit reports (two
// SAFE_FOR_TEMPLATES bypasses, mended in 3.5.0); an override in package.json lifts it. The page does not load that
// package: monaco-editor's build carries a copy of DOMPurify of its own, and the editor never turns SAFE_FOR_TEMPLATES
// on, which both bypasses need. Reads files only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { monaco } from '../../src/server/static.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const parts = (v) => String(v).split('.').map(Number);
/** True when version `v` ("3.5.1") is `min` or newer. */
const atLeast = (v, min) => {
  const [a, b] = [parts(v), parts(min)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};
// A setting that turns the option on, as written or minified: `SAFE_FOR_TEMPLATES: true`, `SAFE_FOR_TEMPLATES:!0`,
// `x.SAFE_FOR_TEMPLATES=!0`. DOMPurify's own read of the option (`A.SAFE_FOR_TEMPLATES||!1`) is not one.
const TURNED_ON = /SAFE_FOR_TEMPLATES\s*[:=]\s*(?:!0|true|1)\b/;

test('the lock holds dompurify 3.5.0 or newer, the first without the SAFE_FOR_TEMPLATES bypasses', () => {
  const v = read('package-lock.json').packages['node_modules/dompurify']?.version;
  assert.ok(v && atLeast(v, '3.5.0'), `dompurify ${v}`);
});

test('the override never gives monaco-editor an older dompurify than it asks for itself', () => {
  const want = read('package-lock.json').packages['node_modules/monaco-editor'].dependencies.dompurify;
  const given = read('package.json').overrides?.['monaco-editor']?.dompurify;
  if (given === undefined) return; // no override: monaco-editor gets what it asks for
  assert.match(given, /^\d+\.\d+\.\d+$/, 'an exact version');
  assert.ok(atLeast(given, want.replace(/^[\^~=]/, '')), `the override ${given}, monaco-editor asks for ${want}`);
});

test('the editor files the page loads never turn SAFE_FOR_TEMPLATES on', () => {
  // The rule finds a setting in both its written and its minified forms, and not the library's own read of it.
  for (const on of ['{SAFE_FOR_TEMPLATES:!0}', '{ SAFE_FOR_TEMPLATES: true }', 'c.SAFE_FOR_TEMPLATES=!0']) assert.match(on, TURNED_ON, on);
  assert.doesNotMatch('sl=A.SAFE_FOR_TEMPLATES||!1,zd=A.SAFE_FOR_XML!==!1', TURNED_ON);
  const m = monaco();
  assert.ok(m, 'monaco-editor is installed');
  let seen = 0;
  for (const f of fs.readdirSync(m.dir, { recursive: true }).map(String)) {
    // The folders the dashboard does not serve (src/server/static.mjs mounts()).
    if (!f.endsWith('.js') || ['language', 'nls'].includes(f.split(path.sep)[0])) continue;
    const text = fs.readFileSync(path.join(m.dir, f), 'utf8');
    if (text.includes('DOMPurify')) seen++;
    assert.doesNotMatch(text, TURNED_ON, f);
  }
  assert.ok(seen >= 1, 'the editor build carries its DOMPurify');
});
