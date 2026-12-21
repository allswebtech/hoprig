// What docs/PREVIEW.md says about an iPhone app without a Mac, held to the words the page and the command use and to
// the facts the code holds (the file it writes, the workflow's place and runner, the price). Each claim reads the
// files as text: when a word changes, the sentence has to change with it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flat = (s) => s.replace(/\s+/g, ' ');
const doc = flat(fs.readFileSync(path.join(ROOT, 'docs', 'PREVIEW.md'), 'utf8'));
const part = doc.slice(doc.indexOf('## An iPhone app without a Mac'), doc.indexOf('## For another program'));
const W = await import('../web/chat/previewwords.js');
const D = await import('../src/preview/devices.mjs');
const F = await import('../src/ios/workflow.mjs');
const P = await import('../src/ios/doctor.mjs');
const L = await import('../src/ios/look.mjs');
const { USAGE } = await import('../src/ios/cli.mjs');

test('the part is there, between the device\'s screen and another program', () => {
  const heads = fs.readFileSync(path.join(ROOT, 'docs', 'PREVIEW.md'), 'utf8').split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
  const i = heads.indexOf('An iPhone app without a Mac');
  assert.ok(i > heads.indexOf('The device\'s screen') && i < heads.indexOf('For another program'), heads.join(' / '));
  assert.ok(part.startsWith('## An iPhone app without a Mac No step of this asks for an Apple ID'));
});

test('the iPhone look in the page\'s own words and the file it writes', () => {
  assert.ok(part.includes(`**${D.LOOK_WRITES}**`), D.LOOK_WRITES);
  assert.ok(D.LOOK_WRITES.includes(L.LOOK_REL));
  assert.ok(part.includes(`**${W.LOOK_RUNNING}**`));
  assert.ok(doc.includes(`iPhone look (the same web version with Flutter's iPhone widgets, for a Flutter app built for iPhone)`));
  assert.ok(part.includes('passed with `-t`'));
});

test('GitHub\'s Mac: the block\'s name and presses, the workflow\'s place and runner, the price as the code holds it', () => {
  for (const w of [W.IOS_HEAD, W.IOS_WRITE, W.IOS_RUN, W.IOS_ON_GITHUB]) assert.ok(part.includes(`**${w}**`), w);
  assert.ok(part.includes(`\`${F.WORKFLOW_REL}\``));
  assert.ok(part.includes(`\`${F.RUNNER}\` by default`));
  assert.ok(part.includes(`$${P.PRICES.standard} a minute`));
  assert.ok(part.includes(P.PRICES.source.replace('https://', '')));
  assert.ok(part.includes(`read ${P.PRICES.read}`));
  assert.ok(part.includes(`about ${P.MINUTES[0]} to ${P.MINUTES[1]} minutes`));
  assert.ok(part.includes(`(\`${F.JOBS.join('`, `')}\`)`));
});

test('every command of hoprig ios the part names is in its usage, and the other way round', () => {
  const named = [...part.matchAll(/`hoprig ios ([a-z]+)/g)].map((m) => m[1]);
  const usage = [...USAGE.matchAll(/^ {2}hoprig ios ([a-z]+)/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(named)].sort(), [...new Set(usage)].sort());
});
