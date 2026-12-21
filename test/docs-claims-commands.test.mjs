// The README's Commands list (a short list: `hop help` has every command) names each command of 0.5.0 and 0.6.0 that has
// a guide of its own: one line each, with its words and its guide, and the guide is there. hisab's words are the ones
// its own usage gives (src/hisab/cli.mjs USAGE).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const block = () => {
  const s = read('README.md');
  const at = s.indexOf('\n## Commands\n');
  assert.ok(at > 0, 'the README has its Commands part');
  const open = s.indexOf('```', at);
  return s.slice(open + 3, s.indexOf('```', open + 3)).split('\n');
};
const lineOf = (cmd) => block().find((l) => l.startsWith(`hop ${cmd} `));

test('README Commands: store, ios, host, backup and hisab, each with its guide', () => {
  for (const [cmd, guide] of [['store', 'docs/STORES.md'], ['ios', 'docs/PREVIEW.md'], ['host', 'docs/HOST.md'], ['backup', 'docs/BACKUP.md'], ['hisab', 'docs/WORK.md']]) {
    const line = lineOf(cmd);
    assert.ok(line, `no line for hop ${cmd}`);
    assert.ok(line.includes(`(${guide})`), `${cmd}: ${line}`);
    assert.ok(fs.existsSync(path.join(ROOT, guide)), guide);
  }
});

test('README Commands: the hisab line says the words its usage has, and the guide has its part', async () => {
  const { USAGE } = await import('../src/hisab/cli.mjs');
  const words = [...USAGE.matchAll(/hoprig hisab ([a-z]+)/g)].map((m) => m[1]);
  assert.deepEqual(words, ['add', 'paid', 'owes', 'month', 'list']);
  assert.ok(lineOf('hisab').startsWith(`hop hisab ${words.join(' | ')} `), lineOf('hisab'));
  assert.match(read('docs/WORK.md'), /\n## Hisab: shared money in a file\n/);
});
