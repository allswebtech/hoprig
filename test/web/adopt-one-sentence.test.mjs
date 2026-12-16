// Projects found on this computer (web/adopt.js), REDESIGN S5 (F40): each way to look says one sentence, then its
// button; how it looks (levels, time, what is read and what is never gone into) is under a fold "How it looks".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const src = fs.readFileSync(new URL('../../web/adopt.js', import.meta.url), 'utf8');

test('S5: one sentence per way, then its button; the details under How it looks', () => {
  const descs = [...src.matchAll(/panel\(\{ icon: '(?:search|folder)', title: '(Find them for me|Where are your projects\?)', desc: '((?:[^'\\]|\\.)*)' \}/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(descs.map((d) => d[0]), ['Where are your projects?', 'Find them for me']);
  for (const [t, d] of descs) assert.ok(!/[.!?]\s+\S/.test(d) && d.length <= 100, `${t}: one short sentence`);
  for (const id of ['adopt-how-home', 'adopt-how-folders']) assert.match(src, new RegExp(`h\\('div\\.pj-next', go\\),\\n\\s*fold\\('${id}', 'How it looks', h\\('p\\.hint', 'Hoprig looks`), `${id}: the fold after the button`);
  assert.match(src, /fold\('adopt-how-home', 'How it looks', h\('p\.hint', 'Hoprig looks through your home folder, 4 levels down, for at most 20 seconds\./, 'the details are kept, word for word');
});
