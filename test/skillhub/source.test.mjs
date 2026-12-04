// Skills → where a skill comes from (src/skillhub/source.mjs): what a person reads when git cannot fetch it. Only local
// addresses: a dead port on this computer stands for a host that cannot be reached, a missing folder for a wrong name.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { gitRepo, sandbox, skillMd } from './helpers.mjs';

const box = sandbox('skills-source');
test.after(() => box.cleanup());
const { chooseFolder, latestCommit, fetchCommit } = await import('../../src/skillhub/source.mjs');

// SKILLS-5: GitHub unreachable showed git's own lines ("Git fetch: fatal: unable to access 'https://github.com/…':
// Failed to connect to github.com port 443 …"). A plain sentence by cause now; git's lines are kept apart.
test('SKILLS-5: a host that cannot be reached and a repository that is not there are said in plain words', async () => {
  const dead = 'http://127.0.0.1:9/someone/some-skills.git';
  for (const go of [() => latestCommit(dead), () => fetchCommit(path.join(box.root, 'f1'), dead, 'HEAD')]) {
    await assert.rejects(go, (e) => {
      assert.equal(e.message, 'Could not reach 127.0.0.1 to fetch the skill. Check the connection and try again.');
      assert.equal(e.status, 502);
      assert.match(e.details.gitSaid, /127\.0\.0\.1/, 'git\'s own lines are kept for a fold');
      return true;
    });
  }
  const missing = pathToFileURL(path.join(box.root, 'no-such-repo')).href;
  for (const go of [() => latestCommit(missing), () => fetchCommit(path.join(box.root, 'f2'), missing, 'HEAD')]) {
    await assert.rejects(go, (e) => {
      assert.equal(e.message, `That repository was not found, or it is private: ${missing}`);
      assert.equal(e.status, 404);
      assert.doesNotMatch(e.message, /fatal|git /);
      return true;
    });
  }
});

// SKILLS-21: "#skills/nothere" got "skills/nothere has no SKILL.md in …", the same words as a real folder without one,
// so a typo was not seen as a typo.
test('SKILLS-21: a folder that is not in the repository is called missing; one without SKILL.md is said so', async () => {
  const repo = gitRepo(path.join(box.root, 'repos', 'one'), { 'skills/tidy/SKILL.md': skillMd('tidy'), 'skills/empty/README.md': 'x\n' });
  const dir = path.join(box.root, 'f3');
  const commit = await fetchCommit(dir, repo.url, 'HEAD');
  const pick = (p) => chooseFolder(dir, commit, { url: repo.url, repo: null, path: p, skill: null }, async () => null);
  assert.equal(await pick('skills/tidy'), 'skills/tidy');
  await assert.rejects(pick('skills/nothere'), (e) => e.status === 404 && e.message === `There is no folder skills/nothere in ${repo.url}`);
  await assert.rejects(pick('skills/empty'), (e) => e.status === 404 && e.message === `skills/empty has no SKILL.md in ${repo.url}`);
});
