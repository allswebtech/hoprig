// The help walk is in parts (test/skill/helpwalk-core.mjs). This file holds that the parts are still the whole walk:
// every command of the dispatch is in exactly one part, each part has its file, and the walk is as big as before the
// split (more than 60 subcommands, more than 500 help requests). A command added later lands in a part by its first
// letter; one whose first letter is in no part fails here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PARTS, bareHelps, casesOf, dispatched, partOf } from './helpwalk-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('every command of the dispatch is walked in exactly one part', () => {
  const commands = dispatched();
  assert.ok(commands.length > 40, commands.join(' '));
  const none = commands.filter((c) => partOf(c) === null);
  assert.deepEqual(none, [], `commands in no part of the walk: ${none.join(' ')}`);
  for (const c of commands) {
    const inParts = Object.keys(PARTS).filter((k) => {
      const first = c.replace(/^_+/, '')[0];
      return first >= PARTS[k][0] && first <= PARTS[k][1];
    });
    assert.equal(inParts.length, 1, `${c}: in ${inParts.join(', ') || 'no part'}`);
  }
  for (const k of Object.keys(PARTS)) assert.ok(commands.some((c) => partOf(c) === k), `part ${k} has commands`);
});

test('each part has its file, which walks that part, and no other walk file is there', () => {
  for (const k of Object.keys(PARTS)) {
    const file = path.join(HERE, `helpwalk-${k}.test.mjs`);
    assert.ok(fs.existsSync(file), `test/skill/helpwalk-${k}.test.mjs`);
    assert.ok(fs.readFileSync(file, 'utf8').includes(`walkPart('${k}')`), `helpwalk-${k}.test.mjs walks part ${k}`);
  }
  const files = fs.readdirSync(HERE).filter((f) => /^helpwalk.*\.test\.mjs$/.test(f)).sort();
  const want = [...Object.keys(PARTS).map((k) => `helpwalk-${k}.test.mjs`), 'helpwalk-parts.test.mjs'].sort();
  assert.deepEqual(files, want);
});

test('the parts together reach more than 60 subcommands and more than 500 help requests', async (t) => {
  const commands = dispatched();
  const helps = await bareHelps(commands, t.signal);
  let subs = 0;
  let cases = 0;
  for (const c of commands) {
    const { subs: s, more } = casesOf(c, helps[c].out);
    subs += s.length;
    cases += 3 + more.length; // the three bare forms, then the rest
  }
  t.diagnostic(`${commands.length} commands, ${subs} subcommands, ${cases} help requests`);
  assert.ok(subs > 60, `${subs} subcommands`);
  assert.ok(cases > 500, `${cases} help requests`);
});
