// The skills meant for the user (firstrun.mjs userSkills): added without a question only on a first run; where some of
// Hoprig's skills are there already, a missing one is asked about at a terminal and left alone without one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox, skillMd, writeTree } from '../skillhub/helpers.mjs';

const box = sandbox('setup-userskills');
test.after(() => box.cleanup());
const { userSkills } = await import('../../src/setup/firstrun.mjs');
const { loadCatalog } = await import('../../src/skillhub/catalog.mjs');

test('a computer that has one of the skills: a missing bundled one is not added without a question', async () => {
  // The built-in ones for you (Hoprig's) go in without a question on every computer (test/skillhub/builtin.test.mjs).
  const user = loadCatalog().entries.filter((e) => e.scope === 'user' && e.bundled && !e.builtIn);
  const built = loadCatalog().entries.filter((e) => e.builtIn && e.scope === 'user').map((e) => e.skill);
  assert.deepEqual(built, ['hoprig']);
  assert.ok(user.length >= 2);
  const dir = path.join(box.claude, 'skills');
  writeTree(dir, { [`${user[0].skill}/SKILL.md`]: skillMd(user[0].skill) });
  // GitHub is not reached.
  const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file://${path.join(box.root, 'no-github')}/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/' };
  Object.assign(process.env, env);
  try {
    const asked = [];
    const ui = { interactive: false, yes: false, say: () => {}, confirm: async (q) => (asked.push(q), false) };
    const r = await userSkills({ ui });
    assert.deepEqual(r.added, built);
    assert.deepEqual(asked, user.slice(1).map((e) => `Add "${e.id}" for you?`));
    assert.deepEqual(fs.readdirSync(dir).sort(), [user[0].skill, ...built].sort());
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
  }
});
