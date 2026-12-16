// Connectors on a phone (the redesign of 16 Dec 2026, X1): its title broke inside the word ("Connect / ors") to make
// room for Add connector in the head. The page's main button floats on a phone, as on most pages, so the title keeps
// the head's width; on a desktop it stays in the head.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('Connectors does not keep its main button in the head on a phone', () => {
  const src = fs.readFileSync(new URL('../../web/connectors.js', import.meta.url), 'utf8');
  const call = src.slice(src.indexOf("title: 'Connectors',"), src.indexOf('});', src.indexOf("title: 'Connectors',")));
  assert.match(call, /primary: READY\.add \? \{ label: 'Add connector'/);
  assert.doesNotMatch(call, /primaryInHead/);
});
