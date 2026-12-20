// What docs/SKILLS.md "When a session uses a skill" says, held to the code that does it (read as text: nothing runs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const doc = flat(read('docs/SKILLS.md'));
const at = doc.indexOf('## When a session uses a skill');
const own = doc.slice(at, doc.indexOf('## ', at + 5));

test('SKILLS: the part is there, and the two sentences of Lead are the code\'s own', () => {
  assert.ok(at > 0);
  const tiers = read('src/models/tiers.mjs').replace(/\\'/g, "'");
  for (const s of ['Where an installed skill fits a part, name it in that part\'s brief (a review skill, such as code-review or security-review, only in a part that is that review), also in a part you hand to another provider, and use a fitting skill for your own steps.', 'Where an installed skill fits this part, or the brief names one, use it before working by hand.']) {
    assert.ok(tiers.includes(s), `the code says: ${s}`);
    assert.ok(own.includes(s), `the doc says: ${s}`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'tools', 'skilluse-real-run.mjs')), 'the real run the doc names');
  assert.match(read('tools/skilluse-real-run.mjs'), /the helper has the Skill tool/);
});

test('SKILLS: the quiet line says what the code says, where it keeps what was said, and who gets none', () => {
  const line = read('src/skillhub/chatline.mjs');
  assert.ok(line.includes('`A skill fits this project and is not installed: ${todo[0].name} (${todo[0].why[0]}). Review it under Skills → Suggested.`'));
  assert.ok(own.includes('"A skill fits this project and is not installed: <name> (<the catalog\'s reason>). Review it under Skills → Suggested."'));
  assert.ok(line.includes('skills fit this project and are not installed: ') && own.includes('"<n> skills fit this project …", naming up to five'));
  assert.match(line, /const NAMED = 5;/);
  assert.match(line, /path\.join\(hubDir\(\), 'chat-said\.json'\)/);
  assert.ok(own.includes('`<state>/skillhub/chat-said.json`'));
  assert.match(line, /!chat\.byTia && !chat\.hers/, 'Tia\'s chats get none');
  assert.match(line, /import \{ suggest \} from '\.\/hub\.mjs';/, 'the list Suggested shows');
  assert.doesNotMatch(line, /fetch\(|prepare\(|approve\(|placeSkill/, 'nothing fetched, nothing installed');
  assert.match(read('src/chat/hear.mjs'), /sayFittingSkills\(chat\);/);
});

test('SKILLS: the line below the project says what the code says', () => {
  const line = read('src/skillhub/chatline.mjs');
  assert.ok(line.includes("`This chat started in ${tilde(here)}, where the project's skills (${missing.join(', ')}) are not read. Start it in the project's folder to use them.`"));
  assert.ok(own.includes('"This chat started in <folder>, where the project\'s skills (<names>) are not read. Start it in the project\'s folder to use them."'));
  assert.match(line, /MANIFEST/, 'the skills Hoprig installed there');
  assert.ok(own.includes('`.hoprig-skills.json`'));
});
