// The key row below a terminal (web/page-session.css .keybar): on one row only where every key reads whole. Measured
// in Chrome on the chat page (DARKTABLET-3): Paste was cut at 768 (54 px of text in a 46 px key), 900 and 960 px,
// and Enter at 701; from 1024 px all 14 keys read whole. Below that the keys take two rows of seven.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const css = fs.readFileSync(new URL('../../web/page-session.css', import.meta.url), 'utf8');

test('DARKTABLET-3: the key row takes two rows up to 1023 px, where one row cuts Paste', () => {
  const m = /@media \(max-width: (\d+)px\) \{\n\s+\.keybar, \.keybar\.has-file \{ grid-template-columns: repeat\(7, minmax\(0, 1fr\)\);/.exec(css);
  assert.ok(m, 'the two-row rule');
  assert.equal(Number(m[1]), 1023);
});
