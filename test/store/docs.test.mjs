// What docs/STORES.md and the skill store-release say, held to the code: the commands, the doctor's own sentences, the
// limits of the listing files, the asc version, the discovery revision, the 30 minutes of the review look.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const doc = flat(read('docs/STORES.md'));
const skill = flat(read('skills/store-release/SKILL.md'));

test('the doc quotes the doctor\'s own sentences and names every command of hoprig store', async () => {
  const { next } = await import('../../src/store/words.mjs');
  const { USAGE } = await import('../../src/store/cli.mjs');
  assert.ok(doc.includes(`"${next.firstUpload}"`), 'the first upload');
  assert.ok(doc.includes(`"${next.testers}"`), 'the 12 testers');
  for (const cmd of [...USAGE.matchAll(/hoprig store (\w+)/g)].map((m) => m[1])) assert.ok(doc.includes(`hoprig store ${cmd}`), cmd);
  assert.ok(doc.includes('**Approved: release it in the store when you want it out**'));
  const { watchLine } = await import('../../src/store/watch.mjs');
  assert.equal(watchLine({ state: 'approved' }), 'Approved: release it in the store when you want it out');
  assert.equal(watchLine({ state: 'in-review' }), 'In review');
});

test('the limits, the asc version and platforms, the discovery revision and the look\'s 30 minutes are the code\'s', async () => {
  const L = await import('../../src/store/listing.mjs');
  for (const [file, max] of Object.values(L.PLAY_TEXT).filter(([f]) => f !== 'video.txt')) assert.match(doc, new RegExp(`\\| \`${file}\` \\| [^|]+ \\| ${max}( characters)? \\|`), file);
  assert.match(doc, new RegExp(`\\| ${L.PLAY_NOTES_MAX} \\|`));
  for (const [file, max] of [...Object.values(L.APPLE_INFO), ...Object.values(L.APPLE_VERSION)].filter(([f]) => !f.endsWith('_url.txt'))) assert.ok(doc.includes(`\`${file}\` (${file === 'release_notes.txt' ? "What's new, " : ''}${max})`), file);
  const { loadPin } = await import('../../src/store/asc.mjs');
  assert.ok(doc.includes(`\`asc\` ${loadPin().version} `));
  assert.ok(doc.includes('Linux and macOS on x64 and ARM, Windows on x64'));
  const disc = JSON.parse(read('test/store/fixtures/androidpublisher-v3.json'));
  assert.ok(doc.includes(`discovery document of revision ${disc.revision}`));
  const { REVIEW_EVERY_MS } = await import('../../src/store/feature.mjs');
  assert.equal(REVIEW_EVERY_MS, 30 * 60_000);
  assert.ok(doc.includes('once every 30 minutes'));
});

test('the skill names the three acts by their rows and never an Apple ID sign-in', async () => {
  const { loadActs } = await import('../../src/assistant/acts.mjs');
  const ids = new Set(loadActs().rows.map((r) => r.id));
  for (const id of ['store.p.upload', 'store.p.promote', 'store.p.submit']) {
    assert.ok(skill.includes(`\`${id}\``), id);
    assert.ok(ids.has(id), id);
  }
  assert.match(skill, /Never ask for an Apple ID or a password, and never type one into a tool/);
  assert.doesNotMatch(read('src/store/asc.mjs'), /'web'\]|\['web',|\['auth'/, 'no asc web or auth command is in the list');
});
