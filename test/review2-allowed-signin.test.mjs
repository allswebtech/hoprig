// Review 2 of the round of 16 Dec 2026: README's "Is this allowed?" (also the site's /docs/is-this-allowed/) says
// Hoprig never reads Claude Code's credentials file. Move Hoprig to another computer copies that very file when the
// person chooses it (src/move/bundle.mjs SIGNIN_FILES, the switch signIn), so the sentence that says "never" must name
// that exception itself; the bullet about the move further down does not make the earlier sentence true.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.join(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (t) => t.replace(/\s*\n\s*(> )?/g, ' ');
const section = () => {
  const s = read('README.md');
  const from = s.indexOf('## Is this allowed?\n');
  assert.ok(from > 0, 'the section is there');
  return flat(s.slice(from, s.indexOf('\n## ', from + 5)));
};

test('Is this allowed: a sentence that says Hoprig never reads the credentials file names the move that copies it', () => {
  // The move can take the file: the sign-in files list holds Claude Code's credentials file.
  assert.match(read('src/move/bundle.mjs'), /SIGNIN_FILES = Object\.freeze\(\[\{ base: 'claude', p: '\.credentials\.json' \}/);
  const said = section().split(/(?<=\.)\s+(?=[A-Z*])/).filter((x) => /never reads Claude Code's credentials file/i.test(x));
  assert.ok(said.length > 0 || !/never reads/i.test(section()), 'the claim is looked for where it is');
  for (const x of said) assert.match(x, /Move Hoprig to another computer|except|unless you choose/i, `false as written: ${x}`);
});
