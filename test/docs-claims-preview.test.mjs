// What docs/PREVIEW.md and the README say about Preview's list, its link, demo data, the form, the cards in a chat and
// All previews (B6 of the preview lane), held to the words files the page draws. Each claim reads the files as text, so
// nothing of the product runs here: when a word of the page changes, the sentence has to change with it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const docs = flat(read('docs/PREVIEW.md'));
const W = await import('../web/chat/previewwords.js');

test('B6: docs/PREVIEW.md has the parts the design names, in its order', () => {
  const heads = read('docs/PREVIEW.md').split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
  const want = ['What can be previewed', 'The link: who opens it, and when it is there', 'Demo data', 'How it starts (the form)', 'From a chat', 'All previews', 'Not built yet'];
  let at = -1;
  for (const w of want) {
    const i = heads.indexOf(w);
    assert.ok(i > at, `${w} (${heads.join(' / ')})`);
    at = i;
  }
});

test('B6: the list, the link and the sheet are said in the page\'s own words', () => {
  assert.ok(docs.includes(`**${W.LIST_HEAD}**`));
  for (const t of ['Not started', 'Starting…', 'Live', 'Stopped', 'Did not start']) assert.ok(docs.includes(t), t);
  assert.ok(docs.includes(`**${W.allWords(3)}**`));
  assert.ok(docs.includes(`"${W.WHO_PUBLIC}"`));
  assert.ok(docs.includes(`"${W.idleWords(120)}"`));
  assert.ok(docs.includes(`"${W.WHO_PRIVATE}"`));
  assert.ok(docs.includes(`("${W.PHONE_MAKES}")`));
  assert.ok(docs.includes(`"${W.envWords(['SITE_URL'])}"`));
  assert.ok(docs.includes(`"${W.envWords([])}"`));
  for (const p of [W.PHONE_PRESS, W.RESTART_PRESS, W.EDIT_PRESS, W.DATA_AGAIN_PRESS, W.DETAILS]) assert.ok(docs.includes(`**${p}**`), p);
  assert.ok(docs.includes('"The site answers here. Waiting for the address to answer…"'));
  assert.match(read('src/preview/words.mjs'), /'The site answers here\. Waiting for the address to answer…'/);
  assert.match(read('web/chat/composer.js'), /row\('Set up a preview'/);
  assert.ok(docs.includes('**Set up a preview**'));
});

test('B6: demo data, the form and the cards say what the page says', () => {
  assert.ok(docs.includes(`"${W.DATA_WORDS.DATA_OWN({ name: 'shop_preview', steps: [['npm', 'run', 'db:seed']] })}"`));
  assert.ok(docs.includes(`"${W.DATA_WORDS.DATA_NONE()}"`));
  assert.ok(docs.includes(`**${W.ASK_DEMO_PRESS}**`));
  assert.ok(docs.includes(`"${W.needBlock({ kind: 'setup', rel: 'code/shop-web', steps: [] }).lines[0]}"`));
  for (const k of ['command', 'env', 'setup', 'health', 'signin', 'data']) assert.ok(docs.includes(`| ${W.FORM[k]} |`), k);
  assert.ok(docs.includes(`**${W.FORM.save}**`) && docs.includes(`**${W.FORM.forget}**`));
  assert.match(docs, /A recipe holds `run`, `port`, `addressEnv`, `setup`, `seed`, `health`, `signin`, `locks` and `data`\./);
  assert.match(read('src/preview/recipe.mjs'), /const KEYS = \['run', 'port', 'addressEnv', 'setup', 'seed', 'health', 'signin', 'locks', 'data'\];/);
  const card = read('web/chat/previewcard.js');
  for (const t of ['Start a preview?', 'Start it', 'Not now', 'Do not ask again for previews of this project']) {
    assert.ok(card.includes(`'${t}'`), t);
    assert.ok(docs.includes(t), t);
  }
  assert.ok(docs.includes(`("${W.ADDRESS_TEMPORARY}", or "${W.ADDRESS_LOCAL}")`));
});

test('B6: All previews, Home\'s line and the close of a chat', () => {
  assert.ok(docs.includes(`"${W.runningLine(2)}"`));
  assert.ok(docs.includes(`"${W.CLOSE_ASK}" (**${W.CLOSE_STOP}**, **${W.CLOSE_KEEP}**)`));
  for (const p of ['Open', 'Copy link', 'QR', 'Restart', 'Stop', 'Stop all']) assert.ok(docs.includes(`**${p}**`), p);
  const list = read('web/chat/previewlist.js');
  for (const p of ["'Copy link'", "'QR'", "'Stop all'"]) assert.ok(list.includes(p), p);
});

test('B6: the README has the part under Code in a chat, and says what is not proven', () => {
  const readme = read('README.md');
  const code = readme.indexOf('\n## Code in a chat');
  const part = readme.indexOf('\n### Preview: one press, a link you open on your phone\n');
  assert.ok(code > 0 && part > code && part < readme.indexOf('\n## ', code + 5), 'under Code in a chat');
  const r = flat(readme);
  assert.match(r, /A temporary address is open to anyone who has the link and stops by itself after 2 hours without a visit/);
  assert.match(r, /\*\*Preview, not proven yet\*\*: Expo's web look is written from its documentation; a real Next\.js and a real Vite app through the temporary link have not been run yet\./);
});

test('a busy address service: the docs say the words, the waits and Try again as the product does', async () => {
  const U = await import('../src/preview/unit.mjs');
  const W2 = await import('../src/preview/words.mjs');
  const line = W2.stateWords({ state: 'starting', phase: 'address', busy: { attempt: 1, of: 3, inS: U.BUSY_WAITS_MS[0] / 1000 } }).line;
  const flat = docs.replace(/\n/g, ' ');
  assert.ok(flat.includes(`"${line}"`), line);
  assert.ok(flat.includes(`waiting ${U.BUSY_WAITS_MS.map((m) => m / 1000).slice(0, 2).join(', ')} and ${U.BUSY_WAITS_MS[2] / 1000} s`));
  assert.ok(flat.includes(`"${U.WORDS.busy}" and **Try again**`));
});

test('the archive question, a failed preview, the new address after a restart and the unplanned end are said as the product does', async () => {
  const words = await import('../src/preview/words.mjs');
  const list = read('web/chat/previewlist.js');
  assert.ok(docs.includes(`Archiving a chat whose preview runs asks first: **${W.CLOSE_STOP}** ends the preview too, **${W.CLOSE_KEEP}** keeps it running.`));
  assert.match(read('web/chat/sidebar.js'), /previews === 'keep' \? \{ keepPreviews: true \}/, 'Keep it running reaches the close');
  assert.ok(docs.includes('A preview that did not start ends its program and its link itself, and stays in the list with its reason and **Remove**.'));
  assert.match(list, /x\.state === 'failed'\) actions\.push\([^\n]*'Remove'\)/);
  assert.ok(docs.includes(`"${words.ADDRESS_RESTART}"`));
  assert.ok(docs.includes('If the dashboard ends without its normal stop, a preview\'s link can stay up until the dashboard starts again.'));
  assert.doesNotMatch(docs, /Archiving the chat that asked ends it too/);
});
