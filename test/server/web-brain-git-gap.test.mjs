// The AI brain set-up sheet where git has no name and e-mail (web/brain.js brainGitPart): its sentence and the button
// "Set your name and e-mail" had no space between them (LBL-62, 0 px measured in Chrome at 393 and 1280). They get the
// space a sentence and its buttons have elsewhere (.savebar: 12 px).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const css = fs.readFileSync(new URL('../../web/style.css', import.meta.url), 'utf8');

test('LBL-62: the brain part keeps 12 px between its sentence and its button, the button its own width', () => {
  const rule = /\.ws-brain-git \{([^}]*)\}/.exec(css);
  assert.ok(rule, 'a rule for .ws-brain-git');
  assert.match(rule[1], /display: grid;/);
  assert.match(rule[1], /gap: var\(--sp-6\);/);
  assert.match(rule[1], /justify-items: start;/);
  assert.match(fs.readFileSync(new URL('../../web/brain.js', import.meta.url), 'utf8'), /h\('div\.ws-brain-git',\n\s+h\('p\.hint'/, 'the part is a sentence, then its button');
});
