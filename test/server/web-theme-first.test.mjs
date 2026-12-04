// The first paint of the page uses the colours chosen in Settings (DARKTABLET-6): a page opening in a desktop window,
// or on a slow computer, was white inside a dark desktop for seconds, until app.js had loaded and lib.js set the
// theme. A small script in the head (a file of its own: the page allows no inline script) sets it first.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

test('DARKTABLET-6: index.html sets the saved theme before any style or module loads', () => {
  const html = read('index.html');
  const first = html.indexOf('<script src="theme-first.js"></script>');
  assert.ok(first > 0, 'the head loads theme-first.js as a classic script');
  assert.ok(first < html.indexOf('<link rel="stylesheet"'), 'before the styles');
  assert.ok(first < html.indexOf('<script type="module"'), 'before app.js');
  const run = (saved) => {
    const attrs = {};
    const store = saved === undefined ? {} : { 'pref:page.theme': saved };
    vm.runInNewContext(read('theme-first.js'), {
      localStorage: { getItem: (k) => (k in store ? store[k] : null) },
      document: { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } },
    });
    return attrs['data-theme'] ?? null;
  };
  assert.equal(run('"dark"'), 'dark');
  assert.equal(run('"light"'), 'light');
  assert.equal(run('"system"'), null, 'System: the browser decides');
  assert.equal(run(undefined), null, 'no choice yet');
  assert.equal(run('not json'), null, 'a broken value changes nothing');
  assert.equal(run('"<b>"'), null, 'only the two names');
});
